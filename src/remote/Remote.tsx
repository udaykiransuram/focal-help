import {useEffect, useLayoutEffect, useRef, useState, type RefObject} from 'react'
import {
  ArrowLeft, ArrowRight, Camera as CameraIcon, Check, CircleStop, Download,
  FlipHorizontal2, Grid3X3, Link2, LockKeyhole, MicOff, QrCode, Smartphone, Sparkles, Trash2, Video, Wifi, X,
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
  return <form className="rc-approve" onSubmit={e=>{e.preventDefault();if(valid)s.approve(value)}}>
    <h2>Allow this device?</h2>
    <p>Enter the six digits shown on the controller. Only approve a device you trust.</p>
    <input aria-label="Controller code" inputMode="numeric" autoComplete="off" placeholder="000000"
      value={value} onChange={e=>setValue(e.target.value.replace(/\D/g,'').slice(0,6))}/>
    {value.length===6 && !valid && <p role="alert">That code doesn’t match.</p>}
    <p className="rc-note">The controller can see live video, take photos, record silent clips, flip cameras and zoom. Anyone watching can make a screen recording.</p>
    <button className="rc-main" disabled={!valid}><Check/>Allow control</button>
    <button className="rc-text" type="button" onClick={()=>s.end('Request declined.')}>Decline</button>
  </form>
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
  const videoOn=(host && active) || live
  const title=phase==='ended'?'Session ended':host?'Camera remote':'Remote control'
  const status=s.info?.recording?'Recording':live?'Live':host&&active?'Private preview':host?'Camera off':'Waiting for camera'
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
          <span className="rc-badge"><i className={s.info?.recording?'recording':live?'online':''}/>{status}</span>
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
          <p>{host?'Set this phone in place. Use a second device to frame your shot and press the shutter.':
            'Connect to request a live preview. The camera owner will confirm your code before you can see or control anything.'}</p>
          <div className="rc-how">
            <p><Wifi/>Keep both devices on the same private Wi-Fi.</p>
            <p>{host?<QrCode/>:<LockKeyhole/>}{host?'Scan the QR code with the second phone.':'You won’t need to share this phone’s camera.'}</p>
            <p><MicOff/>No audio. Files stay on the camera phone.</p>
          </div>
          <button className="rc-main" onClick={s.start}>{host?<CameraIcon/>:<Link2/>}{host?'Start camera':'Connect to camera'}</button>
          {host && <JoinPaste join={join}/>}
        </>}
        {phase==='starting' && <div role="status">
          <h2>{host?'Preparing your camera…':'Connecting…'}</h2>
          <p>{host?'Allow camera access if prompted. Nothing is shared yet.':'Keep the camera phone open on the pairing screen.'}</p>
        </div>}
        {phase==='scan' && s.qr && <>
          <h2>Pair your controller</h2>
          <PairCode {...s.qr} onExpire={()=>s.end('Pairing link expired. Start again for a new code.')}/>
        </>}
        {phase==='confirm' && (host?<Approve session={s}/>:<>
          <h2>Confirm on the camera phone</h2>
          <p>Enter this code on the phone with the camera and tap <strong>Allow control</strong>.</p>
          <strong className="rc-code" data-testid="pair-code">{s.code}</strong>
          <p role="status">Waiting for approval…</p>
        </>)}
        {live && s.info && <>
          <h2>{host?'Camera connected':'Camera controls'}</h2>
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
          {host?<button className="rc-main" onClick={s.start}><CameraIcon/>Start camera</button>:
            <button className="rc-main" onClick={()=>join(null)}>Back to camera remote</button>}
        </>}
        {s.failure && <p role="alert">{s.failure}</p>}
        <p className="rc-result" role="status">{s.message}</p>
        {active && <p className="rc-note">Keep both screens open. Leaving the live session ends it. Sessions last up to 30 minutes.</p>}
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
    {!active && <p className="rc-foot"><LockKeyhole size={16}/> Pairing uses encrypted WebRTC. Cloudflare helps devices find a connection. <a href="#guide/remote">How it works</a></p>}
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
