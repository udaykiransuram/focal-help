import {useEffect, useRef, useState} from 'react'
import {Camera, type CameraInfo, type Shot} from './media.ts'
import {Peer} from './peer.ts'
import type {Connection} from './quality.ts'
import type {Invite} from './signal.ts'
import type {Command, Packet} from './protocol.ts'

type Phase = 'idle'|'starting'|'scan'|'confirm'|'live'|'ended'
const startNotice = 'Couldn’t start pairing. Use a current browser with camera and WebRTC support.'

export function useSession(invite:Invite|null) {
  const host=!invite
  const [phase,change]=useState<Phase>('idle')
  const [byLink,setByLink]=useState(false)
  const [approving,setApproving]=useState(false)
  const [relay,setRelay]=useState<boolean>()
  const [connection,setConnection]=useState<Connection>()
  const [qr,setQR]=useState<{url:string;expiresAt:number}|null>(null)
  const [info,setInfo]=useState<CameraInfo>()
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
  const pendingZoom=useRef<number|null>(null)
  const lastPhoto=useRef(-Infinity)

  function dispose() {
    generation.current++
    granting.current=false
    active.current=false
    live.current=false
    busy.current=false
    pendingZoom.current=null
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
    if(live.current) peer.current?.send({kind:capped?'full':'space'})
    return capped
  }
  function remove(shot:Shot) {
    URL.revokeObjectURL(shot.url)
    photos.current=photos.current.filter(item=>item!==shot)
    show(photos.current)
    limits()
  }
  function saved(shot:Shot) {
    photos.current=[shot,...photos.current]
    show(photos.current)
    limits()
    setMessage(shot.type==='photo'?'Photo ready to save.':'Video ready to save.')
    peer.current?.send({kind:'saved',media:shot.type})
  }

  async function command(action:Command) {
    if(!live.current) return
    warn('')
    setMessage('')
    if(!host) {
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
    if(busy.current) {
      // Dragging a slider can outpace applyConstraints. Keep the last position
      // only. Never queue a shutter or record action to fire unexpectedly.
      if(typeof action==='object') pendingZoom.current=action.zoom
      else peer.current?.send({kind:'busy'})
      return
    }
    if((action==='photo'||action==='record') && limits()) return
    if(action==='photo') {
      if(performance.now()-lastPhoto.current<500) return
      lastPhoto.current=performance.now()
    }
    busy.current=true
    try {
      const ok=typeof action==='object'?await cam.zoom(action.zoom)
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
        const zoom=pendingZoom.current
        pendingZoom.current=null
        if(zoom!==null && live.current) void command({zoom})
      }
    }
  }
  function receive(p:Packet) {
    if(!live.current) return
    if(p.kind==='command') {void command(p.action);return}
    if(p.kind==='state') sync(p.info)
    if(p.kind==='busy') warn('The camera is busy. Try again in a moment.')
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
        ready:(url,expiresAt)=>{setQR({url,expiresAt});change('scan')},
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
        receive, ended:end,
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
  return {phase,byLink,approving,relay,connection,qr,code,info,failure,message,album,full,video,host,playBlocked,play,start,command,approve,end,remove}
}
