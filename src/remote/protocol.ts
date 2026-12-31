import type {CameraInfo} from './media.ts'
import type {CapturePlan} from './commands.ts'
import {readInk,type InkMessage} from './ink.ts'
import {validPlan,validProgress,type Progress} from './sequence.ts'

export type Command = 'photo'|'record'|'stop'|'flip'|{zoom:number}
export type Packet = {kind:'verify';code:string} | {kind:'live'} | {kind:'state';info:CameraInfo} |
  {kind:'command';action:Command} | {kind:'saved';media:'photo'|'video'} |
  {kind:'ink';mark:InkMessage} | {kind:'plan';plan:CapturePlan} | {kind:'tick';progress:Progress} |
  {kind:'available';photo:boolean} |
  {kind:'studio';shotCheck?:true} | {kind:'check-shot'|'shot-ready';id:number} |
  {kind:'end'|'heartbeat'|'busy'|'failed'|'full'|'space'|'cancel'|'cancelled'|'complete'}

export function allowedPacket(p:Packet,host:boolean) {
  if(p.kind==='ink' || p.kind==='studio') return true
  if(host) return p.kind==='command' || p.kind==='plan' || p.kind==='cancel'
  return ['state','saved','available','tick','busy','failed','full','space','cancelled','complete'].includes(p.kind)
}

export function readPacket(value:unknown): Packet | null {
  if (typeof value!=='string'||value.length>4096) return null
  let p
  try { p=JSON.parse(value) } catch { return null }
  if(p?.kind!=='ink' && value.length>512) return null
  switch(p?.kind) {
    case 'ink': {
      const mark=readInk(p.mark)
      return mark ? {kind:'ink',mark} : null
    }
    case 'plan': return validPlan(p.plan) ? {kind:'plan',plan:p.plan} : null
    case 'tick': return validProgress(p.progress) ? {kind:'tick',progress:p.progress} : null
    case 'available': return typeof p.photo==='boolean' ? {kind:'available',photo:p.photo} : null
    case 'studio': return p.shotCheck===true ? {kind:'studio',shotCheck:true} : {kind:'studio'}
    case 'check-shot': case 'shot-ready':
      return Number.isSafeInteger(p.id) && p.id>0 ? {kind:p.kind,id:p.id} : null
    case 'cancel': case 'cancelled': case 'complete':
    case 'end': case 'heartbeat': case 'live': case 'busy': case 'failed': case 'full': case 'space':
      return {kind:p.kind}
    case 'verify':
      if (typeof p.code==='string' && /^\d{6}$/.test(p.code)) return {kind:'verify',code:p.code}
      break
    case 'saved':
      if (p.media==='photo'||p.media==='video') return {kind:'saved',media:p.media}
      break
    case 'command':
      if (['photo','record','stop','flip'].includes(p.action)) return {kind:'command',action:p.action}
      if (Number.isFinite(p.action?.zoom)) return {kind:'command',action:{zoom:p.action.zoom}}
      break
    case 'state': {
      const s=p.info
      if (s && ['environment','user'].includes(s.lens) &&
          [s.canFlip,s.canRecord,s.recording].every(v=>typeof v==='boolean') &&
          [s.zoom,s.minZoom,s.maxZoom,s.zoomStep].every(Number.isFinite) &&
          s.minZoom>0 && s.minZoom<=s.zoom && s.zoom<=s.maxZoom && s.maxZoom<=1000 && s.zoomStep>0) {
        return {kind:'state',info:s}
      }
    }
  }
  return null
}
