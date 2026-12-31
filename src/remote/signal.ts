export type Invite = {room: string; key: string}

function encode(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
}

function decode(text: string) {
  return Uint8Array.from(atob(text.replaceAll('-','+').replaceAll('_','/')), char => char.charCodeAt(0))
}

export const token = (size: number) => encode(crypto.getRandomValues(new Uint8Array(size)))
export const invite = (): Invite => ({room:token(16), key:token(32)})

// Only the invitation fragment carries the AES key. Bind each message to its
// purpose and room so that the other side only accepts its expected description.
async function box({room,key}: Invite, type: 'offer'|'answer', iv: Uint8Array<ArrayBuffer>) {
  const secret = await crypto.subtle.importKey('raw', decode(key), 'AES-GCM', false, ['encrypt','decrypt'])
  const extra = new TextEncoder().encode(['focal-v1',room,type].join('/'))
  return {secret, algorithm:{name:'AES-GCM',iv,additionalData:extra}}
}
export async function seal(link: Invite, type: 'offer'|'answer', sdp: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const {secret,algorithm} = await box(link,type,iv)
  const bytes = await crypto.subtle.encrypt(algorithm, secret, new TextEncoder().encode(sdp))
  return encode(new Uint8Array([...iv,...new Uint8Array(bytes)]))
}
export async function unseal(link: Invite, type: 'offer'|'answer', value: string) {
  if (!value || value.length > 48000) throw new Error('Invalid signal')
  const data = decode(value)
  const {secret,algorithm} = await box(link,type,data.slice(0,12))
  const plain = await crypto.subtle.decrypt(algorithm,secret,data.slice(12))
  return new TextDecoder().decode(plain)
}

export class SignalError extends Error {
  readonly status?:number
  constructor(message:string,status?:number) {
    super(message)
    this.status=status
  }
}

type Operation = 'ice'|'create'|'join'|'answer'|'poll'|'end'
export class TemporaryFailure extends Error {}

export async function signal(op: Operation, room: string,
    payload: {owner?: string; data?:string}, abort?:AbortSignal) {
  abort?.throwIfAborted()
  try {
    return await request(op,room,payload,abort)
  } catch(error) {
    // Only joining is a read without its own polling loop. A lost response
    // to an exclusive operation may still have consumed the claim.
    if(op!=='join' || !(error instanceof TemporaryFailure)) throw error
    abort?.throwIfAborted()
    return request(op,room,payload,abort)
  }
}

async function request(op: Operation, room: string,
    payload: {owner?: string; data?:string}, abort?:AbortSignal) {
  const cancel = new AbortController()
  const stop = () => cancel.abort()
  if (abort?.aborted) stop()
  abort?.addEventListener('abort',stop,{once:true})
  // Allow a slow network to finish single-use requests. Peer still bounds
  // total setup time and cancels the pending request on disconnect.
  const once = op==='ice' || op==='create' || op==='answer'
  const timer = setTimeout(stop,once ? 24_000 : 9000)
  try {
    let res:Response
    try {
      res = await fetch('/api/remote', {
        method:'POST',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',
        headers:{'Content-Type':'application/json'}, signal:cancel.signal, keepalive:op==='end',
        body:JSON.stringify({op,room,...payload}),
      })
    } catch {
      abort?.throwIfAborted()
      throw new TemporaryFailure()
    }
    if (res.status>=500 || res.status===408) throw new TemporaryFailure()
    if (res.status===404 || res.status===409 || res.status===410)
      throw new SignalError('This invitation has expired or was already used. Start a new session on the camera phone.',res.status)
    if (res.status===429) throw new SignalError('Too many pairing attempts. Wait a minute and start again.',res.status)
    if (res.status!==200) throw new Error()
    const result = await res.json().catch(error=>{
      // The server may have committed before the response body was lost.
      abort?.throwIfAborted()
      if(op==='create') throw new TemporaryFailure()
      throw error
    })
    if (result?.ok!==true) throw new Error()
    return result as {ok:true; data:string|null; remainingMs?:number; iceServers?:RTCIceServer[]}
  } finally {
    clearTimeout(timer)
    abort?.removeEventListener('abort',stop)
  }
}
