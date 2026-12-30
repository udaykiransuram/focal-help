import type {CapturePlan} from './commands.ts'
import type {CameraInfo} from './media.ts'

export type Progress = {seconds:number, index:number, total:number}
const integer = (v:unknown, min:number, max:number) =>
  typeof v==='number' && Number.isInteger(v) && v>=min && v<=max

export function validPlan(value:unknown):value is CapturePlan {
  if (!value || typeof value!=='object' || Array.isArray(value) ||
    !Object.keys(value).every(k=>['delay','count','zoom','flip'].includes(k))) return false
  const {count,delay,zoom,flip}=value as CapturePlan
  return integer(count,0,5) && integer(delay,0,10) &&
    (zoom===undefined || (Number.isFinite(zoom) && zoom>0 && zoom<=1000)) &&
    (flip===undefined || (flip===true && zoom===undefined)) &&
    (count>0 || (delay===0 && (flip===true || zoom!==undefined)))
}
export function validProgress(value:unknown):value is Progress {
  if(!value || typeof value!=='object') return false
  const {seconds,index,total}=value as Progress
  return integer(total,1,5) && integer(index,1,total) && integer(seconds,0,10)
}
export function supported(plan:CapturePlan,info:CameraInfo) {
  if(!validPlan(plan) || info.recording || (plan.flip && !info.canFlip)) return false
  if(plan.zoom===undefined) return true
  const {minZoom,maxZoom,zoomStep}=info
  if(minZoom===maxZoom || plan.zoom<minZoom || plan.zoom>maxZoom) return false
  const position=minZoom + Math.round((plan.zoom-minZoom)/zoomStep)*zoomStep
  return Math.abs(Math.min(maxZoom,position)-plan.zoom)<1e-6
}

function sleep(ms:number,signal:AbortSignal) {
  return new Promise<void>(resolve=>{
    function done() {
      clearTimeout(timer)
      signal.removeEventListener('abort',done)
      resolve()
    }
    const timer=setTimeout(done,ms)
    signal.addEventListener('abort',done,{once:true})
    if(signal.aborted) done()
  })
}

// Only the camera owns the shutter and the monotonic clock. The controller
// renders those ticks, so unsynchronized device wall clocks do not matter.
export async function sequence(plan:CapturePlan,signal:AbortSignal,actions:{
  progress:(progress:Progress)=>boolean
  zoom:(n:number)=>Promise<boolean>
  flip:()=>Promise<boolean>
  capture:()=>Promise<boolean>
  now?:()=>number
}) {
  const active=()=>!signal.aborted && !globalThis.document?.hidden
  if(!validPlan(plan) || !active()) return false
  if(plan.flip && !await actions.flip()) return false
  if(plan.zoom!==undefined && !await actions.zoom(plan.zoom)) return false
  const now=actions.now ?? (()=>performance.now())
  const deadline=now()+1000*plan.delay
  for(let remaining=plan.delay;remaining>0;remaining--) {
    if(!active() || !actions.progress({seconds:remaining,index:1,total:plan.count})) return false
    const delay=deadline-now()-1000*(remaining-1)
    if(delay>0) await sleep(delay,signal)
    if(!active() || now()>deadline+1000) return false
  }
  for(let index=1;index<=plan.count;index++) {
    if(!active() || !actions.progress({seconds:0,index,total:plan.count}) || !await actions.capture()) return false
    if(index<plan.count) {
      const next=now()+550
      await sleep(550,signal)
      if(now()>next+1000) return false
    }
  }
  return active()
}
