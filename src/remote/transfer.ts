import type {Shot} from './media.ts'

type Phase = 'connecting'|'idle'|'requesting'|'requested'|'offering'|'offered'|'sending'|'receiving'|
  'sent'|'received'|'cancelled'|'declined'|'error'|'closed'
export type TransferState = {phase:Phase; size:number; bytes:number; message:string}
type Events = {
  update:(state:TransferState)=>void
  received:(shot:Shot)=>void
  canReceive:()=>boolean
}
type Packet = {kind:'request'|'accept'|'decline'|'cancel'|'done'|'busy'|'failed'; id:number} |
  {kind:'offer'; id:number; size:number; digest:string}
type Job = {id:number; size:number; bytes:number; data?:Uint8Array<ArrayBuffer>; digest?:string}

const limit=12*1024*1024
const frameSize=16*1024
const headerSize=8 // uint32 transfer ID, uint32 byte offset
const chunkSize=frameSize-headerSize
const highWater=128*1024
const failed='Couldn’t transfer the photo. Please try again.'
const noRoom='Save and remove a photo on this device to make room.'

function read(text:string):Packet|null {
  if(text.length>200) return null
  let p
  try {p=JSON.parse(text)} catch {return null}
  if(!Number.isSafeInteger(p?.id) || p.id<1 || p.id>0xffffffff) return null
  if(p.kind==='offer') {
    if(Object.keys(p).length!==4 || !Number.isInteger(p.size) || p.size<4 || p.size>limit ||
       typeof p.digest!=='string' || !/^[a-f0-9]{64}$/.test(p.digest)) return null
  } else if(Object.keys(p).length!==2 || !['request','accept','decline','cancel','done','busy','failed'].includes(p.kind)) return null
  return p
}

async function hash(data:Uint8Array<ArrayBuffer>) {
  const digest=await crypto.subtle.digest('SHA-256',data)
  return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')
}

// Only camera JPEGs, with bounded dimensions before the browser decodes the image.
// Skip metadata segments by length and reject data appended after the end marker.
function jpeg(data:Uint8Array<ArrayBuffer>) {
  if(data[0]!==255 || data[1]!==216) return false
  let dimensions=false, scan=false
  for(let i=2;i<data.length;) {
    if(scan) i=data.indexOf(255,i)
    if(i<0 || data[i++]!==255) return false
    while(data[i]===255) i++
    const marker=data[i++]
    if(marker===217) return scan && i===data.length
    if(scan && (marker===0 || (marker>=208 && marker<=215))) continue
    const length=data[i]*256+data[i+1]
    if(!(length>=2) || i+length>data.length) return false
    if(marker===192 || marker===193 || marker===194) {
      if(dimensions || length<11) return false
      const height=data[i+3]*256+data[i+4], width=data[i+5]*256+data[i+6]
      if(!width || !height || width*height>64*1024*1024) return false
      dimensions=true
    } else if(marker===218) {
      if(!dimensions || length<8) return false
      scan=true
    }
    i+=length
  }
  return false
}

/** One ordered, reliable data channel per approved session. No file names or URLs cross it. */
export class PhotoTransfer {
  private channel:RTCDataChannel
  private host:boolean
  private events:Events
  private phase:Phase='connecting'
  private next:number
  private lastPeerId=0
  private job?:Job
  private timer?:ReturnType<typeof setTimeout>
  private retry?:ReturnType<typeof setTimeout>

  constructor(channel:RTCDataChannel,host:boolean,events:Events) {
    this.channel=channel
    this.host=host
    this.events=events
    // Separate ID spaces prevent crossed offers from satisfying a request.
    this.next=host?2:1
    if(channel.label!=='focal-original-v1' || !channel.ordered ||
       channel.maxPacketLifeTime!=null || channel.maxRetransmits!=null) {
      this.close()
      return
    }
    channel.binaryType='arraybuffer'
    channel.bufferedAmountLowThreshold=highWater/4
    channel.onbufferedamountlow=()=>this.pump()
    channel.onmessage=({data})=>this.message(data)
    channel.onclose=channel.onerror=()=>this.close()
    channel.onopen=()=>{if(this.phase==='connecting') this.publish('idle')}
    if(channel.readyState==='open') this.publish('idle')
    else if(channel.readyState==='connecting') this.publish('connecting')
    else this.close()
  }

  private publish(phase:Phase,message='') {
    this.phase=phase
    this.events.update({phase,message,size:this.job?.size??0,bytes:this.job?.bytes??0})
  }

  private begin(job:Job,phase:Phase) {
    this.job=job
    clearTimeout(this.timer)
    this.timer=setTimeout(()=>this.stop('error','Photo transfer timed out. Please try again.'),90_000)
    this.publish(phase)
  }

  private finish(phase:Phase,message='') {
    clearTimeout(this.timer)
    clearTimeout(this.retry)
    const job=this.job
    this.job=undefined
    this.phase=phase
    this.events.update({phase,message,size:job?.size??0,bytes:job?.bytes??0})
  }

  private post(packet:Packet) {
    try {
      if(this.channel.bufferedAmount>highWater+4096) throw new Error()
      this.channel.send(JSON.stringify(packet))
      return true
    } catch {
      this.close()
      return false
    }
  }

  private stop(phase:'declined'|'cancelled'|'error',message='') {
    const job=this.job
    if(!job) return
    const kind=phase==='declined'?'decline':phase==='cancelled'?'cancel':'failed'
    if(this.post({kind,id:job.id})) this.finish(phase,message)
  }

  private available() {
    return !this.job && this.phase!=='closed' && this.channel.readyState==='open'
  }

  request() {
    if(this.host || !this.available()) return
    if(!this.events.canReceive()) return this.publish('error',noRoom)
    const id=this.next
    this.next+=2
    this.begin({id,size:0,bytes:0},'requesting')
    this.post({kind:'request',id})
  }

  /** The owner supplies the exact photo on every send, including in reply to a request. */
  offer(shot:Shot) {
    if(!this.host || (!this.available() && this.phase!=='requested')) return
    const replying=this.phase==='requested'
    const id=this.job?.id??this.next
    if(!replying) this.next+=2
    const job={id,size:shot.size,bytes:0}
    this.begin(job,'offering')
    const blob=shot.blob
    if(shot.type!=='photo' || !blob || blob.type!=='image/jpeg' ||
       blob.size!==shot.size || !blob.size || blob.size>limit) {
      this.stop('error','Choose an original JPEG up to 12 MB from this session.')
      return
    }
    void this.prepare(job,blob)
  }

  private async prepare(job:Job,blob:Blob) {
    try {
      const data=new Uint8Array(await blob.arrayBuffer())
      if(this.job!==job) return
      if(data.length!==job.size || !jpeg(data)) throw new Error()
      const digest=await hash(data)
      if(this.job!==job) return
      job.data=data
      job.digest=digest
      this.post({kind:'offer',id:job.id,size:job.size,digest})
    } catch {if(this.job===job) this.stop('error',failed)}
  }

  accept() {
    const job=this.job
    if(this.host || this.phase!=='offered' || !job) return
    if(!this.events.canReceive()) return this.stop('error',noRoom)
    try {job.data=new Uint8Array(job.size)} catch {return this.stop('error',noRoom)}
    this.begin(job,'receiving')
    this.post({kind:'accept',id:job.id})
  }

  decline() {
    if(this.phase==='requested' || this.phase==='offered') this.stop('declined','Photo transfer declined.')
  }

  cancel() {
    this.stop('cancelled','Photo transfer cancelled.')
  }

  close() {
    if(this.phase==='closed') return
    const channel=this.channel
    channel.onopen=channel.onclose=channel.onerror=channel.onmessage=channel.onbufferedamountlow=null
    this.finish('closed','Photo transfer is unavailable for this session.')
    channel.close()
  }

  private message(data:unknown) {
    if(this.phase==='closed') return
    if(data instanceof ArrayBuffer) return this.chunk(data)
    const p=typeof data==='string'?read(data):null
    if(!p) return this.stop('error',failed)
    const job=this.job
    const {id,kind}=p
    if((kind==='request' && this.host && id%2===1) || (kind==='offer' && !this.host && id%2===0)) {
      if(id<=this.lastPeerId) return
      this.lastPeerId=id
      if(job) {this.post({kind:'busy',id});return}
      if(p.kind!=='offer') this.begin({id,size:0,bytes:0},'requested')
      else if(this.events.canReceive()) this.begin({id,size:p.size,bytes:0,digest:p.digest},'offered')
      else if(this.post({kind:'failed',id})) this.publish('error',noRoom)
      return
    }
    // A cancelled transfer may still have messages in flight on the other phone.
    if(!job || job.id!==id) return
    if(kind==='cancel') return this.finish('cancelled','Photo transfer cancelled.')
    if(kind==='failed') return this.finish('error',failed)
    if(kind==='busy') return this.finish('error','The other phone is busy. Please try again.')
    if(kind==='decline' && (this.phase==='requesting'||this.phase==='offering')) {
      return this.finish('declined','Photo transfer declined.')
    }
    if(kind==='offer' && !this.host && this.phase==='requesting') {
      // Only a response with this controller's pending request ID has consent.
      this.job={id,size:p.size,bytes:0,digest:p.digest}
      this.phase='offered'
      return this.accept()
    }
    if(kind==='accept' && this.host && this.phase==='offering' && job.data) {
      this.begin(job,'sending')
      return this.pump()
    }
    if(kind==='done' && this.host && this.phase==='sending' && job.bytes===job.size) {
      return this.finish('sent','Original photo delivered.')
    }
    this.stop('error',failed)
  }

  private pump() {
    clearTimeout(this.retry)
    const job=this.job
    if(this.phase!=='sending' || !job?.data || job.bytes===job.size) return
    try {
      while(job.bytes<job.size && this.channel.bufferedAmount<=highWater-frameSize) {
        const bytes=job.data.subarray(job.bytes,job.bytes+chunkSize)
        const frame=new ArrayBuffer(headerSize+bytes.length)
        const header=new DataView(frame)
        header.setUint32(0,job.id)
        header.setUint32(4,job.bytes)
        new Uint8Array(frame,headerSize).set(bytes)
        this.channel.send(frame)
        job.bytes+=bytes.length
      }
      // Also poll slowly if a browser misses the buffer threshold crossing.
      if(job.bytes<job.size) this.retry=setTimeout(()=>this.pump(),250)
      this.publish('sending')
    } catch {this.stop('error',failed)}
  }

  private chunk(frame:ArrayBuffer) {
    const job=this.job
    if(!job) return
    if(frame.byteLength<headerSize) return this.stop('error',failed)
    const header=new DataView(frame)
    if(header.getUint32(0)!==job.id) return
    const count=frame.byteLength-headerSize
    if(this.host || this.phase!=='receiving' || !job.data || header.getUint32(4)!==job.bytes ||
       count!==Math.min(chunkSize,job.size-job.bytes) || !count) return this.stop('error',failed)
    job.data.set(new Uint8Array(frame,headerSize),job.bytes)
    job.bytes+=count
    if(job.bytes===job.size || job.bytes%(chunkSize*4)===0) this.publish('receiving')
    if(job.bytes===job.size) void this.verify(job)
  }

  private async verify(job:Job) {
    try {
      const data=job.data!
      if(!jpeg(data) || await hash(data)!==job.digest) throw new Error()
      if(this.job!==job) return
      const blob=new Blob([data],{type:'image/jpeg'})
      if(typeof createImageBitmap==='function') (await createImageBitmap(blob)).close()
      if(this.job!==job) return
      if(!this.events.canReceive()) return this.stop('error',noRoom)
      const url=URL.createObjectURL(blob)
      try {
        const name='Focal-original-'+new Date().toISOString().replace(/[:.]/g,'-')+'.jpg'
        this.events.received({url,blob,name,size:blob.size,type:'photo'})
      } catch (error) {
        URL.revokeObjectURL(url)
        throw error
      }
      if(this.job===job && this.post({kind:'done',id:job.id})) this.finish('received','Original photo received.')
    } catch {if(this.job===job) this.stop('error',failed)}
  }
}
