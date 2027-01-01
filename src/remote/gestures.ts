import {fitVideo} from './ink.ts'
import {snap,type LensControls} from './adjustments.ts'

type Point = {x:number,y:number}
type Box = {width:number,height:number}
const distance = (a:Point,b:Point) => Math.hypot(a.x-b.x,a.y-b.y)

// Focus coordinates belong to the visible video, excluding any letterboxing.
export function focusPoint(p:Point, box:Box, video:Pick<HTMLVideoElement,'videoWidth'|'videoHeight'>) {
  const {width,height}=fitVideo(box.width,box.height,video.videoWidth,video.videoHeight)
  if(!width || !height) return
  const x=(p.x-(box.width-width)/2)/width
  const y=(p.y-(box.height-height)/2)/height
  if(x>=0 && x<=1 && y>=0 && y<=1) return {x,y}
}

export class ViewfinderInput {
  private contacts=new Map<number,Point>()
  private tap?:{start:Point,time:number}
  private pinch?:{span:number,initial:LensControls,sent:number,time:number}

  tracking(id:number) {return this.contacts.has(id)}

  down(id:number, point:Point, time:number, lens:LensControls) {
    this.contacts.set(id,point)
    this.tap=this.contacts.size===1 ? {start:point,time} : undefined
    this.pinch=undefined
    if(this.contacts.size!==2 || lens.maxZoom<=lens.minZoom) return
    const [a,b]=this.contacts.values()
    const span=distance(a,b)
    // The original camera state is the baseline even as remote replies arrive.
    if(span>=8) this.pinch={span,initial:lens,sent:lens.zoom,time:-Infinity}
  }

  move(id:number, point:Point, time:number, final=false) {
    if(!this.contacts.has(id)) return
    this.contacts.set(id,point)
    if(this.tap && distance(this.tap.start,point)>9) this.tap=undefined
    const pinch=this.pinch
    if(!pinch || (!final && time-pinch.time<1000/15)) return
    const [a,b]=this.contacts.values()
    const {zoom,minZoom,maxZoom,zoomStep}=pinch.initial
    const value=snap(zoom*distance(a,b)/pinch.span,minZoom,maxZoom,zoomStep)
    if(!Number.isFinite(value) || value===pinch.sent) return
    pinch.sent=value
    pinch.time=time
    return value
  }

  up(id:number, point:Point, time:number) {
    if(!this.contacts.has(id)) return
    const zoom=this.move(id,point,time,true)
    const focus=!!this.tap && time-this.tap.time<500
    this.contacts.delete(id)
    // The remaining finger of a pinch can never become a tap.
    this.tap=undefined
    this.pinch=undefined
    return {focus,zoom}
  }

  cancel(id?:number) {
    if(id!==undefined && !this.contacts.has(id)) return
    this.contacts.clear()
    this.tap=undefined
    this.pinch=undefined
  }
}
