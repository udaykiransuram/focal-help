import {useEffect, useRef, useState} from 'react'
import {Check, Copy, Link2} from 'lucide-react'

export default function CopyButton({text, label}: {text: string, label: 'Copy summary' | 'Copy link'}) {
  const [state, setState] = useState<'idle' | 'copied' | 'manual'>('idle')
  const fallback = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (state === 'manual') {
      fallback.current?.focus()
      fallback.current?.select()
    }
    if (state === 'copied') {
      const timer = setTimeout(() => setState('idle'), 2400)
      return () => clearTimeout(timer)
    }
  }, [state])

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setState('copied')
    } catch {
      setState('manual')
      fallback.current?.select()
    }
  }
  const Icon = state === 'copied' ? Check : label === 'Copy link' ? Link2 : Copy
  return <div className="copy-control">
    <button type="button" className="copy" onClick={copy} aria-live="polite">
      <Icon/>{state === 'copied' ? 'Copied' : label}
    </button>
    {state === 'manual' && <div className="manual-copy">
      <label>Copy the selected text
        <textarea ref={fallback} value={text} readOnly onFocus={e => e.target.select()} rows={label === 'Copy link' ? 2 : 6}/>
      </label>
      <button onClick={() => setState('idle')}>Close</button>
    </div>}
  </div>
}
