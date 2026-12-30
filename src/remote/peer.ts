import {invite, seal, signal, SignalError, unseal, type Invite, token} from './signal.ts'
import {makePairLink} from './pairlink.ts'
import {readPacket, type Packet} from './protocol.ts'

type Events = {
  ready: (url:string, expires:number)=>void
  verify: (code:string)=>void
  live: ()=>void
  track: (track:MediaStreamTrack)=>void
  receive: (packet:Packet)=>void
  ended: (reason:string)=>void
}
const expired = 'Pairing timed out. Start a new session on the camera phone.'
const disconnected = 'Connection lost. Connect both devices to the same private Wi-Fi. Guest Wi-Fi, VPNs and networks that isolate devices can block the preview.'

function wait(ms:number, abort:AbortSignal) {
  return new Promise<void>((resolve,reject)=>{
    const timeout=setTimeout(()=>{ abort.removeEventListener('abort',stop); resolve() }, ms)
    function stop() {clearTimeout(timeout); reject(new Error())}
    if (abort.aborted) return stop()
    abort.addEventListener('abort',stop,{once:true})
  })
}

// No video track is attached until the owner confirms the code. WebRTC
// negotiates the empty video sender and encrypted data channel first.
export class Peer {
  private conn:RTCPeerConnection
  private channel?:RTCDataChannel
  private sender?:RTCRtpSender
  private abort = new AbortController()
  private owner = ''
  private link:Invite
  private events:Events
  private host:boolean
  private finished = false
  private used = false
  private allowed = false
  private checkCode = ''
  private expiry?:number
  private pulse?:number
  private lastSeen = 0
  private incoming?:MediaStreamTrack

  constructor(link:Invite|null, events:Events) {
    this.events=events
    this.host=!link
    this.link=link ?? invite()
    const local = ['localhost','127.0.0.1','[::1]'].includes(location.hostname)
    this.conn=new RTCPeerConnection({iceServers:local?[]:[{urls:'stun:stun.cloudflare.com:3478'}]})
    this.conn.onconnectionstatechange=()=>{
      if (['failed','closed'].includes(this.conn.connectionState)) this.finish(disconnected)
    }
    this.conn.oniceconnectionstatechange=()=>{
      if (this.conn.iceConnectionState==='failed') this.finish(disconnected)
    }
    if(this.host) {
      this.owner=token(32)
      this.sender=this.conn.addTransceiver('video',{direction:'sendonly'}).sender
      this.attach(this.conn.createDataChannel('focal-remote-v1',{ordered:true}))
    } else {
      this.conn.ondatachannel=({channel})=>this.attach(channel)
      this.conn.ontrack=({track})=>{
        if(track.kind!=='video'||this.incoming||this.finished) {track.stop();return}
        this.incoming=track
        if(this.allowed) events.track(track)
      }
    }
  }

  private deadline(ms:number, message:string) {
    clearTimeout(this.expiry)
    this.expiry=window.setTimeout(()=>this.finish(message),ms)
  }

  private attach(channel:RTCDataChannel) {
    if(this.finished || this.channel || channel.label!=='focal-remote-v1') {channel.close();return}
    this.channel=channel
    channel.onclose=()=>this.finish('The other device disconnected.')
    channel.onerror=()=>this.finish(disconnected)
    channel.onmessage=({data})=>{
      if(this.finished) return
      const p=readPacket(data)
      if(!p) return
      this.lastSeen=Date.now()
      if(p.kind==='end') return this.finish('The other device ended the session.')
      if(p.kind==='heartbeat') return
      if(!this.host && !this.allowed) {
        if(p.kind==='verify' && !this.checkCode) {
          this.checkCode=p.code
          this.deadline(90_000,expired)
          this.events.verify(p.code)
        } else if(p.kind==='live' && this.checkCode) {
          this.activate()
          if(this.incoming) this.events.track(this.incoming)
        }
        return
      }
      if(!this.allowed || (this.host !== (p.kind==='command'))) return
      this.events.receive(p)
    }
    channel.onopen=()=>{
      if(this.finished) return
      this.lastSeen=Date.now()
      this.pulse=window.setInterval(()=>{
        if(Date.now()-this.lastSeen>15_000) this.finish(disconnected)
        else this.send({kind:'heartbeat'})
      },3500)
      if(!this.host) return
      this.forget()
      this.checkCode=String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6,'0')
      this.deadline(90_000,expired)
      this.send({kind:'verify',code:this.checkCode})
      this.events.verify(this.checkCode)
    }
  }

  async start() {
    const {room}=this.link
    const abort=this.abort.signal
    this.deadline(30_000,disconnected)
    try {
      if(this.host) {
        const data=await this.local('offer')
        const expires=Date.now()+120_000
        await signal('create',room,{owner:this.owner,data},abort)
        if(this.finished) return
        this.events.ready(makePairLink(room,this.link.key,location.origin),expires)
        this.deadline(expires-Date.now(),expired)
        let failures=0
        while(!this.finished) {
          await wait(1400,abort)
          let reply
          try {
            reply=await signal('poll',room,{owner:this.owner},abort)
            failures=0
          } catch(err) {
            if (err instanceof SignalError || ++failures>=3) throw err
            continue
          }
          if(!reply.data) continue
          const sdp=await unseal(this.link,'answer',reply.data)
          this.deadline(22_000,disconnected)
          await this.conn.setRemoteDescription({type:'answer',sdp})
          break
        }
      } else {
        const offer=await signal('join',room,{},abort)
        const sdp=await unseal(this.link,'offer',offer.data!)
        await this.conn.setRemoteDescription({type:'offer',sdp})
        const data=await this.local('answer')
        await signal('answer',room,{data},abort)
        if(!this.finished && !this.checkCode) this.deadline(22_000,disconnected)
      }
    } catch(err) {
      this.finish(err instanceof SignalError ? err.message :
        'Couldn’t pair the devices. Check your network and create a new link on the camera phone.')
    }
  }

  private async local(type:'offer'|'answer') {
    const pc=this.conn
    await pc.setLocalDescription(type==='offer'?await pc.createOffer():await pc.createAnswer())
    // Exchange once after gathering candidates. A blocked STUN server should
    // not prevent sending an already available direct LAN candidate.
    const until=Date.now()+4000
    while(pc.iceGatheringState!=='complete' && Date.now()<until) await wait(100,this.abort.signal)
    if(!pc.localDescription?.sdp.includes('a=candidate:')) throw new SignalError(disconnected)
    return seal(this.link,type,pc.localDescription.sdp)
  }

  private activate() {
    this.allowed=true
    this.deadline(30*60_000,'The 30-minute session has ended.')
    this.events.live()
  }

  async approve(code:string, track:MediaStreamTrack) {
    if(!this.host || this.allowed || this.finished || !this.checkCode || code!==this.checkCode ||
       track.readyState!=='live' || this.channel?.readyState!=='open') return
    this.checkCode=''
    try {
      await this.sender!.replaceTrack(track)
      if(this.finished) return
      this.send({kind:'live'})
      if(!this.finished) this.activate()
    } catch { this.finish('The camera could not share video. Start a new session.') }
  }

  async replace(track:MediaStreamTrack|null) {
    if(this.host && this.allowed && !this.finished) await this.sender?.replaceTrack(track)
  }

  send(packet:Packet) {
    const c=this.channel
    if(this.finished||c?.readyState!=='open'||c.bufferedAmount>16384) return false
    try {c.send(JSON.stringify(packet));return true} catch {return false}
  }

  private forget() {
    if(!this.host || this.used) return
    this.used=true
    void signal('end',this.link.room,{owner:this.owner}).catch(()=>{})
  }

  private finish(reason:string) {
    if(this.finished) return
    this.close()
    this.events.ended(reason)
  }

  close() {
    if(this.finished) return
    this.send({kind:'end'})
    this.finished=true
    this.allowed=false
    this.abort.abort()
    clearInterval(this.pulse)
    clearTimeout(this.expiry)
    this.forget()
    this.incoming?.stop()
    this.channel?.close()
    this.conn.close()
  }
}
