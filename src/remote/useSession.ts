import {useCallback, useEffect, useRef, useState} from 'react'
import {Camera, type CameraInfo, type Shot} from './media.ts'
import {Peer} from './peer.ts'
import type {Connection} from './quality.ts'
import type {Invite} from './signal.ts'
import type {Command, Packet} from './protocol.ts'
import type {Adjustment} from './adjustments.ts'
import type {CapturePlan} from './commands.ts'
import type {InkMessage} from './ink.ts'
import {sequence,supported,type Progress} from './sequence.ts'
import {PhotoTransfer,type TransferState} from './transfer.ts'

type Phase = 'idle'|'starting'|'scan'|'confirm'|'live'|'ended'
const startNotice = 'Couldn’t start pairing. Use a current browser with camera and WebRTC support.'
const recoverNotice = 'Wait for the connection to recover, then try again.'
const busyNotice = 'The camera is busy. Try again in a moment.'

// An ordered data channel can still accept writes while ICE is disconnected.
// Only local safety controls may operate without the other phone.
export function commandPolicy(action:Command, status:{
  host:boolean, fromPeer:boolean, connected:boolean, busy:boolean, switching:boolean
}) {
  const lightOff=typeof action==='object' && 'torch' in action && !action.torch
  const safety=status.host && !status.fromPeer && (action==='stop' || lightOff)
  if(!status.connected && !safety) return 'wait'
  if(!status.host) return 'send'
  if(!status.busy || action==='stop') return 'apply'
  if(typeof action==='object' && !status.switching && (!('torch' in action) || lightOff)) return 'queue'
  return 'busy'
}

export function useSession(invite:Invite|null) {
  const host=!invite
  const [phase,change]=useState<Phase>('idle')
  const [byLink,setByLink]=useState(false)
  const [approving,setApproving]=useState(false)
  const [relay,setRelay]=useState<boolean>()
  const [connection,setConnection]=useState<Connection>()
  const [qr,setQR]=useState<{url:string;expiresAt:number}|null>(null)
  const [info,setInfo]=useState<CameraInfo>()
  const [zoomIntent,setZoomIntent]=useState<number>()
  const [code,setCode]=useState('')
  const [failure,warn]=useState('')
  const [message,setMessage]=useState('')
  const [album,show]=useState<Shot[]>([])
  const [full,setFull]=useState(false)
  const [playBlocked,block]=useState(false)
  const video=useRef<HTMLVideoElement>(null)
  const camera=useRef<Camera|null>(null)
  const peer=useRef<Peer|null>(null)
  const active=useRef(false)
  const generation=useRef(0)
  const granting=useRef(false)
  const track=useRef<MediaStreamTrack|null>(null)
  const state=useRef<CameraInfo|null>(null)
  const photos=useRef<Shot[]>([])
  const live=useRef(false)
  const busy=useRef(false)
  const adjustments=useRef(new Map<string,Adjustment>())
  const switching=useRef(false)
  const lastPhoto=useRef(-Infinity)
  const [studio,setStudio]=useState(false)
  const [countdown,tick]=useState<Progress>()
  const [running,setRunning]=useState(false)
  const run=useRef<AbortController|null>(null)
  const drawing=useRef<((mark:InkMessage)=>void)|null>(null)
  const subscribe=useCallback((notify:(mark:InkMessage)=>void)=>{
    drawing.current=notify
    return ()=>{if(drawing.current===notify) drawing.current=null}
  },[])
  const sendInk=useCallback((mark:InkMessage)=>
    live.current && !!peer.current?.send({kind:'ink',mark}),[])
  const transfer=useRef<PhotoTransfer|null>(null)
  const [delivery,setDelivery]=useState<TransferState>()
  const [available,setAvailable]=useState(false)
  const [requested,setRequested]=useState<Shot>()
  const [received,setReceived]=useState<Shot>()
  const shareable=useRef(new Set<Shot>())
  const sending=useRef<Shot|undefined>(undefined)

  // A preset and a pinch may occur within one network round trip. Both use
  // the same requested zoom until the camera replies or the request expires.
  useEffect(()=>{
    if(zoomIntent===undefined) return
    if(!info || phase!=='live' || failure || Math.abs(zoomIntent-info.zoom)<.00001) {
      setZoomIntent(undefined)
      return
    }
    const timer=setTimeout(()=>setZoomIntent(undefined),1500)
    return ()=>clearTimeout(timer)
  },[zoomIntent,info?.zoom,phase,failure])

  function latest() {
    return photos.current.find(shot=>shareable.current.has(shot))
  }
  function offer(shot:Shot) {
    if(live.current && host && shareable.current.has(shot)) {
      sending.current=shot
      transfer.current?.offer(shot)
    }
  }
  function attachTransfer(channel:RTCDataChannel) {
    if(!live.current || transfer.current) {channel.close();return}
    const session=generation.current
    transfer.current=new PhotoTransfer(channel,host,{
      update:value=>{
        if(session!==generation.current) return
        setDelivery(value)
        if(value.phase!=='offering' && value.phase!=='sending') sending.current=undefined
        setRequested(value.phase==='requested'?latest():undefined)
      },
      canReceive:()=>!host && session===generation.current && live.current &&
        photos.current.length<12 && photos.current.reduce((n,s)=>n+s.size,0)<=52*1024*1024,
      received:shot=>{
        if(host || !live.current || generation.current!==session) {URL.revokeObjectURL(shot.url);return}
        photos.current=[shot,...photos.current]
        show(photos.current)
        setReceived(shot)
        setMessage('')
      },
    })
  }

  function dispose() {
    generation.current++
    run.current?.abort()
    run.current=null
    transfer.current?.close()
    transfer.current=null
    shareable.current.clear()
    sending.current=undefined
    drawing.current=null
    granting.current=false
    active.current=false
    live.current=false
    busy.current=false
    adjustments.current.clear()
    switching.current=false
    lastPhoto.current=-Infinity
    peer.current?.close()
    peer.current=null
    camera.current?.close()
    camera.current=null
    track.current=null
    state.current=null
    if(video.current) video.current.srcObject=null
  }
  function end(reason='') {
    if(!active.current) return
    const pending=state.current?.recording
    dispose()
    setMessage([reason,pending?'The unfinished recording was discarded.':''].filter(Boolean).join(' '))
    change('ended')
    tick(undefined)
    setRunning(false)
    setStudio(false)
    setDelivery(undefined)
    setReceived(undefined)
    setRequested(undefined)
    setAvailable(false)
    setQR(null)
    setCode('')
    setInfo(undefined)
    setConnection(undefined)
    setApproving(false)
    block(false)
    warn('')
  }
  useEffect(()=>{
    const leave=()=>end('The camera session closed when you left this page.')
    function visibility() {
      // Allow messaging during link exchange. Once approval starts, leaving
      // closes even a pending permission request so it can't grant on return.
      if (document.hidden && (live.current || (host && (granting.current || track.current || video.current?.srcObject)))) leave()
    }
    window.addEventListener('pagehide',leave)
    document.addEventListener('visibilitychange',visibility)
    return ()=>{
      window.removeEventListener('pagehide',leave)
      document.removeEventListener('visibilitychange',visibility)
      dispose()
      for(const shot of photos.current) URL.revokeObjectURL(shot.url)
    }
  },[host])

  function sync(s:CameraInfo) {
    state.current=s
    setInfo(s)
    if(live.current && host) peer.current?.send({kind:'state',info:s})
  }
  function limits() {
    const capped=photos.current.length>=12 || photos.current.reduce((n,s)=>n+s.size,0)>=64*1024*1024
    setFull(capped)
    if(live.current && host) peer.current?.send({kind:capped?'full':'space'})
    return capped
  }
  function remove(shot:Shot) {
    URL.revokeObjectURL(shot.url)
    if(shot===received) setReceived(undefined)
    photos.current=photos.current.filter(item=>item!==shot)
    show(photos.current)
    if(shareable.current.delete(shot)) {
      if(requested===shot) transfer.current?.decline()
      if(sending.current===shot) transfer.current?.cancel()
      peer.current?.send({kind:'available',photo:!!latest()})
    }
    if(host) limits()
  }
  function saved(shot:Shot) {
    photos.current=[shot,...photos.current]
    show(photos.current)
    limits()
    setMessage(shot.type==='photo'?'Photo ready to save.':'Video ready to save.')
    peer.current?.send({kind:'saved',media:shot.type})
    if(live.current && shot.type==='photo' && shot.size<=12*1024*1024) {
      shareable.current.add(shot)
      peer.current?.send({kind:'available',photo:true})
    }
  }

  function cancel() {
    if(!live.current) return
    if(host) run.current?.abort()
    else if(!peer.current?.send({kind:'cancel'})) end('The connection was lost.')
  }

  async function execute(plan:CapturePlan) {
    if(!live.current || document.hidden) return
    if(!peer.current?.connected()) {
      warn(recoverNotice)
      if(host) peer.current?.send({kind:'failed'})
      return
    }
    const needsCheck=plan.delay>0 || plan.count>1
    if(needsCheck && !peer.current.supportsShotCheck()) {
      warn('Reload Focal on both phones and pair again to use the timer or burst.')
      if(host) peer.current.send({kind:'failed'})
      return
    }
    warn('')
    setMessage('')
    if(!host) {
      if(peer.current?.send({kind:'plan',plan})) setRunning(true)
      else end('The camera is no longer connected.')
      return
    }
    const cam=camera.current
    const info=state.current
    if(!cam || !info || busy.current || (plan.count && performance.now()-lastPhoto.current<500)) {
      peer.current?.send({kind:'busy'})
      warn(busyNotice)
      return
    }
    if(!supported(plan,info) || (plan.count && (limits() || photos.current.length+plan.count>12))) {
      peer.current?.send({kind:'failed'})
      warn('Check the camera controls and available space for this shot.')
      return
    }
    const job=new AbortController()
    run.current=job
    busy.current=true
    setRunning(true)
    let ok=false
    let missedCheck=false
    try {
      ok=await sequence(plan,job.signal,{
        flip:()=>cam.flip(),
        zoom:n=>cam.zoom(n),
        capture:async()=>{
          const link=peer.current
          if(!link?.connected() || limits()) return false
          if(needsCheck && !await link.confirmShot(job.signal)) {
            missedCheck=true
            return false
          }
          if(job.signal.aborted || document.hidden || link!==peer.current || !link.connected()) return false
          lastPhoto.current=performance.now()
          return cam.capture(job.signal)
        },
        progress:progress=>{
          tick(progress)
          return !!peer.current?.connected() && peer.current.send({kind:'tick',progress})
        },
      })
    } catch { /* Only a bounded outcome is shared. */ }
    if(run.current!==job) return
    const result=job.signal.aborted?'cancelled':ok?'complete':'failed'
    run.current=null
    tick(undefined)
    setRunning(false)
    busy.current=false
    if(result==='cancelled') setMessage('Timer cancelled.')
    else if(missedCheck) warn('Capture stopped. The controller didn’t respond in time.')
    else if(result==='failed') warn('Couldn’t complete that action. Check the camera and available space.')
    else setMessage(plan.count>1 ? plan.count+' photos ready to save.' : plan.count?'Photo ready to save.':'Camera adjusted.')
    if(!peer.current?.send({kind:result})) end('The connection was lost.')
  }

  async function command(action:Command, origin:'local'|'remote'|'queued'='local') {
    if(!live.current || run.current || document.hidden) return
    const policy=commandPolicy(action,{
      host,fromPeer:origin==='remote',connected:!!peer.current?.connected(),switching:switching.current,
      busy:busy.current || (action==='photo' && performance.now()-lastPhoto.current<500),
    })
    if(policy==='wait') {
      setZoomIntent(undefined)
      setMessage('')
      warn(recoverNotice)
      return
    }
    if(policy==='busy') {
      if(origin==='remote') peer.current?.send({kind:'busy'})
      else {setMessage('');warn(busyNotice)}
      return
    }
    if(typeof action==='object' && 'zoom' in action) setZoomIntent(action.zoom)
    if(action==='flip') setZoomIntent(undefined)
    if(origin!=='queued') {
      warn('')
      setMessage('')
    }
    if(policy==='send') {
      if(!peer.current?.send({kind:'command',action})) end('The camera is no longer connected.')
      return
    }
    const cam=camera.current
    if(!cam) return
    // Stop must work even while a lens constraint is awaiting the hardware.
    if(action==='stop') {
      cam.stopRecording()
      return
    }
    if(policy==='queue' && typeof action==='object') {
      adjustments.current.set(Object.keys(action)[0],action)
      return
    }
    if((action==='photo'||action==='record') && limits()) return
    if(action==='photo') lastPhoto.current=performance.now()
    busy.current=true
    switching.current=action==='flip'
    try {
      const ok=typeof action==='object'?('zoom' in action ? await cam.zoom(action.zoom)
        : 'torch' in action ? await cam.torch(action.torch)
        : 'exposure' in action ? await cam.exposure(action.exposure)
        : await cam.focus(action.focus.x,action.focus.y))
        :action==='photo'?await cam.capture()
        :action==='record'?cam.record()
        :await cam.flip()
      if(!ok && camera.current===cam) peer.current?.send({kind:'failed'})
    } catch {
      if(camera.current===cam) {
        warn('This control is temporarily unavailable.')
        peer.current?.send({kind:'failed'})
      }
    } finally {
      if(camera.current===cam) {
        busy.current=false
        switching.current=false
        const next=adjustments.current.entries().next()
        if(!next.done && live.current) {
          const [key,value]=next.value
          adjustments.current.delete(key)
          void command(value,'queued')
        }
      }
    }
  }
  function receive(p:Packet) {
    if(!live.current) return
    if(p.kind==='studio') setStudio(true)
    if(p.kind==='ink') {drawing.current?.(p.mark);return}
    if(p.kind==='available') setAvailable(p.photo)
    if(p.kind==='plan') { void execute(p.plan);return }
    if(p.kind==='cancel') {cancel();return}
    if(p.kind==='tick') {tick(p.progress);setRunning(true);return}
    if(p.kind==='complete' || p.kind==='cancelled' || p.kind==='busy' || p.kind==='failed') {
      tick(undefined)
      setRunning(false)
      if(p.kind==='cancelled') setMessage('Timer cancelled.')
      if(p.kind==='complete') setMessage(m=>m || 'Camera adjusted.')
    }
    if(p.kind==='command') {void command(p.action,'remote');return}
    if(p.kind==='state') sync(p.info)
    if(p.kind==='busy') warn(busyNotice)
    if(p.kind==='failed') warn('That action didn’t work. Check the camera phone and retry.')
    if(p.kind==='saved') setMessage(p.media==='photo'?'Photo captured on the camera phone.':'Video captured on the camera phone.')
    if(p.kind==='full'||p.kind==='space') setFull(p.kind==='full')
  }

  async function play() {
    const session=generation.current
    try {
      await video.current?.play()
      if(session===generation.current) block(false)
    } catch {
      if(session===generation.current) block(true)
    }
  }
  async function openCamera() {
    if(!video.current || document.hidden) return false
    const cam=new Camera(video.current,{
      state:sync, shot:saved, error:warn, ended:()=>end(document.hidden
        ? 'The camera session closed when you left this page.' : 'The camera was disconnected.'),
      track:async t=>{
        track.current=t
        await peer.current?.replace(t)
      },
    })
    camera.current=cam
    const opened=await cam.start()
    if(camera.current!==cam) return false
    if(!opened) {
      cam.close()
      camera.current=null
      track.current=null
    }
    return opened
  }
  async function start(linkOnly=false) {
    if(active.current || document.hidden) return
    if(!window.isSecureContext || !window.RTCPeerConnection || !crypto.subtle) {
      warn(startNotice)
      return
    }
    const session=generation.current
    active.current=true
    setRelay(undefined)
    setByLink(host && linkOnly)
    change('starting')
    setMessage('')
    warn('')
    setCode('')
    block(false)
    try {
      if(host && !linkOnly) {
        const opened=await openCamera()
        if(session!==generation.current) return
        if(!opened) {dispose();change('idle');return}
        if(document.hidden) {end();return}
      }
      const link=new Peer(invite,{
        relay:(available:boolean)=>{if(session===generation.current) setRelay(available)},
        connection:value=>{if(session===generation.current && live.current) setConnection(value)},
        recovering:()=>setMessage('Connection interrupted. Checking your invitation…'),
        ready:(url,expiresAt)=>{setMessage('');setQR({url,expiresAt});change('scan')},
        verify:digits=>{setQR(null);setCode(digits);change('confirm')},
        live:()=>{
          if(document.hidden) {end();return}
          live.current=true
          change('live')
          setCode('')
          if(host && state.current) {sync(state.current);limits()}
        },
        track:t=>{
          if(!video.current || !live.current) return
          video.current.srcObject=new MediaStream([t])
          void play()
        },
        receive, ended:end, transfer:attachTransfer,
        interrupted:()=>{
          if(session!==generation.current) return
          run.current?.abort()
          setZoomIntent(undefined)
          // The only torch request ever queued is off. Keep that safety action.
          for(const key of adjustments.current.keys()) if(key!=='torch') adjustments.current.delete(key)
        },
      })
      peer.current=link
      await link.start()
    } catch {
      if(session!==generation.current) return
      dispose()
      change('idle')
      setInfo(undefined)
      warn(startNotice)
    }
  }
  async function approve(value:string) {
    const link=peer.current
    if(!host || !link || phase!=='confirm' || !code || value!==code || document.hidden || granting.current) return
    granting.current=true
    setApproving(true)
    warn('')
    try {
      if(byLink && !await openCamera()) return
      if(peer.current!==link) return
      if(document.hidden || !track.current) {end();return}
      await link.approve(value,track.current)
      if(peer.current===link && !live.current) end('The controller disconnected. Please pair again.')
    } catch {
      if(peer.current===link) end('Couldn’t share the camera. Please pair again.')
    } finally {
      if(peer.current===link) {
        granting.current=false
        setApproving(false)
      }
    }
  }
  return {phase,byLink,approving,relay,connection,qr,code,info,zoomIntent,failure,message,album,full,video,host,playBlocked,play,start,command,approve,end,remove,
    studio,countdown,running,execute,cancel,subscribe,sendInk,delivery,available,requested,received,offer,
    canOffer:(shot:Shot)=>shareable.current.has(shot),request:()=>transfer.current?.request(),
    accept:()=>transfer.current?.accept(),decline:()=>transfer.current?.decline(),cancelTransfer:()=>transfer.current?.cancel()}
}
