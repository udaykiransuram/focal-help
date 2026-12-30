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

export class SignalError extends Error {}

export async function signal(op: 'ice'|'create'|'join'|'answer'|'poll'|'end', room: string,
    payload: {owner?: string; data?:string}, abort?:AbortSignal) {
  const cancel = new AbortController()
  const stop = () => cancel.abort()
  if (abort?.aborted) stop()
  abort?.addEventListener('abort',stop,{once:true})
  // ICE issuance includes both the admission gate and the TURN provider.
  const timer = setTimeout(stop,op==='ice' ? 15_000 : 9000)
  try {
    const res = await fetch('/api/remote', {
      method:'POST',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',
      headers:{'Content-Type':'application/json'}, signal:cancel.signal, keepalive:op==='end',
      body:JSON.stringify({op,room,...payload}),
    })
    if (res.status===404 || res.status===409 || res.status===410)
      throw new SignalError('This invitation has expired or was already used. Start a new session on the camera phone.')
    if (res.status===429) throw new SignalError('Too many pairing attempts. Wait a minute and start again.')
    if (res.status!==200) throw new Error()
    const result = await res.json()
    if (result?.ok!==true) throw new Error()
    return result as {ok:true; data:string|null; remainingMs?:number; iceServers?:RTCIceServer[]}
  } finally {
    clearTimeout(timer)
    abort?.removeEventListener('abort',stop)
  }
}
