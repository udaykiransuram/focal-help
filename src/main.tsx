import { Component, lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowLeft, ArrowRight, BatteryCharging, BatteryMedium, Bookmark, Camera, CardSim, ChevronDown,
  ChevronRight, Focus, Images, LayoutGrid, Rocket, Search, SlidersHorizontal, Smartphone,
  Sparkles, Sun, Timer, Wifi, WifiOff, Wrench, type LucideIcon,
} from 'lucide-react'
import '@fontsource-variable/inter'
import { articles, topics, type Article, type Topic } from './articles.ts'
import { search } from './search.ts'
import { areas, matchArea } from './diagnosis.ts'
import { begin, extraCheck, guideFor, inProgress, restoreProgress, type Progress } from './walkthrough.ts'
import Troubleshoot from './Troubleshoot.tsx'
import {handleSignInReturn, useAssistant} from './AssistantGate.tsx'
import CopyButton from './CopyButton.tsx'
import SearchHero from './SearchHero.tsx'
import Privacy from './Privacy.tsx'
import {reportFailure, startMonitoring} from './monitoring.ts'
import './styles.css'

// Previous offline workers may return an old help center for "/". Camera
// links use their own online entry point and join the normal hash router
// before monitoring, sign-in handling or any third-party UI is initialized.
if (location.pathname === '/remote' && !location.search) {
  const suffix = location.hash ? '/' + location.hash.slice(1) : ''
  history.replaceState(null, '', '/#remote' + suffix)
}
if (import.meta.env.PROD) startMonitoring()
const returning = await handleSignInReturn()
const Remote = lazy(() => import('./remote/Remote.tsx').catch(() => ({
  default: () => <section className="reader" role="alert">
    <h1>Camera remote needs a connection</h1>
    <p className="lead">Reconnect to the internet and reload to pair your devices.</p>
    <button className="ask" onClick={() => location.reload()}>Reload page</button>
    <a href="#">Return to help center</a>
  </section>,
})))
const topicIcons = [LayoutGrid, Rocket, Camera, Wifi, Wrench]
const articleIcons: Record<string, LucideIcon> = {
  pair: Smartphone, setup: Rocket, 'film-recipe': SlidersHorizontal, format: CardSim,
  transfer: Images, focus: Focus, charge: BatteryCharging, raw: Camera, reconnect: WifiOff,
  card: CardSim, exposure: Sun, power: BatteryMedium, remote: Timer,
}
const storageKey = 'focal.saved.v1'

function loadSaved(): string[] {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    if (Array.isArray(stored)) return articles.filter(a => stored.includes(a.id)).map(a => a.id)
  } catch { /* Use in-memory bookmarks if the browser blocks local storage. */ }
  return []
}

const sessionKey = 'focal.walkthrough.v1'
function loadProgress() {
  try { return restoreProgress(sessionStorage.getItem(sessionKey)) } catch { return null }
}

function guidedPage(hash: string) {
  return hash === '#troubleshoot' || hash.startsWith('#troubleshoot/')
}

function TroubleshootLink({progress, term = ''}: {progress: Progress | null, term?: string}) {
  const id = matchArea(term)
  const area = areas.find(a => a.id === id)
  const article = inProgress(progress) && !term ? guideFor(progress.guide) : undefined
  const path = article?.id || area?.id
  return <a className="walk-link" href={path ? '#troubleshoot/' + path : '#troubleshoot'}>
    <Wrench/>
    <span><strong>{article ? 'Resume troubleshooting' : 'Guided troubleshooting'}</strong>
      <small>{article?.title || (area ? 'Find a fix for ' + area.title.toLowerCase() : 'Get step-by-step help with your camera')}</small>
    </span>
    <ArrowRight/>
  </a>
}

function Header({savedOnly, onSaved, onAsk, home}: {
  savedOnly: boolean, onSaved: () => void, onAsk: () => void, home: () => void,
}) {
  return <header className="topbar">
    <a className="brand" onClick={home} href="#">
      <img src="/aperture.svg" width="34" height="34" alt="" />Focal<span>Help Center</span>
    </a>
    <nav aria-label="Help center">
      <button type="button" className="saved-toggle" aria-pressed={savedOnly} onClick={onSaved}>
        <Bookmark fill={savedOnly ? 'currentColor' : 'none'} />Saved
      </button>
      <button type="button" className="ask" onClick={onAsk}><Sparkles />Ask AI</button>
    </nav>
  </header>
}

function Filters({topic, select}: {topic: Topic, select: (topic: Topic) => void}) {
  return <nav className="filters" aria-label="Filter by topic">
    {topics.map((name, i) => {
      const Icon = topicIcons[i]
      return <button key={name} aria-pressed={name === topic} onClick={() => select(name)}>
        <Icon />{name}
      </button>
    })}
  </nav>
}

function Meta({article}: {article: Article}) {
  return <span className="meta">{article.category}<span>•</span>{article.minutes} min read</span>
}

type BookmarkProps = {article: Article, saved: boolean, toggle: () => void}

function SaveButton({article, saved, toggle}: BookmarkProps) {
  return <button type="button" className="bookmark" onClick={toggle} aria-pressed={saved}
    aria-label={(saved ? 'Unsave ' : 'Save ') + article.title}>
    <Bookmark fill={saved ? 'currentColor' : 'none'}/>
  </button>
}

function Row(props: BookmarkProps & {showSummary: boolean}) {
  const {article, showSummary} = props
  const Icon = articleIcons[article.id]
  return <li className="row">
    <a id={'guide-link-' + article.id} href={'#guide/' + article.id}>
      <span className="tile"><Icon/></span>
      <span className="row-text">
        <strong>{article.title}</strong>
        {showSummary && <span className="snippet">{article.summary}</span>}
        <Meta article={article}/>
      </span>
      <ChevronRight className="chevron"/>
    </a>
    <SaveButton {...props}/>
  </li>
}

function Reader(props: BookmarkProps & {ask: () => void, back: () => void, progress: Progress | null}) {
  const {article, ask, back, progress} = props
  const resume = inProgress(progress) && (progress.guide === article.id ||
    (progress.phase === 'extra' && extraCheck(progress)?.guide === article.id))
  return <article className="reader">
    <button className="back" onClick={back}><ArrowLeft/>Back to articles</button>
    {resume && <a className="return-steps" href={'#troubleshoot/' + progress.guide}>
      <ArrowLeft/>Return to troubleshooting</a>}
    <div className="reader-header">
      <Meta article={article}/>
      <div className="article-tools">
        <CopyButton label="Copy link" text={location.origin + '/#guide/' + article.id}/>
        <SaveButton {...props}/>
      </div>
    </div>
    <h1>{article.title}</h1>
    <p className="lead">{article.summary}</p>
    {article.id==='remote' && <a className="return-steps" href="#remote">Open camera remote <ArrowRight/></a>}
    {guideFor(article.id) && !resume && <a className="return-steps" href={'#troubleshoot/' + article.id}>
      Guide me step by step<ArrowRight/></a>}
    <ol>{article.steps.map(step => <li key={step}>{step}</li>)}</ol>
    <p className="note">{article.note}</p>
    <button className="ask" onClick={ask}><Sparkles/>Ask AI about this guide</button>
    <h2>Related articles</h2>
    {article.related.map(id => <a key={id} href={'#guide/' + id}>
      {articles.find(a => a.id === id)?.title}<ChevronRight/>
    </a>)}
  </article>
}

function App() {
  const [hash, setHash] = useState(location.hash)
  const article = articles.find(a => hash === '#guide/' + a.id)
  const guided = guidedPage(hash)
  const remote = hash === '#remote' || hash.startsWith('#remote/')
  const [progress, setProgress] = useState(() => {
    const savedProgress = loadProgress()
    const id = hash.split('/')[1]
    return guided && guideFor(id) && savedProgress?.guide !== id ? begin(id) : savedProgress
  })
  const [topic, setTopic] = useState<Topic>('All articles')
  const [query, setQuery] = useState('')
  const [alpha, setAlpha] = useState(false)
  const [saved, setSaved] = useState(loadSaved)
  const [savedOnly, setSavedOnly] = useState(false)
  const [volatile, setVolatile] = useState(false)
  const {ask, panel, status} = useAssistant(returning)
  const [notice, setNotice] = useState<{id: string, saved: boolean} | null>(null)
  const [canResume, setCanResume] = useState(true)
  const lastArticle = useRef<string | null>(null)
  const main = useRef<HTMLElement>(null)
  const protectAlbum = useRef<((next:string)=>void) | null>(null)

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 4800)
    return () => clearTimeout(timer)
  }, [notice])

  useLayoutEffect(() => {
    if (guided) return
    if (!article && lastArticle.current) {
      const link = document.getElementById('guide-link-' + lastArticle.current)
      lastArticle.current = null
      if (link) {
        link.focus({preventScroll: true})
        link.scrollIntoView({block: 'center'})
        return
      }
    }
    if (hash) main.current?.focus({preventScroll: true})
  }, [hash, article, guided])

  useEffect(() => {
    function navigate() {
      const next = location.hash
      if (protectAlbum.current) {
        history.replaceState(null, '', '/#remote')
        protectAlbum.current(next)
        return
      }
      const id = next.split('/')[1]
      if (guidedPage(next) && guideFor(id)) {
        setProgress(p => inProgress(p) && p.guide === id ? p : begin(id))
      }
      setNotice(null)
      setHash(next)
      window.scrollTo(0, 0)
    }
    function sync(event: StorageEvent) {
      if ((event.key === storageKey || !event.key) && event.storageArea === localStorage) {
        setNotice(null)
        setSaved(loadSaved())
      }
    }
    window.addEventListener('hashchange', navigate)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener('hashchange', navigate)
      window.removeEventListener('storage', sync)
    }
  }, [])
  useEffect(() => {
    const title = remote ? 'Camera remote' : guided ? 'Guided troubleshooting' : article?.title
    document.title = title ? title + ' · Focal Help Center' : 'Focal Help Center'
  }, [article, guided, remote])
  useEffect(() => {
    try {
      if (progress) sessionStorage.setItem(sessionKey, JSON.stringify(progress))
      else sessionStorage.removeItem(sessionKey)
    } catch { setCanResume(false) }
  }, [progress])

  function browse(onlySaved: boolean) {
    lastArticle.current = null
    setQuery('')
    setTopic('All articles')
    setSavedOnly(onlySaved)
    setAlpha(false)
    if (article || guided || remote) location.hash = ''
    window.scrollTo(0, 0)
  }

  function saveBookmarks(next: string[]) {
    setSaved(next)
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      setVolatile(false)
    } catch { setVolatile(true) }
  }

  function bookmark(item: Article): BookmarkProps {
    const active = saved.includes(item.id)
    return {
      article: item, saved: active,
      toggle() {
        const next = active ? saved.filter(id => id !== item.id) : [...saved, item.id]
        saveBookmarks(next)
        setNotice({id: item.id, saved: !active})
      },
    }
  }

  function undoBookmark() {
    if (!notice) return
    saveBookmarks(notice.saved ? saved.filter(id => id !== notice.id) : [...saved, notice.id])
    setNotice(null)
  }

  const term = query.trim()
  const matches = search(term).filter(a =>
    (topic === 'All articles' || a.category === topic) && (!savedOnly || saved.includes(a.id)))
  if (alpha) matches.sort((a, b) => a.title.localeCompare(b.title, 'en'))
  let heading = topic === 'All articles' ? (alpha ? 'All articles' : 'Popular articles') : topic
  if (savedOnly) heading = 'Saved articles'
  if (term) heading = savedOnly ? 'Search saved articles' : 'Search results'

  return <div className="shell">
    <button className="skip" onClick={() => main.current?.focus()}>Skip to content</button>
    <Header savedOnly={savedOnly} onSaved={() => browse(!savedOnly)} home={() => browse(false)} onAsk={() => ask()}/>
    <main ref={main} tabIndex={-1}>
      {status}
      {!canResume && guided && <p role="status" className="connection-note">Refreshing will reset your steps because this browser blocks storage.</p>}
      {volatile && <p role="status">Your browser only allows bookmarks until you reload this page.</p>}
      {remote ? <Suspense fallback={<p className="loading" role="status">Opening camera remote…</p>}>
        <Remote key={hash} hash={hash} ask={ask} protectAlbum={protectAlbum}/>
      </Suspense> : guided ? <Troubleshoot route={hash.split('/')[1] ?? ''} progress={progress} save={setProgress} ask={ask}/> :
        article ? <Reader key={article.id} {...bookmark(article)} progress={progress} back={() => {location.hash = ''}}
        ask={() => ask('Walk me through the guide “' + article.title + '”. What should I watch out for?')}/> :
      <>
        <SearchHero query={query} matches={matches} savedOnly={savedOnly} change={setQuery} suggest={value => {browse(false); setQuery(value)}}/>
        <Filters topic={topic} select={setTopic}/>
        <section id="results" aria-labelledby="list-title">
          {!savedOnly && <div className="focal-tools">
            <TroubleshootLink progress={progress} term={term}/>
            {(!term || matches[0]?.id==='remote') && <a className="walk-link remote-launch" href="#remote" aria-label="Camera remote">
              <Camera/><span><strong>Camera remote</strong><small>Pair two phones</small></span><ArrowRight/>
            </a>}
          </div>}
          <div className="list-bar">
            <h2 id="list-title" tabIndex={-1}>{heading}</h2>
            <label className="sort">
              <select aria-label="Sort articles" value={alpha ? 'az' : 'rank'} onChange={e => setAlpha(e.target.value === 'az')}>
                <option value="rank">{term ? 'Relevance' : 'Most popular'}</option>
                <option value="az">Title A–Z</option>
              </select>
              <ChevronDown/>
            </label>
          </div>
          <div className={term ? 'result-status' : 'sr-only'} role="status">
            <span>{matches.length} {matches.length === 1 ? 'article' : 'articles'}{term && ' for “' + term + '”'}</span>
            {term && <button className="ask" onClick={() => ask(term)}><Sparkles/>Ask AI</button>}
          </div>
          {matches.length ? <ul className="articles" onClick={event => {
            const target = event.target
            if (target instanceof Element && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
              const link = target.closest('a')
              if (link) lastArticle.current = link.hash.slice('#guide/'.length)
            }
          }}>
            {matches.map(a => <Row key={a.id} {...bookmark(a)} showSummary={!!term}/>)}
          </ul> : <div className="empty">
            {savedOnly && !saved.length ? <><Bookmark/><h3>No saved articles yet</h3>
              <p>Use the bookmark beside a guide to keep it here.</p></> :
              <><Search/><h3>No matching guides</h3><p>Try fewer words or browse all topics.</p></>}
            <button onClick={() => browse(false)}>Browse all articles</button>
          </div>}
        </section>
      </>}
    </main>
    <footer>
      Powered by <a href="https://github.com/tensorpass/aiconnect" target="_blank" rel="noreferrer">TensorPass AI Connect</a>. <Privacy/>
      <p>{remote ? 'Camera remote uses your phone’s camera. Only pair with a device you trust.' :
        'Focal is a fictional camera. For your own camera, follow the manufacturer’s manual.'}</p>
    </footer>
    {notice && <div className="notice" role="status">
      <Bookmark size={18} fill={notice.saved ? 'currentColor' : 'none'}/>
      {notice.saved ? 'Article saved' : 'Removed from saved'}
      <button onClick={undoBookmark}>Undo</button>
    </div>}
    {panel}
  </div>
}

class FocalBoundary extends Component {
  state = {failed: false}
  static getDerivedStateFromError() { return {failed: true} }
  componentDidCatch() { reportFailure('render') }
  render() {
    return this.state.failed ? <main className="reader" role="alert">
      <h1>Focal couldn’t load this screen</h1>
      <p className="lead">Reload the page to try again or return to the help center.</p>
      <button className="ask" onClick={() => location.reload()}>Reload page</button>
      <a href="/">Return to help center</a>
    </main> : <App/>
  }
}

createRoot(document.getElementById('root')!).render(<FocalBoundary/>)

// Only cache public guide assets on the production build. Storage is optional.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', {updateViaCache: 'none'}).catch(() => {
      reportFailure('offline-install')
    })
  }, {once: true})
}
