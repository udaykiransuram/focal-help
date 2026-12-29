import { articles, type Article } from './articles.ts'
import { hintFor } from './hints.ts'
import { areas, areaForGuide, alternativeFor } from './diagnosis.ts'

export const stepNames: Record<string, string[]> = {
  pair: ['Turn on both connections', 'Find the pairing code', 'Add your camera', 'Confirm the matching codes'],
  reconnect: ['Check your connections', 'Forget the old camera', 'Remove the saved phone', 'Pair the devices again'],
  transfer: ['Open your photos', 'Join the camera’s Wi-Fi', 'Choose a download size', 'Check the Focal album'],
  focus: ['Choose a clear subject', 'Set the focus point', 'Test a faster shutter speed', 'Try continuous focus for motion'],
  exposure: ['Choose a shooting mode', 'Adjust the exposure', 'Check the highlights'],
  charge: ['Check the battery', 'Connect the charging cable', 'Check the charging lamp'],
  power: ['Shorten the sleep timer', 'Dim the display', 'Pause automatic transfers'],
  card: ['Check the card markings', 'Check the lock switch', 'Check the remaining space'],
  format: ['Unlock the card', 'Open storage settings', 'Confirm the card and backup', 'Wait for formatting to finish'],
}

export interface Progress {
  guide: string
  done: number
  phase: 'backup' | 'step' | 'check' | 'extra' | 'resolved' | 'unresolved'
  extra: boolean
  atStep?: true
}

export function begin(guide: string): Progress {
  return {guide, done: 0, phase: guide === 'format' ? 'backup' : 'step', extra: false}
}

export function guideFor(id: string) {
  return areaForGuide(id) && articles.find(a => a.id === id)
}

export function restoreProgress(raw: string | null): Progress | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw)
    const article = guideFor(value?.guide)
    if (!article) return null
    const {done, phase, extra} = value
    if (!Number.isInteger(done) || done < 0 || done > article.steps.length || typeof extra !== 'boolean') return null
    if (value.atStep !== undefined) {
      if (phase !== 'resolved' || !done || extra || value.atStep !== true || article.id === 'format') return null
      return {guide: article.id, done, phase, extra, atStep: true}
    }
    if (phase === 'backup') return article.id === 'format' && !done && !extra ? begin(article.id) : null
    if (phase === 'step' && !extra && done < article.steps.length ||
        phase === 'check' && !extra && done === article.steps.length ||
        phase === 'extra' && !extra || phase === 'resolved' && (extra || done === article.steps.length) ||
        phase === 'unresolved' && extra) {
      return {guide: article.id, done, phase, extra}
    }
  } catch { /* A stale or unreadable session starts fresh. */ }
  return null
}

export type Action = 'confirmed' | 'next' | 'back' | 'stuck' | 'yes' | 'no'
export function transition(p: Progress, action: Action): Progress {
  const guide = guideFor(p.guide)
  if (!guide) return p
  const count = guide.steps.length
  switch (p.phase) {
    case 'backup':
      if (action === 'confirmed') return {...p, phase: 'step'}
      break
    case 'step':
      if (action === 'next') return {...p, done: p.done + 1, phase: p.done + 1 === count ? 'check' : 'step'}
      if (action === 'back') return p.done ? {...p, done: p.done - 1} : begin(p.guide)
      if (action === 'yes' && p.guide !== 'format') {
        return {...p, phase: 'resolved', done: p.done + 1, atStep: true}
      }
      if (action === 'stuck') return {...p, phase: 'extra'}
      break
    case 'check':
      if (action === 'back') return {...p, phase: 'step', done: count - 1}
      if (action === 'yes') return {...p, phase: 'resolved'}
      if (action === 'no') return {...p, phase: 'extra'}
      break
    case 'extra':
      if (action === 'back') return {...p, phase: p.done === count ? 'check' : 'step'}
      if (action === 'yes' || action === 'no') {
        return {...p, phase: action === 'yes' ? 'resolved' : 'unresolved', extra: true}
      }
      break
    case 'resolved':
    case 'unresolved':
      if (action === 'back' && p.atStep) return {guide: p.guide, phase: 'step', done: p.done - 1, extra: false}
      if (action === 'back') return {...p, phase: p.extra ? 'extra' : 'check', extra: false}
  }
  return p
}

export function extraCheck(p: Progress) {
  return hintFor(p.guide, p.done) ?? alternativeFor(p.guide)
}

export function inProgress(p: Progress | null): p is Progress {
  return !!p && p.phase !== 'resolved' && p.phase !== 'unresolved'
}

export function stepQuestion(article: Article, p: Progress): string {
  const step = stepNames[article.id][p.done]
  if (!step) return 'I finished “' + article.title + '” and I’m still stuck. Can you explain the additional check?'
  const where = 'step ' + (p.done + 1) + ' of “' + article.title + '”'
  return p.phase === 'extra'
    ? 'I’m stuck on ' + where + '. Can you walk me through the extra check?'
    : 'Can you explain ' + where + ' and how to tell if it worked?'
}

// Export only the selected symptom and checks. Chat history, device IDs and account data stay out.
export function supportSummary(p: Progress, base: string) {
  const article = guideFor(p.guide)
  if (!article) return ''
  const option = areas.flatMap(area => area.options).find(o => o.guide === p.guide)!
  const extra = extraCheck(p)!
  const url = (id: string) => new URL('#guide/' + id, new URL(base).origin + '/').href
  return [
    'Focal camera • Troubleshooting summary',
    option.label,
    p.phase === 'resolved' ? 'Outcome — Resolved' : 'Outcome — Still needs help',
    '', article.title, url(p.guide), '',
    'Steps completed — ' + p.done + ' of ' + article.steps.length,
    ...article.steps.slice(0, p.done).map((text, index) => (index + 1) + '. ' + text),
    ...(p.phase === 'unresolved' && p.done < article.steps.length ? ['', 'Stopped at step ' + (p.done + 1), article.steps[p.done]] : []),
    ...(p.extra ? ['', 'Additional check', extra.text, ...(extra.guide !== p.guide ? [url(extra.guide)] : [])] : []),
    '', 'Generated locally by Focal Help Center. No support request has been sent.', '',
  ].join('\n')
}
