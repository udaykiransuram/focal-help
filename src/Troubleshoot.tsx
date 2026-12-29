import { useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowRight, BatteryCharging, BookOpen, CardSim, Check, ChevronDown, ChevronRight,
  CircleCheck, Download, Focus, RotateCcw, Smartphone, Sparkles, TriangleAlert,
} from 'lucide-react'
import { articles, type Article } from './articles.ts'
import CopyButton from './CopyButton.tsx'
import { areaForGuide, areas, matchArea } from './diagnosis.ts'
import {
  begin, extraCheck, guideFor, stepNames, stepQuestion, supportSummary, transition, type Action, type Progress,
} from './walkthrough.ts'
import './troubleshoot.css'

const icons = {connection: Smartphone, image: Focus, battery: BatteryCharging, storage: CardSim}
const descriptions = {
  connection: 'Pairing, reconnecting and photo transfers',
  image: 'Blurry, dark or overexposed photos',
  battery: 'Charging and short battery life',
  storage: 'Card errors and formatting',
}
type Ask = (question: string, step?: Progress) => void

function Picker({ask}: {ask: Ask}) {
  const [description, setDescription] = useState('')
  const [unmatched, setUnmatched] = useState(false)
  return <>
    <h2>What’s going wrong?</h2>
    <form className="describe" onSubmit={event => {
      event.preventDefault()
      const area = matchArea(description)
      if (area) location.hash = 'troubleshoot/' + area
      else setUnmatched(true)
    }}>
      <input required aria-label="Describe the problem" placeholder="My camera won’t connect…" maxLength={300}
        value={description} onChange={event => {setDescription(event.target.value); setUnmatched(false)}}/>
      <button className="primary" aria-label="Find a fix" disabled={!description.trim()}>
        <span>Find a fix</span><ArrowRight/>
      </button>
    </form>
    {unmatched && <div className="unclear">
      <p role="status">I couldn’t match that to a walkthrough. Choose a topic or ask AI about your question.</p>
      <button className="ask" onClick={() => ask(description.trim())}><Sparkles/>Ask AI</button>
    </div>}
    <div className="path-list">{areas.map(area => {
      const Icon = icons[area.id]
      return <a href={'#troubleshoot/' + area.id} key={area.id}>
        <span className="tile"><Icon/></span><span>{area.title}<small>{descriptions[area.id]}</small></span>
        <ChevronRight/>
      </a>
    })}</div>
  </>
}

function Source({article}: {article: Article}) {
  return <a className="source-link" href={'#guide/' + article.id}><BookOpen/>{article.title}</a>
}

function download(p: Progress) {
  const url = URL.createObjectURL(new Blob([supportSummary(p, location.href)], {type: 'text/plain;charset=utf-8'}))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'Focal-' + p.guide + '-summary.txt'
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function StepProgress({progress: p, title}: {progress: Progress, title: string}) {
  const [expanded, setExpanded] = useState(false)
  const names = stepNames[p.guide]
  return <>
    <div className="step-progress" aria-hidden="true">
      {names.map((text, i) => <span className={i <= p.done ? 'filled' : ''} key={text}/>)}
    </div>
    <div className="step-meta">
      <button aria-expanded={expanded} aria-controls="step-list" onClick={() => setExpanded(!expanded)}>
        Step {p.done + 1} of {names.length}<ChevronDown/>
      </button>
      <span>{title}</span>
    </div>
    <ol id="step-list" className="step-list" hidden={!expanded} aria-label="Steps in this guide">
      {names.map((text, i) => <li key={text} aria-current={i === p.done ? 'step' : undefined}>
        <span>{i < p.done ? <><Check/><span className="sr-only">Completed</span></> : i + 1}</span>{text}
      </li>)}
    </ol>
  </>
}

function Summary({progress: p, article}: {progress: Progress, article: Article}) {
  const stopped = p.phase === 'unresolved' && p.done < article.steps.length
  const more = p.extra && extraCheck(p)
  return <details className="summary">
    <summary>View summary · {p.done} of {article.steps.length} steps<ChevronDown/></summary>
    <div className="report">
      <h3>{article.title}</h3>
      {p.done > 0 && <ol>
        {article.steps.slice(0, p.done).map((text, i) => <li key={text}>
          <Check/><div><strong>{stepNames[p.guide][i]}</strong><p>{text}</p></div>
        </li>)}
      </ol>}
      {stopped && <div><strong>Stopped at step {p.done + 1}</strong><p>{article.steps[p.done]}</p></div>}
      {more && <div><strong>Additional check</strong><p>{more.text}</p></div>}
      <p className="privacy-note">The summary includes guide links. Your account details and chat stay out of it.</p>
    </div>
  </details>
}

function Walkthrough({progress: p, article, save, ask}: {
  progress: Progress, article: Article, save: (p: Progress | null) => void, ask: Ask,
}) {
  const area = areas.find(a => a.id === areaForGuide(article.id))!
  const total = article.steps.length
  const more = extraCheck(p)!
  const change = (action: Action) => save(transition(p, action))
  const back = <button className="plain" onClick={() => {
    if (p.phase === 'backup' || (p.phase === 'step' && !p.done && article.id !== 'format')) {
      location.hash = 'troubleshoot/' + area.id
    } else change('back')
  }}>Back</button>
  const help = <button className="ask" onClick={() => ask(stepQuestion(article, p), p)}>
    <Sparkles/>Ask AI about this step
  </button>
  const outcome = p.phase === 'resolved' || p.phase === 'unresolved'
  if (outcome) return <>
    <h2>{p.phase === 'resolved' ? <><CircleCheck className="solved"/> Problem solved</> : 'Ready to share with support'}</h2>
    <p className="instruction">{p.phase === 'resolved'
      ? (p.atStep ? 'You fixed it at step ' + p.done + '. Save what worked in case it happens again.'
        : 'Save what worked in case this happens again.')
      : 'Download your progress and include it when you contact support. Nothing is sent automatically.'}</p>
    <Summary progress={p} article={article}/>
    <div className="walk-actions share-actions">
      <div className="share-tools">
        <button className="primary" onClick={() => download(p)}><Download/>Download summary</button>
        <CopyButton label="Copy summary" text={supportSummary(p, location.href)}/>
      </div>
      <div>{back}<a className="plain" href="#" onClick={() => save(null)}>Done <Check/></a></div>
    </div>
  </>
  if (p.phase === 'backup') return <>
    <h2><TriangleAlert className="caution"/> Protect your photos first</h2>
    <p className="instruction">{article.summary} If you need to recover photos, stop using the card.</p>
    <div className="walk-actions">
      {back}
      <button className="primary" onClick={() => change('confirmed')}>I’ve checked my backup<ArrowRight/></button>
    </div>
  </>
  if (p.phase === 'step') return <>
    <StepProgress key={p.done} progress={p} title={area.title}/>
    <h2>{stepNames[article.id][p.done]}</h2>
    <p className="instruction">{article.steps[p.done]}</p>
    {article.id === 'format' && <p className="precaution">Formatting permanently erases every file. Keep a verified backup.</p>}
    {article.id === 'card' && !p.done && <p className="precaution">{article.summary}</p>}
    {article.id === 'charge' && p.done === 1 && <p className="precaution">{article.summary}</p>}
    <Source article={article}/>
    <div className="walk-actions">
      {help}
      <div>{back}
        <button className="primary" onClick={() => change('next')}>
          {p.done + 1 === total ? 'Check result' : 'Next step'}<ArrowRight/>
        </button>
      </div>
    </div>
    <div className="step-options">
      {article.id !== 'format' && <button onClick={() => change('yes')}><CircleCheck/>That fixed it</button>}
      <button className="stuck" onClick={() => change('stuck')}>I’m stuck on this step</button>
    </div>
  </>
  return <>
    {p.phase === 'extra' ? <>
      <h2>{p.done === total ? 'One more thing to try' : 'Help with step ' + (p.done + 1)}</h2>
      <p className="instruction">{more.text}</p>
      <Source article={articles.find(a => a.id === more.guide)!}/>
      <div className="extra-help">{help}</div>
    </> : <>
      <h2>Did that fix the problem?</h2>
      <p className="instruction">You’ve completed all {total} steps in “{article.title}”.</p>
    </>}
    <div className="path-list">
      <button onClick={() => change('yes')}>Yes, it’s working<Check/></button>
      <button onClick={() => change('no')}>Still not working<ChevronRight/></button>
    </div>
    {p.phase === 'extra' && p.done < total
      ? <button className="plain" onClick={() => change('back')}><ArrowLeft/>Try this step again</button>
      : back}
  </>
}

export default function Troubleshoot({route, progress, save, ask}: {
  route: string, progress: Progress | null, save: (p: Progress | null) => void, ask: Ask,
}) {
  const article = guideFor(route)
  const area = areas.find(a => a.id === route)
  const current = progress?.guide === route ? progress : begin(route)
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const container = panel.current!
    container.focus({preventScroll: true})
    if (container.getBoundingClientRect().top < 0) {
      container.scrollIntoView({block: 'start'})
    }
  }, [route, current.done, current.phase])
  return <section className="trouble" aria-labelledby="trouble-title">
    <div className="walk-nav">
      <a href="#"><ArrowLeft/>Help Center</a>
      {(route || progress) && <button onClick={() => {
        save(null)
        if (route) location.hash = 'troubleshoot'
        else panel.current?.focus()
      }}><RotateCcw/>Start over</button>}
    </div>
    <div className="walk-hero">
      <h1 id="trouble-title">Guided troubleshooting</h1>
      <p>Find the right fix for your camera, one step at a time.</p>
    </div>
    <div className="walk-panel" ref={panel} tabIndex={-1} role="group" aria-label={article
      ? (current.phase === 'step' ? 'Step ' + (current.done + 1) + '. ' + stepNames[article.id][current.done] : article.title)
      : area?.question || 'Describe your camera problem'}>
      {article ? <Walkthrough progress={current} article={article} save={save} ask={ask}/>
        : area ? <>
          <h2>{area.question}</h2>
          <div className="path-list">{area.options.map(option =>
            <a key={option.guide} href={'#troubleshoot/' + option.guide}>{option.label}<ChevronRight/></a>)}
          </div>
          <a href="#troubleshoot" className="plain"><ArrowLeft/>All problems</a>
        </> : <Picker key={progress?.guide} ask={ask}/>}
    </div>
  </section>
}
