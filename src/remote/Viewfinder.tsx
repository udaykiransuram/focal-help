import {useEffect, useState} from 'react'
import {
  Aperture, Camera, CircleStop, Flashlight, FlashlightOff, Pencil, RotateCcw, Sun,
  SwitchCamera, Timer, Video, X,
} from 'lucide-react'
import {TimerSettings, type Tool} from './Studio.tsx'
import {snap} from './adjustments.ts'
import type {useSession} from './useSession.ts'
import type {CameraInfo} from './media.ts'
import './viewfinder.css'

type Session=ReturnType<typeof useSession>
type ControlsProps={session:Session, expanded?:boolean, fill?:boolean, tool:Tool, select:(tool:Tool)=>void}

const label=(n:number)=>String(+n.toFixed(2))

export function LiveBadge({session:s,status,live}:{session:Session,status:string,live:boolean}) {
  const recording=s.info?.recording
  const [seconds,setSeconds]=useState(0)
  useEffect(()=>{
    if(!recording) {setSeconds(0);return}
    const start=performance.now()
    const timer=setInterval(()=>setSeconds(Math.floor((performance.now()-start)/1000)),500)
    return ()=>clearInterval(timer)
  },[recording])
  return <span className="rc-badge">
    <i className={recording?'recording':live?'online':''}/>{status}
    {recording && <span>{Math.floor(seconds/60)}:{String(seconds%60).padStart(2,'0')}</span>}
  </span>
}

function presets({minZoom:min,maxZoom:max,zoomStep:step}:CameraInfo) {
  const values=[min,1,2,3,5,max].filter(n=>n>=min && n<=max)
  const stops=[...new Set(values.map(n=>+snap(n,min,max,step).toFixed(5)))]
  // Leave room for five fingertip-sized targets even on a narrow phone.
  if(stops.length>5) stops.splice(4,1)
  return stops
}

function LensScale({session:s,exposure,expanded}:{session:Session,exposure:boolean,expanded:boolean}) {
  const info=s.info!
  const value=exposure?info.exposure!:info.zoom
  const [drag,setDrag]=useState<number>()
  // During a drag, a delayed reply for the preceding step must not snap the
  // thumb away from the user's finger. Always settle on camera-reported values.
  useEffect(()=>{
    if(drag===undefined) return
    if(Math.abs(value-drag)<.00001 || s.failure) {setDrag(undefined);return}
    const timeout=setTimeout(()=>setDrag(undefined),1400)
    return ()=>clearTimeout(timeout)
  },[drag,value,s.failure])
  const n=(exposure?drag:s.zoomIntent)??value
  const unit=exposure ? (n>0?'+':'')+label(n)+' EV' : label(n)+'×'
  function adjust(amount:number) {
    if(exposure) setDrag(amount)
    void s.command(exposure?{exposure:amount}:{zoom:amount})
  }
  if(!exposure && info.maxZoom<=info.minZoom) return null
  return <div className="rc-scale">
    {!exposure && expanded && <div role="group" aria-label="Quick zoom" className="rc-presets">
      {presets(info).map(v=><button key={v} disabled={s.running} aria-label={'Zoom to '+label(v)+'×'}
        aria-pressed={Math.abs(info.zoom-v)<.00001} onClick={()=>adjust(v)}>{label(v)}×</button>)}
    </div>}
    <div className={'rc-zoom'+(exposure?' rc-exposure':'')}>
      <span>{unit}</span>
      <input type="range" aria-label={exposure?'Exposure compensation':'Zoom'} aria-valuetext={unit}
        min={exposure?info.minExposure:info.minZoom} max={exposure?info.maxExposure:info.maxZoom}
        step={exposure?info.exposureStep:info.zoomStep} value={n} disabled={s.running}
        onChange={e=>adjust(e.target.valueAsNumber)}/>
      {exposure && <button aria-label="Reset exposure" title="Reset exposure" disabled={s.running}
        onClick={()=>adjust(snap(0,info.minExposure!,info.maxExposure!,info.exposureStep!))}><RotateCcw size={18}/></button>}
    </div>
  </div>
}

function ViewfinderNotice({session:s,fill}:{session:Session,fill:boolean}) {
  const [notice,setNotice]=useState('')
  const i=s.info!
  useEffect(()=>{
    const tips=[i.canFocus?'Tap to focus':'',i.maxZoom>i.minZoom?'Pinch to zoom':''].filter(Boolean)
    setNotice(fill?'Preview cropped · Full frame saved':tips.join(' · ') || 'Zoom and tap focus unavailable on this lens')
    const timer=setTimeout(()=>setNotice(''),3800)
    return ()=>clearTimeout(timer)
  },[i.canFocus,i.lens,i.maxZoom,i.minZoom,fill])
  useEffect(()=>{
    if(!s.message) return
    setNotice(s.message)
    const timer=setTimeout(()=>setNotice(''),2300)
    return ()=>clearTimeout(timer)
  },[s.message])
  const error=s.failure || (s.full?'Album full. Exit full screen to save or remove captures.':'') ||
    (s.connection?.usageWarning?'Near the 400 MB relay limit. Stop recording now.':'')
  if(s.running || !(error || notice)) return null
  return <span className="rc-notice" role={error?'alert':'status'}>{error || notice}</span>
}

export function Controls({session:s,expanded=false,fill=false,tool,select}:ControlsProps) {
  const i=s.info!
  const [showExposure,setExposure]=useState(false)
  const exposure=showExposure && i.exposure!==undefined
  const drawing=tool==='Draw'
  const timer=expanded && tool==='Timer'
  const Torch=i.torch?Flashlight:FlashlightOff
  const usableLight=i.torch!==undefined
  const canAdjust=usableLight || i.exposure!==undefined
  return <div className="rc-controls">
    {expanded && !drawing && !timer && <ViewfinderNotice session={s} fill={fill}/>}
    {(canAdjust || expanded) && <div className="rc-adjust" role="group" aria-label="Lens controls">
      {usableLight && <button aria-label="Torch" title="Continuous camera light" aria-pressed={i.torch}
        disabled={s.running} onClick={()=>s.command({torch:!i.torch})}><Torch/>Torch</button>}
      {i.exposure!==undefined && <button aria-label="Exposure" aria-pressed={exposure} disabled={s.running}
        onClick={()=>setExposure(v=>!v)}><Sun/>Exposure</button>}
      {expanded && s.studio && <>
        <button aria-pressed={timer} disabled={s.running||i.recording||s.full}
          onClick={()=>select(timer?null:'Timer')}><Timer/>Timer</button>
        <button aria-pressed={drawing} disabled={s.running} onClick={()=>select(drawing?null:'Draw')}><Pencil/>Draw</button>
      </>}
    </div>}
    {timer && <div className="rc-timer-sheet rc-tool-panel" onKeyDown={e=>{
      if(e.key==='Escape'){e.preventDefault();select(null)}
    }}>
      <div className="rc-tool-head"><h3>Timer &amp; burst</h3>
        <button aria-label="Close tool" onClick={()=>select(null)}><X size={20}/></button>
      </div>
      <TimerSettings run={plan=>{select(null);void s.execute(plan)}}/>
    </div>}
    {!timer && !(expanded && drawing) && <LensScale key={exposure?'ev':'zoom'} session={s} exposure={exposure} expanded={expanded}/>}
    <div className="rc-buttons">
      <button disabled={!i.canFlip||i.recording||s.running} onClick={()=>s.command('flip')} aria-label="Flip camera">
        <SwitchCamera/>{i.canFlip?'Flip':'One lens'}
      </button>
      <button className="rc-take" aria-label="Take photo" disabled={s.full||i.recording||s.running} onClick={()=>s.command('photo')}>
        <span>{expanded?<Aperture/>:<Camera/>}</span>Photo
      </button>
      <button aria-label={i.recording?'Stop recording':'Start recording'}
        disabled={!i.canRecord||s.running||(!i.recording&&s.full)} onClick={()=>s.command(i.recording?'stop':'record')}>
        {i.recording?<CircleStop/>:<Video/>}{i.recording?'Stop':i.canRecord?'Video':'No video'}
      </button>
    </div>
    {!expanded && i.recording && <p className="rc-note">Silent video · 60 seconds or 32 MB. Tap Stop to keep the clip.</p>}
    {!expanded && s.full && <p role="alert">Save and remove a capture on the camera phone to make room.</p>}
  </div>
}
