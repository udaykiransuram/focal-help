import {useEffect, useLayoutEffect, useRef, useState, type RefObject} from 'react'
import {
  Activity, ArrowLeft, ArrowRight, Camera as CameraIcon, Check, ChevronDown, CircleStop, Download,
  Copy, FlipHorizontal2, Globe2, Grid3X3, Link2, LockKeyhole, MicOff, QrCode, Send, Smartphone, Sparkles, Trash2, Video, X,
  Signal, SignalLow, SignalMedium, SignalZero,
} from 'lucide-react'
import {readPairLink} from './pairlink.ts'
import type {Invite} from './signal.ts'
import {useSession} from './useSession.ts'
import PairCode from './PairCode.tsx'
import './remote.css'

type Session=ReturnType<typeof useSession>
type AlbumGuard=RefObject<((next:string)=>void)|null>
type Ask=(question:string)=>void

function CompositionGrid({video}:{video:RefObject<HTMLVideoElement|null>}) {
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
  return <div aria-hidden="true" className="rc-grid" style={size}/>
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

function Controls({session:s}:{session:Session}) {
  const i=s.info!
  const [zoom,setZoom]=useState(i.zoom)
  useEffect(()=>setZoom(i.zoom),[i.zoom,i.lens])
  return <div className="rc-controls">
    {i.maxZoom>i.minZoom && <label className="rc-zoom">Zoom
      <input type="range" value={zoom} min={i.minZoom} max={i.maxZoom} step={i.zoomStep}
        onChange={e=>{setZoom(e.target.valueAsNumber);void s.command({zoom:e.target.valueAsNumber})}}/>
      <span>{+zoom.toFixed(2)}×</span>
    </label>}
    <div className="rc-buttons">
      <button disabled={!i.canFlip||i.recording} onClick={()=>s.command('flip')} aria-label="Flip camera">
        <FlipHorizontal2/>{i.canFlip?'Flip':'One lens'}
      </button>
      <button className="rc-take" aria-label="Take photo" disabled={s.full||i.recording} onClick={()=>s.command('photo')}>
        <span><CameraIcon/></span>Photo
      </button>
      <button aria-label={i.recording?'Stop recording':'Start recording'}
        disabled={!i.canRecord||(!i.recording&&s.full)} onClick={()=>s.command(i.recording?'stop':'record')}>
        {i.recording?<CircleStop color="var(--accent)"/>:<Video/>}{i.recording?'Stop':i.canRecord?'Video':'No video'}
      </button>
    </div>
    <p className="rc-note">{i.recording?'Stop recording before ending the session to keep the clip.':
      i.canRecord?'Silent video · up to 60 seconds or 32 MB.':'Video capture is unavailable in this browser.'}</p>
    {s.full && <p role="alert">Save and remove a capture on the camera phone to make room.</p>}
  </div>
}

function Album({session:s}:{session:Session}) {
  if(!s.album.length) return null
  return <section className="rc-album" aria-label="Captures">
    <h2>On this camera <span>({s.album.length})</span></h2>
    <p>Save the files you want before leaving or reloading this page.</p>
    <div className="rc-files">{s.album.map(shot=><div key={shot.url}>
      {shot.type==='photo'?<img src={shot.url} alt="Captured photo"/>:
        <video controls playsInline muted src={shot.url} aria-label="Recorded clip"/>}
      <div>
        <a href={shot.url} download={shot.name}><Download size={17}/>Save {shot.type}</a>
        <button aria-label={'Remove '+shot.type} onClick={()=>s.remove(shot)}><Trash2 size={17}/></button>
      </div>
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
      The controller can see live video, take photos, record silent clips, flip cameras and zoom. Anyone watching can make a screen recording.</p>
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
  const [subject,choose]=useState('group portrait')
  const active=phase!=='idle' && phase!=='ended'
  const live=phase==='live'
  const videoOn=(host && active && (!s.byLink || !!s.info)) || live
  const title=phase==='ended'?'Session ended':host?'Camera remote':'Remote control'
  const interrupted=live && s.connection?.quality==='Interrupted'
  const status=s.info?.recording?'Recording':interrupted?'Interrupted':live?'Live':videoOn?'Private preview':host?'Camera off':'Waiting for camera'
  const leaveDialog=useRef<HTMLDialogElement>(null)
  const destination=useRef('')
  useLayoutEffect(()=>{
    if(!s.album.length) return
    const leave=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true}
    // In-app links and Back can change the fragment without beforeunload.
    protectAlbum.current=next=>{
      destination.current=next
      leaveDialog.current?.showModal()
    }
    window.addEventListener('beforeunload',leave)
    return ()=>{
      protectAlbum.current=null
      window.removeEventListener('beforeunload',leave)
    }
  },[s.album.length,protectAlbum])
  return <section className={'rc '+(live?'rc-live':'')} aria-labelledby="remote-title">
    <div className="rc-head">
      <a href="#"><ArrowLeft/>Help Center</a>
      {active && <button className="rc-end" onClick={()=>s.end()}><X/>End session</button>}
    </div>
    <h1 id="remote-title">{title}</h1>
    <div className="rc-body">
      <div className={'rc-screen '+(videoOn?'is-on':'')} hidden={phase==='ended'}>
        <video aria-label={host?'Local camera preview':'Live camera preview'} ref={s.video} playsInline autoPlay muted/>
        {!videoOn && <div className="rc-still" aria-hidden="true"/>}
        <div className="rc-overlay">
          <span className="rc-badge"><i className={s.info?.recording?'recording':live&&!interrupted?'online':''}/>{status}</span>
          {live ? <button aria-label="Composition grid" aria-pressed={grid} onClick={()=>setGrid(v=>!v)}><Grid3X3/></button> : <MicOff/>}
        </div>
        {grid && live && <CompositionGrid video={s.video}/>}
        {!videoOn && <div className="rc-marks"><div/><div/><div/><div/></div>}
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
            <p><MicOff/>No audio. Files stay on the camera phone.</p>
          </div>
          <StartOptions session={s}/>
          {host && <JoinPaste join={join}/>}
        </>}
        {phase==='starting' && <div role="status">
          <h2>{s.byLink?'Creating your link…':host?'Preparing your camera…':'Connecting…'}</h2>
          <p>{s.byLink?'Your camera stays off until you approve the controller.':host?'Allow camera access if prompted. Nothing is shared yet.':'Ask the camera owner to return to Focal.'}</p>
        </div>}
        {phase==='scan' && s.qr && <>
          <h2>{s.byLink?'Invite a controller':'Pair your controller'}</h2>
          <PairCode {...s.qr} byLink={s.byLink} onExpire={()=>s.end('Pairing link expired. Start again for a new code.')}/>
        </>}
        {phase==='confirm' && (host?<Approve session={s}/>:<ControllerCode code={s.code}/>)}
        {live && s.info && <>
          <h2>{host?'Camera connected':'Camera controls'}</h2>
          <ConnectionDetails connection={s.connection}/>
          {s.connection?.usageWarning && <p role="alert">Near the 400 MB relay limit. Stop recording now to keep your clip.</p>}
          <p className="rc-note">{host?'Your controller can see and operate this camera.':'Save photos and clips on the camera phone.'}</p>
          <Controls session={s}/>
          <details className="rc-advice">
            <summary><Sparkles size={18}/>AI framing tips</summary>
            <p className="rc-note">Ask about a scene. Only text goes to AI Connect. No camera images are shared with AI.</p>
            <select aria-label="Scene" value={subject} onChange={e=>choose(e.target.value)}>
              <option>group portrait</option><option>self-portrait</option><option>product photo</option><option>landscape</option>
            </select>
            <button className="rc-text" onClick={()=>ask('Using the Camera remote guide, give me three framing and lighting tips for a '+subject+'. I am using the Focal two-phone remote. You cannot see the image.')}>Ask for tips <ArrowRight size={16}/></button>
          </details>
        </>}
        {phase==='ended' && <>
          <p>The camera and controls are disconnected.</p>
          {host?<StartOptions session={s}/>:
            <button className="rc-main" onClick={()=>join(null)}>Back to camera remote</button>}
        </>}
        {s.failure && <p role="alert">{s.failure}</p>}
        <p className="rc-result" role="status">{s.message}</p>
        {s.relay===false && (phase==='starting'||phase==='scan') &&
          <p className="rc-note">The video relay is unavailable. A direct connection can still work. If pairing fails, try the same Wi-Fi.</p>}
        {active && <p className="rc-note">Once approved, keep both screens open. Leaving ends the live session. Sessions last up to 30 minutes.</p>}
      </div>
    </div>
    <Album session={s}/>
    <dialog ref={leaveDialog} className="rc-leave" aria-labelledby="leave-title">
      <h2 id="leave-title">Clear captures and leave?</h2>
      <p>Any photos and videos you haven’t saved will be lost.</p>
      <button className="rc-main" onClick={()=>leaveDialog.current?.close()}>Stay and save</button>
      <button className="rc-text" onClick={()=>{
        protectAlbum.current=null
        leaveDialog.current?.close()
        location.hash=destination.current
      }}>Clear and leave</button>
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
