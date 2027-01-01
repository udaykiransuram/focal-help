import {useEffect, useLayoutEffect, useRef, useState, type RefObject} from 'react'
import {
  Activity, ArrowLeft, ArrowRight, Camera as CameraIcon, Check, ChevronDown, Download,
  Copy, Maximize, Minimize, Globe2, Grid3X3, Link2, LockKeyhole, MicOff, QrCode, Send, Smartphone, Trash2, X,
  Signal, SignalLow, SignalMedium, SignalZero,
} from 'lucide-react'
import {readPairLink} from './pairlink.ts'
import type {Invite} from './signal.ts'
import {useSession} from './useSession.ts'
import PairCode from './PairCode.tsx'
import './remote.css'
import {OfferOriginal,Studio,TransferPanel,type Tool,type Target} from './Studio.tsx'
import Ink from './Ink.tsx'
import {Controls,LiveBadge} from './Viewfinder.tsx'
import ViewfinderGestures from './ViewfinderGestures.tsx'
import {useViewfinder} from './useViewfinder.ts'

type Session=ReturnType<typeof useSession>
type AlbumGuard=RefObject<((next:string)=>void)|null>
type Ask=(question:string)=>void

function Starting({session:s}:{session:Session}) {
  const [slow,setSlow]=useState(false)
  useEffect(()=>{
    const timer=window.setTimeout(()=>setSlow(true),8000)
    return ()=>window.clearTimeout(timer)
  },[])
  const permission=s.host && !s.byLink && !s.info
  return <div role="status">
    <h2>{s.byLink?'Creating your link…':s.host?'Preparing your camera…':'Connecting…'}</h2>
    <p>{s.byLink?'Your camera stays off until you approve the controller.':permission?'Allow camera access if prompted. Nothing is shared yet.':
      s.host?'Your preview is private until you approve.':'Ask the camera owner to return to Focal.'}</p>
    {slow && !permission && <p className="rc-note">Still connecting. Keep this page open, or tap End session to cancel.</p>}
  </div>
}

function CompositionGrid({video,grid,target}:{video:RefObject<HTMLVideoElement|null>,grid:boolean,target:Target}) {
  const [size,resize]=useState({width:0,height:0})
  useLayoutEffect(()=>{
    const el=video.current
    if(!el) return
    function fit() {
      if(!el?.videoWidth || !el.videoHeight) return
      const factor=Math.min(el.clientWidth/el.videoWidth,el.clientHeight/el.videoHeight)
      resize({width:el.videoWidth*factor,height:el.videoHeight*factor})
    }
    fit()
    const observer=new ResizeObserver(fit)
    observer.observe(el)
    el.addEventListener('resize',fit)
    return ()=>{observer.disconnect();el.removeEventListener('resize',fit)}
  },[video])
  return <div aria-hidden="true" className={grid?'rc-grid':'rc-frame'} style={size}>
    {target && <span className="rc-marker" style={{left:target.x*100+'%',top:target.y*100+'%'}}/>}
  </div>
}

function ConnectionDetails({connection}:{connection:Session['connection']}) {
  const {quality='Checking',route='Unknown',latencyMs,lossPercent}=connection ?? {}
  const Icon={Good:Signal,Fair:SignalMedium,Poor:SignalLow,Interrupted:SignalZero,Unavailable:Activity,Checking:Activity}[quality]
  return <details className="rc-connection">
    <summary data-quality={quality}>
      <Icon size={20} aria-hidden="true"/>
      <span aria-live="polite" aria-atomic="true"><span className="sr-only">Connection quality </span>{quality}</span>
      {latencyMs!==undefined && <span className="rc-delay">{latencyMs} ms<span className="sr-only"> round trip</span></span>}
      <span className="rc-route"><span className="sr-only">Network path </span><span data-testid="connection-path">{route}</span></span>
      <ChevronDown size={17} aria-hidden="true"/>
    </summary>
    <p className="rc-note">{route==='Relay' ? 'Video travels through a Cloudflare TURN relay.' :
      route==='Direct' ? 'Video travels directly between devices.' : 'This browser hasn’t reported the current network path.'}</p>
    <p className="rc-note">
      {latencyMs===undefined ? 'Round-trip time unavailable.' : `Round-trip time is ${latencyMs} ms.`}
      {' '}{lossPercent===undefined ? 'Packet loss unavailable.' : `Recent video packet loss is ${lossPercent}%.`}
    </p>
    {(quality==='Poor' || quality==='Interrupted') && <p className="rc-note">Check both connections. Wait for the preview to catch up before taking a photo.</p>}
  </details>
}

function Album({session:s}:{session:Session}) {
  if(!s.album.length) return null
  return <section className="rc-album" aria-label="Captures">
    <h2>{s.host?'On this camera':'Received photos'} <span>({s.album.length})</span></h2>
    <p>Save the files you want before leaving or reloading this page.</p>
    {s.host && s.phase==='live' && <p className="rc-note">Only share photos you trust this person to keep. Original JPEGs may contain camera or location metadata.</p>}
    <div className="rc-files">{s.album.map(shot=><div key={shot.url}>
      {shot.type==='photo'?<img src={shot.url} alt="Captured photo"/>:
        <video controls playsInline muted src={shot.url} aria-label="Recorded clip"/>}
      <div>
        <a href={shot.url} download={shot.name}><Download size={17}/>Save {shot.type}</a>
        <button aria-label={'Remove '+shot.type} onClick={()=>s.remove(shot)}><Trash2 size={17}/></button>
      </div>
      {shot.source && <p className="rc-note">{shot.source==='native'?'Camera JPEG':'Preview JPEG'} · {Math.ceil(shot.size/1024)} KB
        {shot.size>12*1024*1024?' · Too large to share':''}</p>}
      <OfferOriginal session={s} shot={shot}/>
    </div>)}</div>
  </section>
}

function Approve({session:s}:{session:Session}) {
  const [value,setValue]=useState('')
  const valid=!!s.code && value===s.code
  return <div className="rc-approve">
    <h2>Allow this device?</h2>
    <p>{s.byLink?'Ask the person you invited for the six digits on their screen. Enter them only if you trust the sender.':
      'Enter the six digits shown on the controller. Only approve a device you trust.'}</p>
    <input aria-label="Controller code" inputMode="numeric" autoComplete="off" placeholder="000000"
      disabled={s.approving} value={value} onChange={e=>setValue(e.target.value.replace(/\D/g,'').slice(0,6))}/>
    {value.length===6 && !valid && <p role="alert">That code doesn’t match.</p>}
    <p className="rc-note">{s.byLink && <strong>Allow control opens your camera and starts sharing. </strong>}
      The controller can see video, take timed photos, record silent clips, switch lenses, turn on the torch, and adjust zoom, exposure and focus where supported. You choose which original photos to send. Anyone watching can record the screen.</p>
    <button type="button" className="rc-main" disabled={!valid||s.approving} onClick={()=>s.approve(value)}><Check/>Allow control</button>
    {s.approving && <p role="status">{s.byLink?'Opening your camera… Allow camera access if prompted.':'Starting live preview…'}</p>}
    <button className="rc-text" type="button" onClick={()=>s.end('Request declined.')}>Decline</button>
  </div>
}

function ControllerCode({code}:{code:string}) {
  const [copy,setCopy]=useState<'ready'|'copied'|'manual'>('ready')
  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code)
      setCopy('copied')
    } catch {setCopy('manual')}
  }
  return <>
    <h2>Confirm on the camera phone</h2>
    <p>Show this code to the camera owner or send it back privately. Return here before they tap <strong>Allow control</strong>.</p>
    <div className="rc-digits">
      <strong className="rc-code" data-testid="pair-code">{code}</strong>
      <button type="button" className="rc-text" onClick={copyCode} aria-live="polite">
        {copy==='copied'?<><Check/>Copied</>:<><Copy/>Copy code</>}
      </button>
    </div>
    {copy==='manual' && <p role="status">Select the six digits above to copy them.</p>}
    <p role="status">Waiting for approval…</p>
  </>
}

function StartOptions({session:s}:{session:Session}) {
  return <div className="rc-options">
    <button className="rc-main" onClick={()=>s.start()}>{s.host?<CameraIcon/>:<Link2/>}{s.host?'Start camera':'Connect to camera'}</button>
    {s.host && <button className="rc-main rc-secondary" onClick={()=>s.start(true)}><Send/>Invite by link</button>}
  </div>
}

function JoinPaste({join}:{join:(link:Invite)=>void}) {
  const [error,setError]=useState(false)
  return <details className="rc-paste">
    <summary><Link2 size={18}/>Have a pairing link?</summary>
    <form onSubmit={e=>{
      e.preventDefault()
      const input=e.currentTarget.elements.namedItem('link') as HTMLInputElement
      const link=readPairLink(input.value.trim())
      if(!link) {setError(true);return}
      input.value=''
      join(link)
    }}>
      <input name="link" type="text" inputMode="url" spellCheck={false} aria-label="Pairing link" placeholder="Paste a Focal link" autoComplete="off" maxLength={512}/>
      <button type="submit" aria-label="Open pairing link"><ArrowRight/></button>
    </form>
    {error && <p role="alert">Use a full pairing link from this Focal site.</p>}
  </details>
}

function RemoteSession({link,join,ask,protectAlbum}:{link:Invite|null;join:(link:Invite|null)=>void;ask:Ask;protectAlbum:AlbumGuard}) {
  const s=useSession(link)
  const {phase,host}=s
  const [grid,setGrid]=useState(false)
  const [tool,select]=useState<Tool>(null)
  const [target,mark]=useState<Target>()
  const active=phase!=='idle' && phase!=='ended'
  const live=phase==='live'
  const incoming=s.delivery?.phase==='requested' || s.delivery?.phase==='offered'
  const view=useViewfinder(live && !!s.info && !incoming)
  const {expanded,exit}=view
  const videoOn=(host && active && (!s.byLink || !!s.info)) || live
  const title=phase==='ended'?'Session ended':host?'Camera remote':'Remote control'
  const interrupted=live && s.connection?.quality==='Interrupted'
  const status=s.info?.recording?'Recording':interrupted?'Interrupted':live?'Live':videoOn?'Private preview':host?'Camera off':'Waiting for camera'
  const leaveDialog=useRef<HTMLDialogElement>(null)
  const destination=useRef('')
  useEffect(()=>{
    if(!live) {select(null);setGrid(false)}
    if(s.running) {
      select(null)
      s.video.current?.scrollIntoView({block:'center'})
    }
  },[live,s.running,s.video])
  useEffect(()=>{
    if(s.info?.recording || s.full) select(open=>open==='Timer' || open==='Command'?null:open)
  },[s.info?.recording,s.full])
  useLayoutEffect(()=>{
    if(!s.album.length && !live) {
      leaveDialog.current?.close()
      return
    }
    const leave=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true}
    // In-app links and Back can change the fragment without beforeunload.
    protectAlbum.current=next=>{
      if(expanded) {exit();return}
      destination.current=next
      leaveDialog.current?.showModal()
    }
    if(s.album.length) window.addEventListener('beforeunload',leave)
    return ()=>{
      protectAlbum.current=null
      window.removeEventListener('beforeunload',leave)
    }
  },[s.album.length,live,protectAlbum,expanded,exit])
  return <section className={'rc '+(live?'rc-live':'')} aria-labelledby="remote-title">
    <div className="rc-head">
      <a href="#"><ArrowLeft/>Help Center</a>
      {active && <button className="rc-end" onClick={()=>s.end()}><X/>End session</button>}
    </div>
    <h1 id="remote-title">{title}</h1>
    <div className="rc-body">
      <div ref={view.screen} className={'rc-screen '+(videoOn?'is-on':'')+(expanded?' rc-expanded':'')}
        role={expanded?'dialog':undefined} aria-modal={expanded||undefined}
        aria-label={expanded?'Full screen camera':undefined} hidden={phase==='ended'}>
        <video aria-label={host?'Local camera preview':'Live camera preview'} ref={s.video} playsInline autoPlay muted/>
        {!videoOn && <div className="rc-still" aria-hidden="true"/>}
        <div className="rc-overlay">
          <LiveBadge session={s} status={status} live={live&&!interrupted}/>
          {live ? <>
            {expanded && <button className="rc-fit" title={view.fill?'Show full frame':'Fill preview without cropping photos'}
              aria-label={view.fill?'Show full frame':'Fill preview'} onClick={()=>view.setFill(!view.fill)}>
              {view.fill?'Fit':'Fill'}
            </button>}
            <button aria-label="Composition grid" title="Composition grid" aria-pressed={grid} onClick={()=>setGrid(v=>!v)}><Grid3X3/></button>
            {s.info && <button className="rc-expand" ref={view.toggle} aria-label={expanded?'Exit full screen':'Enter full screen'}
              title={expanded?'Exit full screen':'Full screen'} disabled={incoming}
              onClick={()=>{select(null);if(expanded) exit();else view.enter()}}>
              {expanded?<Minimize/>:<><Maximize/><span>Full screen</span></>}
            </button>}
            {expanded && <button className="rc-leave-live" aria-label="End session" onClick={()=>s.end()}>End</button>}
          </> : <MicOff/>}
        </div>
        {(grid || target) && live && <CompositionGrid video={s.video} grid={grid} target={target}/>}
        {live && s.info && <ViewfinderGestures session={s} expanded={expanded}
          disabled={tool==='Draw' || interrupted || (expanded&&tool==='Timer')}/>}
        {live && s.info && s.studio && <Ink video={s.video} active={tool==='Draw'} done={()=>select(null)}
          lens={s.info.lens} send={s.sendInk} subscribe={s.subscribe}/>}
        {s.countdown && <div className="rc-countdown" data-testid="countdown" role="status">
          <strong>{s.countdown.seconds || (s.countdown.index+' / '+s.countdown.total)}</strong>
          <button onClick={s.cancel} aria-label="Cancel timer"><X size={18}/>Cancel timer</button>
        </div>}
        {!videoOn && <div className="rc-marks"><div/><div/><div/><div/></div>}
        {expanded && s.info && <Controls key={s.info.lens} session={s} expanded fill={view.fill} tool={tool} select={select}/>}
        {s.playBlocked && <button className="rc-main rc-play" onClick={s.play}>Play preview</button>}
      </div>
      <div className="rc-rail">
        {phase==='idle' && <>
          <div className="rc-kicker">{host?<CameraIcon/>:<Smartphone/>}{host?'Camera phone':'Controller phone'}</div>
          <h2>{host?'Take the shot from another phone.':'Ready to pair?'}</h2>
          <p>{host?'Let someone you trust frame the shot and press the shutter. The phones can be on different networks.':
            'Connect to request a live preview. The camera owner will confirm your code before you can see or control anything.'}</p>
          <div className="rc-how">
            {host?<><p><QrCode/>Start the camera to pair nearby with a QR code.</p>
              <p><Send/>Invite by link to keep the camera off until you approve.</p></>:<>
              <p><Globe2/>You can connect from a different network.</p>
              <p><LockKeyhole/>You won’t need to share this phone’s camera.</p>
            </>}
            <p><MicOff/>No audio. Photo sharing needs approval.</p>
          </div>
          <StartOptions session={s}/>
          {host && <JoinPaste join={join}/>}
        </>}
        {phase==='starting' && <Starting session={s}/>}
        {phase==='scan' && s.qr && <>
          <h2>{s.byLink?'Invite a controller':'Pair your controller'}</h2>
          <PairCode {...s.qr} byLink={s.byLink} onExpire={()=>s.end('Pairing link expired. Start again for a new code.')}/>
        </>}
        {phase==='confirm' && (host?<Approve session={s}/>:<ControllerCode code={s.code}/>)}
        {live && s.info && <>
          <h2>{host?'Camera connected':'Camera controls'}</h2>
          <ConnectionDetails connection={s.connection}/>
          {s.connection?.usageWarning && <p role="alert">Near the 400 MB relay limit. Stop recording now to keep your clip.</p>}
          {!expanded && <Controls key={s.info.lens} session={s} tool={tool} select={select}/>}
          {!expanded && s.studio && <Studio session={s} tool={tool} select={select} ask={ask} mark={mark}/>}
          <TransferPanel session={s}/>
        </>}
        {phase==='ended' && <>
          <p>The camera and controls are disconnected.</p>
          {host?<StartOptions session={s}/>:
            <button className="rc-main" onClick={()=>s.album.length?protectAlbum.current?.('#remote'):join(null)}>Back to camera remote</button>}
        </>}
        {s.failure && <p role="alert">{s.failure}</p>}
        <p className="rc-result" role="status">{s.message}</p>
        {s.relay===false && (phase==='starting'||phase==='scan') &&
          <p className="rc-note">The video relay is unavailable. A direct connection can still work. If pairing fails, try the same Wi-Fi.</p>}
        {active && <p className="rc-note">{live?'Keep both pages open. Leaving ends the session.':'After approval, keep both pages open.'} Sessions last up to 30 minutes.</p>}
      </div>
    </div>
    <Album session={s}/>
    <dialog ref={leaveDialog} className="rc-leave" aria-labelledby="leave-title">
      <h2 id="leave-title">{s.album.length?'Clear captures and leave?':'End the camera session?'}</h2>
      <p>{s.album.length?'Any photos and videos you haven’t saved will be lost.':'Leaving disconnects both phones. You’ll need a new invitation to reconnect.'}</p>
      <button className="rc-main" onClick={()=>leaveDialog.current?.close()}>{s.album.length?'Stay and save':'Stay connected'}</button>
      <button className="rc-text" onClick={()=>{
        protectAlbum.current=null
        leaveDialog.current?.close()
        if(destination.current==='#remote' && !host) join(null)
        else location.hash=destination.current
      }}>{s.album.length?'Clear and leave':'End and leave'}</button>
    </dialog>
    {!active && <p className="rc-foot"><LockKeyhole size={16}/> WebRTC encrypts live video, whether sent directly or through a Cloudflare TURN relay. <a href="#guide/remote">How it works</a></p>}
  </section>
}

export default function Remote({ask,hash,protectAlbum}:{ask:Ask;hash:string;protectAlbum:AlbumGuard}) {
  const [link,join]=useState(()=>hash==='#remote'?null:readPairLink(location.href))
  useLayoutEffect(()=>{
    if(hash!=='#remote') history.replaceState(null,'','/#remote')
  },[hash])
  const [bad,invalid]=useState(hash!=='#remote'&&!link)
  if(bad) return <section className="rc"><h1>Camera remote</h1><div role="alert">This pairing link is invalid. Ask the camera owner for a new QR code.</div>
    <button className="rc-text" onClick={()=>invalid(false)}>Start a new session</button></section>
  return <RemoteSession key={link?.room??'camera'} link={link} join={join} ask={ask} protectAlbum={protectAlbum}/>
}
