import type {CameraInfo} from './media.ts'

export type CapturePlan = {zoom?:number, flip?:boolean, count:number, delay:number}
type Result = {plan:CapturePlan, summary:string} | {error:string}

const example = 'Try “take 3 photos in 5 seconds”, “zoom to 2×” or “switch camera”.'
const numbers = ['zero','one','two','three','four','five','six','seven','eight','nine','ten']
const numberWords = new RegExp('\\b(' + numbers.join('|') + ')\\b', 'g')

// Only correct known spellings. Leave negations and unknown words in
// place so the full command must match or fail.
function normalize(text:string) {
  return text.toLowerCase().replace(/×/g,'x').trim().replace(/\s+/g,' ')
    .replace(/[.!?]+$/, '').trim()
    .replace(/^(?:(?:could|can|would) you )?(?:please,? )?/, '')
    .replace(/,? please$/, '')
    .replace(/\b(?:taek|tkae)\b/g, 'take')
    .replace(/\b(?:phto|phoot|photp)(s?)\b/g, 'photo$1')
    .replace(/\bswtich\b/g, 'switch')
    .replace(numberWords, word => String(numbers.indexOf(word)))
    .replace(/\b(\d+) point (\d)\b/g, '$1.$2')
}

export function describePlan({zoom,flip,count,delay}:CapturePlan):string {
  const steps:string[] = []
  if (flip) steps.push('switch cameras')
  if (zoom!==undefined) steps.push(`zoom to ${zoom}×`)
  if (delay) steps.push(`wait ${delay} second${delay===1?'':'s'}`)
  if (count) steps.push(`take ${count} photo${count===1?'':'s'}`)
  if (!steps.length) return 'No camera actions.'
  const last = steps.pop()!
  const sentence = steps.length ? steps.join(', ') + ', then ' + last : last
  return sentence[0].toUpperCase() + sentence.slice(1) + '.'
}

const seconds = String.raw`(\d+)(?: ?- ?| ?)(?:seconds?|secs?|s)`
const delaySuffix = new RegExp(` (?:in|after) ${seconds}$`)
const countdown = new RegExp(` (?:with|after|using|on) (?:a )?${seconds} (?:countdown|timer|delay)$`)
const waitFirst = new RegExp(`^(?:in|after|wait) ${seconds}(?:, ?| )(?:and then |then |and )?`)

function capture(text:string,plan:CapturePlan):string|undefined {
  const suffix = text.match(delaySuffix) ?? text.match(countdown)
  const prefix = text.match(waitFirst)
  if (prefix && suffix) return 'Use just one countdown before the photos.'
  const timer = prefix ?? suffix
  if (timer) {
    plan.delay = Number(timer[1])
    if (plan.delay>10) return 'Choose a countdown from 0 to 10 seconds.'
    text = prefix ? text.slice(prefix[0].length) : text.slice(0,suffix!.index)
  }
  const shot = text.match(/^(?:take|snap|capture|shoot|click) (?:(an?|\d+) )?(?:photo|picture|pic|shot|image)(s?)$/)
  if (!shot) return example
  const explicit = shot[1] && !shot[1].startsWith('a')
  if (shot[2] && !explicit) return 'How many photos? Choose 1 to 5.'
  plan.count = explicit ? Number(shot[1]) : 1
  if (plan.count<1 || plan.count>5) return 'Choose 1 to 5 photos.'
}

function adjustment(text:string,plan:CapturePlan,info:CameraInfo):string|undefined {
  if (/^(?:flip|switch|change) (?:the )?(?:cameras?|lenses|lens)$/.test(text) || text==='flip') {
    if (!info.canFlip) return 'This camera can’t switch lenses.'
    plan.flip = true
    return
  }
  const absolute = text.match(/^(?:zoom(?: in)?|set (?:the )?zoom)(?: to)? (\d*\.\d{1,3}|\d+)(?: ?x| times)?$/)
  const relative = text.match(/^zoom in (?:twice|(\d+) times)$/)
  if (!absolute && !relative) return example
  const {minZoom,maxZoom,zoomStep,zoom} = info
  if (![minZoom,maxZoom,zoomStep,zoom].every(Number.isFinite) || minZoom<=0 || minZoom>=maxZoom || zoomStep<=0)
    return 'This camera doesn’t support zoom.'
  const target = relative ? Number((zoom*Number(relative[1] ?? 2)).toFixed(6)) : Number(absolute![1])
  if (target<minZoom || target>maxZoom) return `Choose a zoom from ${minZoom}× to ${maxZoom}×.`
  if (text.startsWith('zoom in ') && target<zoom) return 'Choose a higher zoom to zoom in.'
  // Mirror the camera's step calculation, but never silently round a request.
  const supported = Math.min(maxZoom,minZoom + Math.round((target-minZoom)/zoomStep)*zoomStep)
  if (Math.abs(supported-target)>1e-6) return `This camera uses ${zoomStep}× zoom steps starting at ${minZoom}×.`
  plan.zoom = target
}

// The entire input must be one adjustment, one capture, or an adjustment
// followed by a capture. This only prepares a review, never a device command.
export function parseCommand(text:string,info:CameraInfo):Result {
  if (typeof text!=='string' || text.length>200) return {error:example}
  if (info.recording) return {error:'Stop recording before planning a shot.'}
  const command = normalize(text)
  const plan:CapturePlan = {count:0,delay:0}
  if (/^(?:zoom|set|switch|flip|change)\b/.test(command)) {
    const parts = command.split(/ *, *(?:(?:and then|and|then) )?| (?:and then|and|then) /)
    if (parts.length>2) return {error:example}
    const error = adjustment(parts[0],plan,info)
    if (error) return {error}
    if (parts.length===1) return {plan,summary:describePlan(plan)}
    if (/^(?:switch|flip|change|zoom|set)\b/.test(parts[1]))
      return {error:'Use only one camera adjustment before taking photos.'}
    const failure = capture(parts[1],plan)
    if (failure) return {error:failure}
  } else {
    const error = capture(command,plan)
    if (error) return {error}
  }
  return {plan,summary:describePlan(plan)}
}
