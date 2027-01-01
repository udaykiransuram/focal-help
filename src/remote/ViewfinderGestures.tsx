import {useEffect,useLayoutEffect,useRef,useState,type PointerEvent} from 'react'
import {focusPoint,ViewfinderInput} from './gestures.ts'
import type {useSession} from './useSession.ts'

type Props = {session:ReturnType<typeof useSession>,disabled:boolean,expanded:boolean}
type Pointer = PointerEvent<HTMLDivElement>
const center={x:.5,y:.5}
function relative(event:Pointer, box:DOMRect) {
  return {x:event.clientX-box.left,y:event.clientY-box.top}
}

export default function ViewfinderGestures({session:s,disabled,expanded}:Props) {
  const lens=s.info
  if(disabled || s.running || s.phase!=='live' || s.playBlocked || !lens ||
     (!lens.canFocus && lens.maxZoom<=lens.minZoom)) return null
  return <Surface key={lens.lens} session={s} expanded={expanded}/>
}

function Surface({session:s,expanded}:Omit<Props,'disabled'>) {
  const lens=s.info!
  const zoomable=lens.maxZoom>lens.minZoom
  const [input]=useState(()=>new ViewfinderInput())
  const [ring,show]=useState<{x:number,y:number}>()
  const video=s.video
  useLayoutEffect(()=>{
    const el=video.current
    if(!el) return
    const reset=()=>{input.cancel();show(undefined)}
    reset()
    // The first observer delivery is often just the initial measurement.
    // Don't drop a tap that started immediately after opening the preview.
    let width=el.clientWidth, height=el.clientHeight
    const observer=new ResizeObserver(()=>{
      if(width===el.clientWidth && height===el.clientHeight) return
      width=el.clientWidth
      height=el.clientHeight
      reset()
    })
    observer.observe(el)
    el.addEventListener('resize',reset)
    return ()=>{observer.disconnect();el.removeEventListener('resize',reset)}
  },[video,input,expanded,zoomable,lens.canFocus])
  useEffect(()=>{
    if(!ring) return
    const timer=window.setTimeout(()=>show(undefined),1000)
    return ()=>clearTimeout(timer)
  },[ring])

  function focus(focus:{x:number,y:number}, at:{x:number,y:number}) {
    if(!lens.canFocus || !video.current?.videoWidth || document.hidden) return
    show({...at})
    void s.command({focus})
  }
  function start(event:Pointer) {
    if(event.button!==0 || !video.current?.videoWidth || document.hidden) return
    const el=event.currentTarget
    const point=relative(event,el.getBoundingClientRect())
    input.down(event.pointerId,point,event.timeStamp,{...lens,zoom:s.zoomIntent??lens.zoom})
    try {el.setPointerCapture(event.pointerId)} catch { /* Pointer may have already ended. */ }
  }
  function move(event:Pointer) {
    if(!input.tracking(event.pointerId)) return
    const zoom=input.move(event.pointerId,relative(event,event.currentTarget.getBoundingClientRect()),event.timeStamp)
    if(zoom!==undefined && !document.hidden) void s.command({zoom})
  }
  function end(event:Pointer) {
    const box=event.currentTarget.getBoundingClientRect()
    const point=relative(event,box)
    const action=input.up(event.pointerId,point,event.timeStamp)
    if(!action || !video.current || document.hidden) return
    if(action.zoom!==undefined) void s.command({zoom:action.zoom})
    if(!action.focus || !lens.canFocus) return
    const target=focusPoint(point,box,video.current)
    if(target) focus(target,{x:point.x/box.width,y:point.y/box.height})
  }
  return <div className="rc-gestures" data-focus={!!lens.canFocus} data-zoom={zoomable}
    style={{touchAction:zoomable ? expanded?'none':'pan-x pan-y' : 'manipulation'}}
    role={lens.canFocus?'button':undefined} tabIndex={lens.canFocus?0:undefined}
    aria-label={lens.canFocus?'Focus at center':undefined}
    onKeyDown={e=>{
      if(lens.canFocus && (e.key==='Enter' || e.key===' ')) {
        e.preventDefault()
        if(!e.repeat) focus(center,center)
      }
    }}
    onClick={e=>{if(e.detail===0) focus(center,center)}}
    onPointerDown={start} onPointerMove={move} onPointerUp={end}
    onPointerCancel={e=>input.cancel(e.pointerId)} onLostPointerCapture={e=>input.cancel(e.pointerId)}>
    {ring && <span aria-hidden="true" className="rc-focus-ring" style={{left:ring.x*100+'%',top:ring.y*100+'%'}}/>}
  </div>
}
