import {invite, seal, signal, SignalError, unseal, type Invite, token} from './signal.ts'
import {makePairLink} from './pairlink.ts'
import {allowedPacket,readPacket, type Packet} from './protocol.ts'
import {watchConnection, type Connection} from './quality.ts'
import {replacePreview} from './preview.ts'

type Events = {
  relay?: (available:boolean)=>void
  connection: (value:Connection)=>void
  ready: (url:string, expires:number)=>void
  verify: (code:string)=>void
  live: ()=>void
  track: (track:MediaStreamTrack)=>void
  receive: (packet:Packet)=>void
  transfer: (channel:RTCDataChannel)=>void
  interrupted: ()=>void
  ended: (reason:string)=>void
}
const expired = 'Pairing timed out. Start a new session on the camera phone.'
const disconnected = 'Connection lost. Check the internet connection on both phones and start a new session.'
const localOnly = 'The relay is unavailable and a direct connection failed. Try the same private Wi-Fi or start a new session later.'
const discovery = {urls:'stun:stun.cloudflare.com:3478'}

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
  private originals?:RTCDataChannel
  private sender?:RTCRtpSender
  private abort = new AbortController()
  private owner = ''
  private link:Invite
  private events:Events
  private host:boolean
  private finished = false
  private used = false
  private createAttempted = false
  private allowed = false
  private checkCode = ''
  private expiry?:number
  private pulse?:number
  private lastSeen = 0
  private incoming?:MediaStreamTrack
  private relays = false

  constructor(link:Invite|null, events:Events) {
    this.events=events
    this.host=!link
    this.link=link ?? invite()
    const local = ['localhost','127.0.0.1','[::1]'].includes(location.hostname)
    this.conn=new RTCPeerConnection({iceServers:local?[]:[discovery]})
    this.conn.onconnectionstatechange=()=>{
      if(this.conn.connectionState==='disconnected' && this.allowed) events.interrupted()
      if (['failed','closed'].includes(this.conn.connectionState)) this.finish(this.connectionError(),false)
    }
    this.conn.oniceconnectionstatechange=()=>{
      if(this.conn.iceConnectionState==='disconnected' && this.allowed) events.interrupted()
      if (this.conn.iceConnectionState==='failed') this.finish(this.connectionError(),false)
    }
    if(this.host) {
      this.owner=token(32)
      this.sender=this.conn.addTransceiver('video',{direction:'sendonly'}).sender
      this.attach(this.conn.createDataChannel('focal-remote-v1',{ordered:true}))
    } else {
      this.conn.ondatachannel=({channel})=>{
        if(channel.label!=='focal-original-v1') return this.attach(channel)
        if(this.finished || this.originals || !this.channel) { channel.close();return }
        // Different channels may open before the live control packet arrives.
        this.originals=channel
        if(this.allowed) this.events.transfer(channel)
      }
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
    channel.onclose=()=>this.finish('The other device disconnected.',false)
    channel.onerror=()=>this.finish(this.connectionError(),false)
    channel.onmessage=({data})=>{
      if(this.finished) return
      const p=readPacket(data)
      if(!p) return
      this.lastSeen=Date.now()
      // The sender has already begun shutting down. Echoing this message
      // can raise an asynchronous send error in WebKit even while open.
      if(p.kind==='end') return this.finish('The other device ended the session.',false)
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
      if(!this.allowed || !allowedPacket(p,this.host)) return
      this.events.receive(p)
    }
    channel.onopen=()=>{
      if(this.finished) return
      this.lastSeen=Date.now()
      this.pulse=window.setInterval(()=>{
        if(this.allowed && Date.now()-this.lastSeen>15_000) this.finish(this.connectionError())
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

  private connectionError() {
    return this.relays || this.allowed ? disconnected : localOnly
  }

  private async configure() {
    // Before negotiation, load separate temporary credentials for each
    // endpoint. Failed issuance must leave direct connections usable.
    try {
      const {iceServers} = await signal('ice',this.link.room,this.host?{owner:this.owner}:{},this.abort.signal)
      if(this.finished) return
      if(iceServers?.length) {
        this.conn.setConfiguration({iceServers:[discovery,...iceServers]})
        this.relays=true
      }
    } catch { /* A private network may still have a working direct path. */ }
    if(!this.finished) this.events.relay?.(this.relays)
  }

  async start() {
    const {room}=this.link
    const abort=this.abort.signal
    this.deadline(42_000,disconnected)
    try {
      if(this.host) {
        await this.configure()
        if(this.finished) return
        const data=await this.local('offer')
        if(this.finished) return
        const expires=Date.now()+120_000
        this.createAttempted=true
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
          this.deadline(30_000,this.connectionError())
          await this.conn.setRemoteDescription({type:'answer',sdp})
          break
        }
      } else {
        const offer=await signal('join',room,{},abort)
        const sdp=await unseal(this.link,'offer',offer.data!)
        await this.configure()
        if(this.finished) return
        await this.conn.setRemoteDescription({type:'offer',sdp})
        const data=await this.local('answer')
        await signal('answer',room,{data},abort)
        if(!this.finished && !this.checkCode) this.deadline(30_000,this.connectionError())
      }
    } catch(err) {
      this.finish(err instanceof SignalError ? err.message :
        'Couldn’t pair the devices. Check your network and create a new link on the camera phone.')
    }
  }

  private async local(type:'offer'|'answer') {
    const pc=this.conn
    await pc.setLocalDescription(type==='offer'?await pc.createOffer():await pc.createAnswer())
    // Some mobile networks silently drop UDP. Once a relay is ready, allow
    // a short window for other interfaces instead of waiting for every port
    // to time out. Keep the longer budget for slow first allocations.
    const until=Date.now()+(this.relays?12_000:4000)
    let readyAt=0
    while(pc.iceGatheringState!=='complete' && Date.now()<until) {
      if(!readyAt && pc.localDescription?.sdp.includes(' typ relay ')) readyAt=Date.now()+900
      if(readyAt && Date.now()>=readyAt) break
      await wait(100,this.abort.signal)
    }
    if(!pc.localDescription?.sdp.includes('a=candidate:')) throw new SignalError(this.connectionError())
    return seal(this.link,type,pc.localDescription.sdp)
  }

  private activate() {
    this.allowed=true
    this.lastSeen=Date.now()
    this.deadline(30*60_000,'The 30-minute session has ended.')
    this.events.live()
    if(this.finished) return
    this.send({kind:'studio'})
    if(this.host) {
      try { this.originals=this.conn.createDataChannel('focal-original-v1',{ordered:true}) }
      catch { /* Keep the live session usable even without the optional file channel. */ }
    }
    if(this.originals) this.events.transfer(this.originals)
    watchConnection(this.conn,this.abort.signal,this.events.connection,
      ()=>this.finish('Session ended at the 400 MB relay limit.'))
  }

  async approve(code:string, track:MediaStreamTrack) {
    if(!this.host || this.allowed || this.finished || !this.checkCode || code!==this.checkCode ||
       track.readyState!=='live' || this.channel?.readyState!=='open') return
    this.checkCode=''
    try {
      await replacePreview(this.sender!,track,this.abort.signal)
      if(this.finished) return
      this.send({kind:'live'})
      if(!this.finished) this.activate()
    } catch { this.finish('The camera could not share video. Start a new session.') }
  }

  async replace(track:MediaStreamTrack|null) {
    if(this.host && this.allowed && !this.finished && this.sender) await replacePreview(this.sender,track,this.abort.signal)
  }

  connected() {
    return !this.finished && this.allowed && this.channel?.readyState==='open' &&
      this.conn.connectionState!=='disconnected' &&
      ['connected','completed'].includes(this.conn.iceConnectionState)
  }

  send(packet:Packet) {
    const c=this.channel
    if(this.finished||c?.readyState!=='open'||c.bufferedAmount>16384) return false
    try {c.send(JSON.stringify(packet));return true} catch {return false}
  }

  private forget() {
    if(!this.host || !this.createAttempted || this.used) return
    this.used=true
    void signal('end',this.link.room,{owner:this.owner}).catch(()=>{})
  }

  private finish(reason:string,notify=true) {
    if(this.finished) return
    this.close(notify)
    this.events.ended(reason)
  }

  close(notify=true) {
    if(this.finished) return
    if(notify) this.send({kind:'end'})
    this.finished=true
    this.allowed=false
    this.abort.abort()
    clearInterval(this.pulse)
    clearTimeout(this.expiry)
    this.forget()
    this.incoming?.stop()
    this.originals?.close()
    this.channel?.close()
    this.conn.close()
  }
}
