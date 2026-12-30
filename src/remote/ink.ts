export type InkTool = 'pen' | 'arrow' | 'circle'
export type Stroke = {action:'draw', id:string, tool:InkTool, points:number[], final:boolean}
export type InkMessage = Stroke | {action:'undo', id:string} | {action:'clear'}
export type Mark = Stroke & {expires:number}

const unit = 10_000
const maxPoints = 128
const historyLimit = 24

// A preview is a complete snapshot. Missing one never leaves a gap in the line.
// Do not accept coordinates, colors or instructions expressed as SVG or CSS.
export function readInk(value:unknown):InkMessage|null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const {action,id,tool,points,final} = value as Record<string, unknown>
  if (action === 'clear') return {action}
  if (typeof id !== 'string' || !/^[a-f0-9]{16}$/.test(id)) return null
  if (action === 'undo') return {action,id}
  if (action !== 'draw' || typeof final !== 'boolean') return null
  if (tool !== 'pen' && tool !== 'arrow' && tool !== 'circle') return null
  if (!Array.isArray(points) || points.length % 2 || points.length < 2 || points.length > maxPoints * 2) return null
  if (tool !== 'pen' && points.length !== 4) return null
  for (const n of points) if (!Number.isInteger(n) || n < 0 || n > unit) return null
  return {action,id,tool,final,points:[...points]}
}

export function updateMarks(history:Mark[], message:InkMessage, now:number):Mark[] {
  if (message.action === 'clear') return []
  const active = history.filter(item => item.expires > now)
  const index = active.findIndex(item => item.id === message.id)
  if (message.action === 'undo') return active.filter(item => item.id !== message.id)
  // Ignore late previews or repeated commits. Only the most recent snapshot of
  // each in-progress gesture is retained, and it expires if the sender leaves.
  if (active[index]?.final) return active
  const item = {...message, expires:now + (message.final ? 30_000 : 2_000)}
  if (index >= 0) active.splice(index,1)
  return [...active,item].slice(-historyLimit)
}

export function fitVideo(width:number, height:number, sourceWidth:number, sourceHeight:number) {
  if (![width,height,sourceWidth,sourceHeight].every(n => Number.isFinite(n) && n > 0)) return {width:0,height:0}
  const scale = Math.min(width / sourceWidth, height / sourceHeight)
  return {width:sourceWidth * scale, height:sourceHeight * scale}
}

// Start gestures on the fitted canvas. Captured pointers may move off its edge.
export function extendStroke(stroke:Stroke, horizontal:number, vertical:number) {
  const coordinate = (n:number) => Math.round(Math.max(0,Math.min(1,n)) * unit)
  const x = coordinate(horizontal)
  const y = coordinate(vertical)
  const p = stroke.points
  if (stroke.tool !== 'pen') {
    if (!p.length) p.push(x,y)
    p[2] = x
    p[3] = y
  } else {
    if (p.length && x === p[p.length-2] && y === p[p.length-1]) return
    // Decimate a long freehand line before appending, preserving its first point.
    if (p.length === maxPoints * 2) {
      for (let i=0; i<maxPoints; i+=2) {
        p[i] = p[i * 2]
        p[i+1] = p[i * 2 + 1]
      }
      p.length = maxPoints
    }
    p.push(x,y)
  }
}

export function drawStroke(ctx:CanvasRenderingContext2D, stroke:Stroke, width:number, height:number) {
  const p = stroke.points
  const x = (i:number) => width * p[i] / unit
  const y = (i:number) => height * p[i] / unit
  const length = Math.hypot(x(2)-x(0), y(3)-y(1))
  ctx.beginPath()
  if (stroke.tool === 'circle') {
    ctx.arc(x(0), y(1), Math.max(length, Math.min(width,height)*.05), 0, Math.PI * 2)
  } else {
    ctx.moveTo(x(0), y(1))
    if (p.length === 2) ctx.lineTo(x(0), y(1))
    for (let i=2; i<p.length; i+=2) ctx.lineTo(x(i), y(i+1))
    if (stroke.tool === 'arrow' && length > 0) {
      const angle = Math.atan2(y(3)-y(1), x(2)-x(0))
      const tip = Math.min(length * .5, 18)
      for (const offset of [-.55, .55]) {
        ctx.moveTo(x(2),y(3))
        ctx.lineTo(x(2) - tip*Math.cos(angle+offset), y(3) - tip*Math.sin(angle+offset))
      }
    }
  }
  ctx.lineJoin = ctx.lineCap = 'round'
  ctx.strokeStyle = '#251400ad'
  ctx.lineWidth = 6
  ctx.stroke()
  ctx.strokeStyle = '#ffd245'
  ctx.lineWidth = 3
  ctx.stroke()
}
