import {useEffect, useRef, useState} from 'react'
import {ArrowDownToLine, ImageIcon, Pencil, Send, Sparkles, SquareTerminal, Timer, X} from 'lucide-react'
import {parseCommand, type CapturePlan} from './commands.ts'
import {readFrame, type Reading, type Scene} from './director.ts'
import type {useSession} from './useSession.ts'
import type {Shot} from './media.ts'
import './studio.css'

type Session=ReturnType<typeof useSession>
type Execute=(plan:CapturePlan)=>void
const tools=[['Timer',Timer],['Draw',Pencil],['Director',Sparkles],['Command',SquareTerminal]] as const
export type Tool=typeof tools[number][0] | null
export type Target=Reading['target']

function Choices({label,values,value,onChange,seconds=false}:{
  label:string,values:number[],value:number,onChange:(n:number)=>void,seconds?:boolean
}) {
  return <div className="rc-choice">
    <strong>{label}</strong>
    <div role="group" aria-label={label}>
      {values.map(n=><button key={n} aria-pressed={n===value} onClick={()=>onChange(n)}>
        {seconds ? n ? n+'s' : 'Off' : n}
      </button>)}
    </div>
  </div>
}

export function TimerSettings({run}:{run:Execute}) {
  const [delay,setDelay]=useState(3)
  const [count,setCount]=useState(1)
  return <>
    <p>Choose a delay and how many photos to take. Both phones show the countdown.</p>
    <Choices label="Delay" values={[0,3,5,10]} value={delay} onChange={setDelay} seconds/>
    <Choices label="Photos" values={[1,2,3,4,5]} value={count} onChange={setCount}/>
    <button className="rc-main" onClick={()=>run({delay,count})}>
      {delay?'Start '+delay+'s timer'+(count>1?' · '+count+' photos':''):count===1?'Take one photo':'Take '+count+' photos'}
    </button>
  </>
}

function Command({session:s,run}:{session:Session,run:Execute}) {
  const [value,setValue]=useState('')
  const [review,setReview]=useState(false)
  const input=useRef<HTMLInputElement>(null)
  const info=s.info!
  // A relative instruction must be reviewed again if the other phone reframes.
  useEffect(()=>setReview(false),[info.zoom,info.lens])
  const example='Take 3 photos in 5 seconds'
  const result=review?parseCommand(value,info):null
  const plan=result && 'plan' in result?result.plan:undefined
  function change(text:string) { setValue(text);setReview(false) }
  return <form className="rc-composer" onSubmit={e=>{
    e.preventDefault()
    if(!review) { setReview(true);input.current?.blur() }
  }}>
    <p>Type or dictate with your keyboard. Review the action before it runs.</p>
    <input aria-label="Camera command" placeholder={example} autoComplete="off" maxLength={200} ref={input}
      value={value} onChange={e=>change(e.target.value)} enterKeyHint="go"/>
    <div className="rc-examples">
      {[example,...(info.canFlip?['Switch camera']:[]),...(info.maxZoom>=2 && info.minZoom<2?['Zoom to 2×']:[])].map(text=>
        <button key={text} type="button" onClick={()=>{change(text);setReview(true)}}>{text}</button>)}
    </div>
    {result && ('error' in result?<p role="alert">{result.error}</p>:<strong role="status">{result.summary}</strong>)}
    {plan ? <button className="rc-main" type="button" onClick={()=>run(plan)}>Run command</button>
      :<button className="rc-main" type="submit" disabled={!value.trim()}>Review command</button>}
  </form>
}

function Director({session:s,ask,mark}:{session:Session,ask:(q:string)=>void,mark:(p:Target)=>void}) {
  const [scene,choose]=useState<Scene>('Product')
  const [result,show]=useState<Reading>()
  const [error,fail]=useState('')
  const advice=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    if(result) advice.current?.scrollIntoView({block:'nearest'})
  },[result])
  function analyze() {
    fail('')
    try {
      const reading=readFrame(s.video.current!,scene)
      show(reading)
      mark(reading.target)
    } catch {
      mark(undefined)
      show(undefined)
      fail('Wait for a moving preview, then try again.')
    }
  }
  useEffect(()=>()=>mark(undefined),[mark])
  return <>
    <p>Check one frame on this phone. The image stays on your device.</p>
    <div className="rc-analyze">
      <select aria-label="Scene" value={scene} onChange={e=>{
        choose(e.target.value as Scene);show(undefined);mark(undefined);fail('')
      }}>
        {['Product','Portrait','Group','Landscape'].map(n=><option key={n}>{n}</option>)}
      </select>
      <button className={result?'rc-outline':'rc-main'} onClick={analyze}>{result?'Check again':'Analyze frame'}</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {result && <div className="rc-reading" ref={advice}>
      <div role="status">
        <div className="rc-metrics">{result.metrics.map(m=><span key={m}>{m}</span>)}</div>
        {result.target && <p>The yellow marker shows where detail was strongest in this frame.</p>}
        <ul>{result.tips.map(tip=><li key={tip}>{tip}</li>)}</ul>
      </div>
      <details><summary>What will AI receive?</summary><p>{result.prompt}</p></details>
      <button className="rc-main" onClick={()=>ask(result.prompt)}><Sparkles size={18}/>Ask AI director</button>
      <p>Only the scene and measurements go to AI Connect. No image is sent.</p>
    </div>}
  </>
}

export function Studio({session:s,tool,select,ask,mark}:{
  session:Session,tool:Tool,select:(tool:Tool)=>void,ask:(q:string)=>void,mark:(p:Target)=>void
}) {
  const pane=useRef<HTMLDivElement>(null)
  const nav=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    if(!tool || tool==='Draw') return
    pane.current?.scrollIntoView({block:'nearest'})
  },[tool])
  function run(plan:CapturePlan) {
    select(null)
    void s.execute(plan)
    s.video.current?.scrollIntoView({block:'center'})
  }
  function dismiss() {
    nav.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({preventScroll:true})
    select(null)
  }
  return <div className="rc-studio" onKeyDown={e=>{if(e.key==='Escape')dismiss()}}>
    <div className="rc-tools" role="group" aria-label="Camera tools" ref={nav}>
      {tools.map(([name,Icon])=><button key={name} aria-pressed={name===tool}
        disabled={s.running || (name!=='Draw' && name!=='Director' && (s.full || s.info?.recording))}
        onClick={()=>{
          select(name===tool?null:name)
          if(name==='Draw') s.video.current?.scrollIntoView({block:'center'})
        }}><Icon aria-hidden="true"/>{name}</button>)}
    </div>
    {tool && tool!=='Draw' && <div ref={pane} className="rc-tool-panel" key={tool}>
      <div className="rc-tool-head">
        <h3>{tool==='Timer'?'Timer & burst':tool==='Command'?'Camera command':'AI camera director'}</h3>
        <button aria-label="Close tool" onClick={dismiss}><X size={20}/></button>
      </div>
      {tool==='Timer'?<TimerSettings run={run}/>:tool==='Command'?
        <Command session={s} run={run}/>:<Director key={s.info?.lens} session={s} ask={ask} mark={mark}/>}
    </div>}
    {tool==='Draw' && <p className="rc-note">Draw on the preview. Both phones see marks for 30 seconds. Photos stay clean.</p>}
  </div>
}

const pending=['requesting','requested','offered','offering','receiving','sending']
export function OfferOriginal({session:s,shot}:{session:Session,shot:Shot}) {
  if(!s.host || s.phase!=='live' || !s.canOffer(shot) || !s.delivery || s.delivery.phase==='closed') return null
  return <button className="rc-offer" disabled={pending.includes(s.delivery.phase) || s.delivery.phase==='connecting'}
    onClick={()=>s.offer(shot)}><Send size={16}/>Share this original</button>
}

export function TransferPanel({session:s}:{session:Session}) {
  const box=useRef<HTMLDivElement>(null)
  const phase=s.delivery?.phase
  useEffect(()=>{
    if(phase==='requested'||phase==='offered') box.current?.scrollIntoView({block:'nearest'})
  },[phase])
  if(!s.delivery || !phase || phase==='connecting') return null
  const {bytes,size,message}=s.delivery
  const request=phase==='requested'
  const incoming=request||phase==='offered'
  const received=phase==='received' ? s.received : undefined
  const canRequest=!s.host && s.available && !pending.includes(phase) && phase!=='closed' && !s.running
  if(!received && (!message || phase==='received') && !pending.includes(phase) && !canRequest) return null
  const sizeLabel=(n:number)=>n>1024*1024?(n/1024/1024).toFixed(1)+' MB':Math.max(1,Math.round(n/1024))+' KB'
  return <div className="rc-transfer" ref={box} aria-live="polite">
    {incoming?<div>
      <div className="rc-photo-row">
        {s.requested && <img src={s.requested.url} alt="Photo requested"/>}
        <div>
          <strong>{request?s.requested?'Share this original?':'No original available':'Accept original photo?'}</strong>
          <p>{request && !s.requested?'Take a photo first.':
            sizeLabel(s.requested?.size??size)+' JPEG · May include camera or location metadata.'}</p>
        </div>
      </div>
      <div className="rc-transfer-actions">
        {(!request || s.requested) && <button className="rc-main" onClick={()=>request?s.offer(s.requested!):s.accept()}>
          {request?'Send original':'Accept original'}</button>}
        <button className="rc-text" aria-label="Decline transfer" onClick={s.decline}>Decline</button>
      </div>
    </div>: pending.includes(phase)?<div className="rc-photo-row">
      <div><strong>{phase==='requesting'?'Request sent':phase==='offering'?'Waiting for acceptance':
        phase==='receiving'?'Receiving original…':'Sending original…'}</strong>
        {!!size && <progress aria-label="Photo transfer" max={size} value={bytes}/>}</div>
      <button className="rc-text" onClick={s.cancelTransfer}>Cancel transfer</button>
    </div>:<>
      {received && <div className="rc-photo-row">
        <img src={received.url} alt=""/>
        <div><strong>Original received</strong><p>{sizeLabel(received.size)} JPEG</p></div>
        <a className="rc-outline" download={received.name} href={received.url}><ArrowDownToLine size={16}/>Save JPEG</a>
      </div>}
      {message && phase!=='received' && <p>{message}</p>}
      {canRequest && <div className="rc-photo-row">
        <ImageIcon size={23} aria-hidden="true"/>
        <div><strong>On camera</strong><p>Latest shareable JPEG</p></div>
        <button className="rc-outline" onClick={s.request}><ArrowDownToLine size={16}/>Request original</button>
      </div>}
    </>}
  </div>
}
