// Some browsers expose Media Capture Image controls ahead of lib.dom.
type Range = {min: number; max: number; step?: number}
type Point = {x: number; y: number}
export type LensCapabilities = MediaTrackCapabilities & {
  zoom?: Range
  exposureCompensation?: Range
  torch?: boolean | boolean[]
  focusMode?: string[]
}
export type LensSettings = MediaTrackSettings & {
  exposureCompensation?: number
  pointsOfInterest?: Point[]
  focusMode?: string
}
export type LensControls = {
  zoom: number
  minZoom: number
  maxZoom: number
  zoomStep: number
  torch?: boolean
  canFocus?: boolean
  exposure?: number
  minExposure?: number
  maxExposure?: number
  exposureStep?: number
}
export type Adjustment = {zoom: number} | {torch: boolean} | {exposure: number} | {focus: Point}
type Constraints = MediaTrackConstraintSet & Pick<LensSettings, 'zoom'|'torch'|'exposureCompensation'|'pointsOfInterest'|'focusMode'>

function validRange(range?: Range): range is Range {
  return !!range && Number.isFinite(range.min) && Number.isFinite(range.max) && range.max > range.min
}
function within(value: number | undefined, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}
function validPoint(p?: Point): p is Point {
  return !!p && within(p.x,0,1) && within(p.y,0,1)
}
function automatic(mode: string) {
  return mode === 'continuous' || mode === 'single-shot'
}
export function snap(value: number, min: number, max: number, step: number) {
  return Math.min(max, Math.max(min, min + Math.round((value-min)/step)*step))
}

export function lensControls(caps: LensCapabilities, settings: LensSettings): LensControls {
  const controls: LensControls = {zoom:1, minZoom:1, maxZoom:1, zoomStep:0.1}
  const {zoom, exposureCompensation: ev, torch, focusMode} = caps
  if (validRange(zoom) && zoom.min>0 && zoom.max<=1000) {
    controls.minZoom = zoom.min
    controls.maxZoom = zoom.max
    controls.zoomStep = zoom.step && Number.isFinite(zoom.step) && zoom.step > 0 && zoom.step <= 1000 ? zoom.step : 0.1
    controls.zoom = Math.max(zoom.min, Math.min(zoom.max, Number.isFinite(settings.zoom) ? settings.zoom! : 1))
  }
  if (validRange(ev) && ev.min >= -32 && ev.max <= 32 &&
      within(settings.exposureCompensation,ev.min,ev.max) &&
      (ev.step === undefined || (Number.isFinite(ev.step) && ev.step > 0 && ev.step <= ev.max-ev.min))) {
    controls.minExposure = ev.min
    controls.maxExposure = ev.max
    controls.exposureStep = ev.step ?? Math.min(0.1,ev.max-ev.min)
    controls.exposure = settings.exposureCompensation
  }
  const switchable = torch === true || (Array.isArray(torch) && torch.includes(true) && torch.includes(false))
  if (switchable && typeof settings.torch === 'boolean') controls.torch = settings.torch
  // Autofocus alone does not imply support for selecting a point.
  if (Array.isArray(settings.pointsOfInterest) && Array.isArray(focusMode) && focusMode.some(automatic) &&
      (settings.focusMode === undefined || automatic(settings.focusMode))) controls.canFocus = true
  return controls
}

// applyConstraints replaces the previous constraint set. Keep the other verified
// settings on this lens, never carrying a previous lens's light or focus point.
export function constraints(info: LensControls, settings: LensSettings, change: Adjustment) {
  const result: Constraints = {}
  const {minZoom, maxZoom, zoomStep, minExposure, maxExposure, exposureStep} = info
  if (maxZoom>minZoom && within(settings.zoom,minZoom,maxZoom)) result.zoom = settings.zoom
  if (info.torch !== undefined && typeof settings.torch === 'boolean') result.torch = settings.torch
  const point = settings.pointsOfInterest?.[0]
  if (info.canFocus && validPoint(point)) result.pointsOfInterest = [{x:point.x,y:point.y}]
  if (minExposure !== undefined && maxExposure !== undefined && within(settings.exposureCompensation,minExposure,maxExposure))
    result.exposureCompensation = settings.exposureCompensation

  if ('zoom' in change) {
    if (maxZoom===minZoom || !Number.isFinite(change.zoom)) return
    result.zoom = snap(change.zoom,minZoom,maxZoom,zoomStep)
  } else if ('torch' in change) {
    if (info.torch === undefined || typeof change.torch !== 'boolean') return
    result.torch = change.torch
  } else if ('focus' in change) {
    if (!info.canFocus || !validPoint(change.focus)) return
    result.pointsOfInterest = [change.focus]
  } else {
    if (!exposureStep || minExposure === undefined || maxExposure === undefined || !Number.isFinite(change.exposure)) return
    result.exposureCompensation = snap(change.exposure,minExposure,maxExposure,exposureStep)
  }
  if (result.pointsOfInterest && settings.focusMode && automatic(settings.focusMode)) result.focusMode = settings.focusMode
  return result
}

// Browsers may silently skip an advanced constraint. A resolved call alone is
// insufficient to acknowledge it to the controller.
export function matches(expected: Constraints, actual: LensSettings, info: LensControls) {
  const point = expected.pointsOfInterest?.[0], applied = actual.pointsOfInterest?.[0]
  const ev = expected.exposureCompensation
  return (expected.zoom === undefined || (within(actual.zoom,info.minZoom,info.maxZoom) &&
      Math.abs(actual.zoom-expected.zoom) <= Math.min(info.zoomStep/2,1e-5*expected.zoom))) &&
    (ev === undefined || (typeof actual.exposureCompensation === 'number' &&
      Math.abs(actual.exposureCompensation-ev) <= Math.min(info.exposureStep!/2,1e-5))) &&
    (expected.torch === undefined || expected.torch === actual.torch) &&
    (!point || (validPoint(applied) && (actual.focusMode === undefined || automatic(actual.focusMode)) &&
      Math.abs(applied.x-point.x)<=0.001 && Math.abs(applied.y-point.y)<=0.001))
}
