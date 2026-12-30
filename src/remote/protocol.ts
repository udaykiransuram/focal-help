import type {CameraInfo} from './media.ts'

export type Command = 'photo'|'record'|'stop'|'flip'|{zoom:number}
export type Packet = {kind:'verify';code:string} | {kind:'live'} | {kind:'state';info:CameraInfo} |
  {kind:'command';action:Command} | {kind:'saved';media:'photo'|'video'} |
  {kind:'end'|'heartbeat'|'busy'|'failed'|'full'|'space'}

export function readPacket(value:unknown): Packet | null {
  if (typeof value!=='string'||value.length>512) return null
  let p
  try { p=JSON.parse(value) } catch { return null }
  switch(p?.kind) {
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
