import {useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject} from 'react'
import {ArrowUpRight, Check, Circle, Pencil, Trash2, Undo2} from 'lucide-react'
import {drawStroke, extendStroke, fitVideo, updateMarks, type InkMessage, type InkTool, type Mark, type Stroke} from './ink.ts'
import './ink.css'

type Props = {
  video:RefObject<HTMLVideoElement|null>
  active:boolean
  done:()=>void
  send:(mark:InkMessage)=>boolean
  subscribe:(callback:(mark:InkMessage)=>void)=>()=>void
  lens:string
}
type Gesture = {pointer:number, stroke:Stroke, frame:number}

// A flipped camera represents a different scene. Drop marks and any pointer in flight.
export default function Ink(props:Props) {
  return <Layer key={props.lens} {...props}/>
}

function Layer({video,active,done,send,subscribe}:Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const gesture = useRef<Gesture|null>(null)
  const lastPreview = useRef(-Infinity)
  const [tool,select] = useState<InkTool>('pen')
  const [size,resize] = useState({width:0,height:0})
  const [marks,setMarks] = useState<Mark[]>([])
  const [draft,preview] = useState<Stroke|null>(null)
  const [failure,setFailure] = useState(false)
  const previous = marks.filter(item => item.final).at(-1)

  useLayoutEffect(() => {
    const el = video.current
    if (!el) return
    const fit = () => resize(fitVideo(el.clientWidth,el.clientHeight,el.videoWidth,el.videoHeight))
    const observer = new ResizeObserver(fit)
    observer.observe(el)
    el.addEventListener('resize',fit)
    el.addEventListener('loadedmetadata',fit)
    fit()
    return () => {
      observer.disconnect()
      el.removeEventListener('resize',fit)
      el.removeEventListener('loadedmetadata',fit)
    }
  }, [video])

  useLayoutEffect(() => {
    const el = canvas.current
    const ctx = el?.getContext('2d')
    if (!el || !ctx || !size.width || !size.height) return
    const scale = Math.min(window.devicePixelRatio || 1,2)
    const w = Math.round(size.width * scale)
    const h = Math.round(size.height * scale)
    if (el.width !== w || el.height !== h) { el.width = w; el.height = h }
    ctx.setTransform(w/size.width,0,0,h/size.height,0,0)
    ctx.clearRect(0,0,size.width,size.height)
    for (const mark of marks) drawStroke(ctx,mark,size.width,size.height)
    if (draft) drawStroke(ctx,draft,size.width,size.height)
  }, [size,marks,draft])

  useEffect(() => {
    if (!marks.length) return
    const next = Math.min(...marks.map(mark => mark.expires))
    const id = window.setTimeout(() => {
      const now = Date.now()
      setMarks(history => history.filter(mark => mark.expires > now))
    }, Math.max(0,next - Date.now()))
    return () => clearTimeout(id)
  }, [marks])

  function cancel() {
    if (gesture.current) cancelAnimationFrame(gesture.current.frame)
    gesture.current = null
    preview(null)
  }

  function apply(message:InkMessage) {
    if (message.action === 'clear') cancel()
    const now = Date.now()
    setMarks(history => updateMarks(history,message,now))
  }

  useEffect(() => {
    // The peer normally emits at most ten previews per second, plus commits.
    // Limit extra work even if a paused connection releases a burst.
    let start = performance.now()
    let count = 0
    return subscribe(message => {
      const now = performance.now()
      if (now - start >= 1000) { start = now; count = 0 }
      if (++count <= 60) apply(message)
    })
  }, [subscribe])

  useEffect(() => {
    if (!failure) return
    const timer = window.setTimeout(() => setFailure(false),2500)
    return () => clearTimeout(timer)
  }, [failure])
  useLayoutEffect(() => {
    if (!active) cancel()
    return () => {
      if (gesture.current) cancelAnimationFrame(gesture.current.frame)
      gesture.current = null
    }
  }, [active])

  function publish(message:InkMessage) {
    const ok = send(message)
    setFailure(!ok)
    if (ok) apply(message)
  }

  function start(event:PointerEvent<HTMLCanvasElement>) {
    if (!active || !event.isPrimary || event.button !== 0 || gesture.current) return
    const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), n => n.toString(16).padStart(2,'0')).join('')
    event.currentTarget.setPointerCapture(event.pointerId)
    gesture.current = {pointer:event.pointerId, stroke:{action:'draw',id,tool,points:[],final:false},frame:0}
    move(event)
  }

  function move(event:PointerEvent<HTMLCanvasElement>, finish = false) {
    const g = gesture.current
    if (!g || g.pointer !== event.pointerId) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (!rect.width || !rect.height) return cancel()
    extendStroke(g.stroke,(event.clientX-rect.left)/rect.width,(event.clientY-rect.top)/rect.height)
    if (finish) {
      cancel()
      publish({...g.stroke,final:true})
    } else if (!g.frame) {
      g.frame = requestAnimationFrame(now => {
        g.frame = 0
        if (gesture.current !== g) return
        const snapshot = {...g.stroke,points:[...g.stroke.points]}
        preview(snapshot)
        if (now - lastPreview.current >= 100) {
          lastPreview.current = now
          send(snapshot)
        }
      })
    }
  }

  function lost(event:PointerEvent<HTMLCanvasElement>) {
    if (gesture.current?.pointer === event.pointerId) cancel()
  }

  return <>
    <canvas ref={canvas} className="rc-ink" style={size} role="img" aria-label="Shared drawings"
      data-active={active} data-marks={marks.length} onPointerDown={start} onPointerMove={move}
      onPointerUp={event => move(event,true)} onPointerCancel={lost} onLostPointerCapture={lost}/>
    {active && <div className="rc-ink-tools" role="group" aria-label="Drawing tools">
      {([['pen','Pen',Pencil],['arrow','Arrow',ArrowUpRight],['circle','Circle',Circle]] as const).map(([name,label,Icon]) =>
        <button type="button" key={name} aria-label={label} title={label} aria-pressed={tool === name}
          onClick={() => select(name)}><Icon/></button>)}
      <button type="button" aria-label="Undo" title="Undo" disabled={!previous}
        onClick={() => previous && publish({action:'undo',id:previous.id})}><Undo2/></button>
      <button type="button" aria-label="Clear drawings" title="Clear drawings" disabled={!marks.length}
        onClick={() => publish({action:'clear'})}><Trash2/></button>
      <button type="button" aria-label="Done drawing" title="Done drawing"
        onClick={() => {cancel();done()}}><Check/></button>
      {failure && <span role="status">Couldn’t share. Try again.</span>}
    </div>}
  </>
}
