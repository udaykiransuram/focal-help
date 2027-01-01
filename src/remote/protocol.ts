import type {CameraInfo} from './media.ts'
import type {Adjustment} from './adjustments.ts'
import type {CapturePlan} from './commands.ts'
import {readInk,type InkMessage} from './ink.ts'
import {validPlan,validProgress,type Progress} from './sequence.ts'

export type Command = 'photo'|'record'|'stop'|'flip'|Adjustment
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

const object = (v:unknown):v is Record<string,unknown> =>
  typeof v==='object' && v!==null && !Array.isArray(v)
const bounded = (v:unknown,min:number,max:number):v is number =>
  typeof v==='number' && Number.isFinite(v) && v>=min && v<=max
const zoomValue = (v:unknown):v is number => bounded(v,0,1000) && v>0
const ev = (v:unknown):v is number => bounded(v,-32,32)

function readCommand(action:unknown):Command|null {
  if(action==='photo'||action==='record'||action==='stop'||action==='flip') return action
  // Exactly one operation per request. Lens-specific limits are checked on the camera.
  if(!object(action) || Object.keys(action).length!==1) return null
  if(zoomValue(action.zoom)) return {zoom:action.zoom}
  if(typeof action.torch==='boolean') return {torch:action.torch}
  if(ev(action.exposure)) return {exposure:action.exposure}
  const point=action.focus
  if(object(point) && Object.keys(point).length===2 && bounded(point.x,0,1) && bounded(point.y,0,1))
    return {focus:{x:point.x,y:point.y}}
  return null
}

function readCamera(value:unknown):CameraInfo|null {
  if(!object(value)) return null
  const {lens,canFlip,canRecord,recording,zoom,minZoom,maxZoom,zoomStep,torch,canFocus}=value
  if((lens!=='environment' && lens!=='user') || typeof canFlip!=='boolean' ||
    typeof canRecord!=='boolean' || typeof recording!=='boolean' ||
    !zoomValue(minZoom) || !zoomValue(maxZoom) || !bounded(zoom,minZoom,maxZoom) || !zoomValue(zoomStep)) return null

  // Older cameras send only the basic fields. Never forward arbitrary device metadata.
  const info:CameraInfo={lens,canFlip,canRecord,recording,zoom,minZoom,maxZoom,zoomStep}
  if(torch!==undefined) {
    if(typeof torch!=='boolean') return null
    info.torch=torch
  }
  if(canFocus!==undefined) {
    if(typeof canFocus!=='boolean') return null
    info.canFocus=canFocus
  }
  const {minExposure,maxExposure,exposure,exposureStep}=value
  if([minExposure,maxExposure,exposure,exposureStep].some(v=>v!==undefined)) {
    if(!ev(minExposure) || !ev(maxExposure) || minExposure>=maxExposure ||
      !bounded(exposure,minExposure,maxExposure) ||
      !bounded(exposureStep,0,maxExposure-minExposure) || exposureStep<=0) return null
    return {...info,minExposure,maxExposure,exposure,exposureStep}
  }
  return info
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
    case 'command': {
      const action=readCommand(p.action)
      return action ? {kind:'command',action} : null
    }
    case 'state': {
      const info=readCamera(p.info)
      return info ? {kind:'state',info} : null
    }
  }
  return null
}
