import {useEffect, useRef, useState} from 'react'
import {ArrowUpLeft, BookOpen, Search, Wrench, X} from 'lucide-react'
import type {Article} from './articles.ts'
import {areas, matchArea} from './diagnosis.ts'

function showResults() {
  document.getElementById('list-title')?.focus({preventScroll: true})
  document.getElementById('results')?.scrollIntoView({block: 'start'})
}

type Props = {
  query: string
  matches: Article[]
  savedOnly: boolean
  change: (value: string) => void
  suggest: (term: string) => void
}

export default function SearchHero({query, matches, savedOnly, change, suggest}: Props) {
  const field = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState(-1)
  const term = query.trim()
  const areaId = !savedOnly && term.length >= 3 && matchArea(term)
  const area = areas.find(item => item.id === areaId)
  const options = matches.slice(0, 3).map(a => ({
    title: a.title, hash: '#guide/' + a.id, icon: BookOpen,
  }))
  if (area) options.unshift({title: 'Troubleshoot ' + area.title.toLowerCase(), hash: '#troubleshoot/' + area.id, icon: Wrench})
  const visible = open && term.length >= 2 && options.length > 0
  const highlight = visible ? options[selected] : undefined

  useEffect(() => {
    function focusSearch(event: KeyboardEvent) {
      if (event.key !== '/' || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return
      if (document.activeElement?.matches('input, textarea, select, [contenteditable]')) return
      if (document.querySelector('[aria-modal="true"]:not([hidden]):not([aria-hidden="true"])')) return
      event.preventDefault()
      field.current?.focus()
    }
    window.addEventListener('keydown', focusSearch)
    return () => window.removeEventListener('keydown', focusSearch)
  }, [])

  function close() {
    setOpen(false)
    setSelected(-1)
  }

  return <section className="hero" aria-label="Search the help center">
    <div className="hero-copy">
      <h1>How can we help?</h1>
      <form role="search" onSubmit={event => {
        event.preventDefault()
        close()
        if (highlight) location.hash = highlight.hash
        else showResults()
      }}>
        <Search />
        <input ref={field} aria-label="Search help articles" value={query} type="search" role="combobox"
          aria-autocomplete="list" aria-controls={visible ? 'guide-suggestions' : undefined}
          aria-expanded={visible} aria-activedescendant={highlight ? 'jump-' + selected : undefined}
          aria-keyshortcuts="/" autoComplete="off" enterKeyHint="search" maxLength={300}
          placeholder={savedOnly ? 'Search saved articles' : 'Search help articles'}
          onChange={event => { change(event.target.value); setOpen(true); setSelected(-1) }}
          onFocus={() => setOpen(true)} onBlur={close}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Escape' && visible) {
              event.preventDefault()
              close()
            }
            if (term.length < 2 || !options.length || !['ArrowDown', 'ArrowUp'].includes(event.key)) return
            event.preventDefault()
            setOpen(true)
            const next = event.key === 'ArrowDown'
              ? (selected + 1) % options.length : (selected < 1 ? options.length : selected) - 1
            setSelected(next)
            requestAnimationFrame(() => document.getElementById('jump-' + next)?.scrollIntoView({block: 'nearest'}))
          }}/>
        {query ? <button type="button" aria-label="Clear search" onClick={() => {
          change('')
          close()
          field.current?.focus()
        }}><X /></button> : <kbd aria-hidden="true">/</kbd>}
        {visible && <ul id="guide-suggestions" role="listbox" aria-label="Suggested guides"
          onMouseDown={event => event.preventDefault()}>
          {options.map(({title, hash, icon: Icon}, i) =>
            <li id={'jump-' + i} role="option" key={hash} aria-selected={selected === i}
              onMouseEnter={() => setSelected(i)} onMouseLeave={() => setSelected(-1)}
              onClick={() => {close(); location.hash = hash}}>
              <Icon/><span>{title}</span><ArrowUpLeft/>
            </li>)}
        </ul>}
      </form>
      <div className="examples">Try
        {['Pairing', 'Film recipes', 'SD cards'].map(text =>
          <button key={text} onClick={() => {suggest(text); requestAnimationFrame(showResults)}}>{text}</button>)}
      </div>
    </div>
  </section>
}
