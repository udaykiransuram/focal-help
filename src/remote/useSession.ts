import {useEffect, useRef, useState} from 'react'
import {Camera, type CameraInfo, type Shot} from './media.ts'
import {Peer} from './peer.ts'
import type {Invite} from './signal.ts'
import type {Command, Packet} from './protocol.ts'

type Phase = 'idle'|'starting'|'scan'|'confirm'|'live'|'ended'
const startNotice = 'Couldn’t start pairing. Use a current browser with camera and WebRTC support.'

export function useSession(invite:Invite|null) {
  const host=!invite
  const [phase,change]=useState<Phase>('idle')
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
  const track=useRef<MediaStreamTrack|null>(null)
  const state=useRef<CameraInfo|null>(null)
  const photos=useRef<Shot[]>([])
  const live=useRef(false)
  const busy=useRef(false)
  const pendingZoom=useRef<number|null>(null)
  const lastPhoto=useRef(-Infinity)

  function dispose() {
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
    warn('')
  }
  useEffect(()=>{
    const leave=()=>end('The camera session closed when you left this page.')
    function visibility() {
      if (document.hidden && (live.current || (host && (track.current || video.current?.srcObject)))) leave()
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
    try {await video.current?.play();block(false)} catch {block(true)}
  }
  async function start() {
    if(active.current) return
    if(!window.isSecureContext || !window.RTCPeerConnection || !crypto.subtle) {
      warn(startNotice)
      return
    }
    active.current=true
    change('starting')
    setMessage('')
    warn('')
    setCode('')
    block(false)
    try {
      if(host) {
        const cam=new Camera(video.current!,{
          state:sync, shot:saved, error:warn, ended:()=>end(document.hidden
            ? 'The camera session closed when you left this page.' : 'The camera was disconnected.'),
          track:async t=>{
            track.current=t
            await peer.current?.replace(t)
          },
        })
        camera.current=cam
        const opened=await cam.start()
        if(!active.current || camera.current!==cam) return
        if(!opened) {dispose();change('idle');return}
        if(document.hidden) {end();return}
      }
      const link=new Peer(invite,{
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
      if(!active.current) return
      dispose()
      change('idle')
      warn(startNotice)
    }
  }
  function approve(value:string) {
    if(host && track.current && !document.hidden) void peer.current?.approve(value,track.current)
  }
  return {phase,qr,code,info,failure,message,album,full,video,host,playBlocked,play,start,command,approve,end,remove}
}
