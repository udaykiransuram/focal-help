import {useEffect, useEffectEvent, useLayoutEffect, useRef, useState} from 'react'
import {Clock3, Share2} from 'lucide-react'
import QRCode from 'qrcode'
import CopyButton from '../CopyButton.tsx'
import {readPairLink} from './pairlink.ts'
import './paircode.css'

type Invite = {url: string, expiresAt: number, byLink?: boolean, onExpire: () => void}

function Code({url}: {url: string}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [failed, setFailed] = useState(false)
  useLayoutEffect(() => {
    try {
      const node = canvas.current!
      const context = node.getContext('2d')
      if (!context) throw new Error()
      const {modules} = QRCode.create(url, {errorCorrectionLevel: 'Q'})
      // Draw whole modules and preserve a four-module white border on every side.
      const scale = 8
      node.width = node.height = (modules.size + 8) * scale
      context.fillStyle = '#fff'
      context.fillRect(0, 0, node.width, node.height)
      context.fillStyle = '#000'
      for (let y = 0; y < modules.size; y++) {
        for (let x = 0; x < modules.size; x++) {
          if (modules.data[y * modules.size + x]) context.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale)
        }
      }
    } catch {
      setFailed(true)
    }
  }, [url])

  if (failed) return <p role="status">QR code unavailable. Copy the link and open it on the other phone.</p>
  return <>
    <p>Scan with the other phone’s camera, then open the link.</p>
    <canvas role="img" aria-label="Pairing QR code" ref={canvas}/>
  </>
}

function secondsLeft(expiresAt: number) {
  return Number.isFinite(expiresAt) ? Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)) : 0
}

function Invitation({url, expiresAt, byLink, onExpire}: Invite) {
  const [left, setLeft] = useState(() => secondsLeft(expiresAt))
  const [share, setShare] = useState<'ready'|'sharing'|'failed'>('ready')
  const notified = useRef(false)
  const expire = useEffectEvent(onExpire)

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    function update() {
      clearTimeout(timer)
      const seconds = secondsLeft(expiresAt)
      setLeft(seconds)
      if (seconds > 0) {
        timer = setTimeout(update, Math.max(1, expiresAt - Date.now() - (seconds - 1) * 1000))
      } else if (!notified.current) {
        notified.current = true
        expire()
      }
    }
    update()
    document.addEventListener('visibilitychange', update)
    window.addEventListener('pageshow', update)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('pageshow', update)
    }
  }, [expiresAt])

  async function shareLink() {
    if (!secondsLeft(expiresAt)) return
    setShare('sharing')
    try {
      await navigator.share({title:'Focal camera remote',url})
      setShare('ready')
    } catch (error) {
      setShare(error instanceof DOMException && error.name==='AbortError'?'ready':'failed')
    }
  }

  if (!left) return <p role="status">Pairing link expired.</p>
  const minutes = Math.floor(left / 60)
  const seconds = String(left % 60).padStart(2, '0')
  const timer = <span role="timer"><Clock3 size={16} aria-hidden="true"/>Expires in {minutes}:{seconds}</span>
  if (byLink) return <div className="pair-code pair-link">
    <p>Send this two-minute link privately to one person you trust, then return here.</p>
    {timer}
    <div className="pair-send">
      {typeof navigator.share==='function' &&
        <button className="rc-main" disabled={share==='sharing'} onClick={shareLink}><Share2/>Share link</button>}
      <CopyButton text={url} label="Copy link"/>
    </div>
    {share==='failed' && <p role="status">Couldn’t share. Copy the link and send it in a private message.</p>}
    <p>Ask them to open the link, tap <strong>Connect to camera</strong> and send you their six-digit code.</p>
    <p className="pair-privacy">You can switch apps to message them. Your camera stays off until you approve.</p>
  </div>
  return <div className="pair-code">
    <Code url={url}/>
    <div className="pair-actions">
      {timer}
      <CopyButton text={url} label="Copy link"/>
    </div>
    <p className="pair-privacy">Keep this link private. Switching apps closes the camera. Use the QR code or a shared clipboard.</p>
  </div>
}

export default function PairCode(props: Invite) {
  if (!readPairLink(props.url)) return <p role="alert">Couldn’t create a pairing link. Please start again.</p>
  return <Invitation key={props.url} {...props}/>
}
