import {useRef, useState} from 'react'
import {X} from 'lucide-react'
import {browserOptOut, optedOut, setOptOut} from './monitoring.ts'

export default function Privacy() {
  const dialog = useRef<HTMLDialogElement>(null)
  const [off, setOff] = useState(optedOut)
  const [message, setMessage] = useState('')
  return <>
    <button className="privacy-link" onClick={() => dialog.current?.showModal()}>Privacy</button>
    <dialog className="privacy" aria-labelledby="privacy-heading" ref={dialog}>
      <button onClick={() => dialog.current?.close()} aria-label="Close privacy details"><X/></button>
      <h2 id="privacy-heading">Your data in Focal</h2>
      <h3>On this device</h3>
      <p>Search runs in your browser. This tab remembers your progress. Saved articles and offline guides can stay on this device. Copying or downloading a summary doesn’t open a support ticket.</p>
      <h3>Camera remote</h3>
      <p>Only the camera phone requests access. After approval, the controller receives live video without sound over WebRTC. Cloudflare helps establish a path and may relay encrypted video and controls when the phones cannot connect directly. It receives network addresses and traffic metadata. The paired device can see your network address and could record its screen.</p>
      <p>Focal exchanges encrypted connection details for up to two minutes. The server issues temporary relay credentials and briefly keeps hashed network addresses to limit requests. The invitation key stays in the link fragment. Keep the link private.</p>
      <p>Both phones see the timer and temporary drawings. Marks stay out of captures. Command reads your text locally and waits for you to tap Run command before acting.</p>
      <p>Files stay on the camera phone unless you choose to share a photo. The controller can request an original or accept an offer from the camera owner. The encrypted transfer preserves the JPEG and any metadata it contains. Save files on each device before leaving.</p>
      <h3>When you ask AI</h3>
      <p>Director measures the preview on your device. Choosing Ask AI director shares the scene and numerical measurements as text through AI Connect. Your photos and video stay out of the request.</p>
      <p>AI Connect sends your question and requested guide excerpts to your AI provider. Chat history may stay in this tab. Avoid personal information and sign out on shared devices.</p>
      {import.meta.env.VITE_TENSORPASS_SITE_KEY && <p>TensorPass handles guest answers and checks your browser to enforce usage limits. AI Connect also tells TensorPass when it loads and when an account connects.</p>}
      <h3>Visits and errors</h3>
      <p>Focal uses Vercel to count visits to the home, article and troubleshooting screens and record error categories. These reports exclude search terms, chat text and sign-in details.</p>
      {browserOptOut() ? <p>Your browser’s privacy settings turn off these reports.</p> :
        <label><input type="checkbox" checked={off} onChange={e => {
          const value = e.target.checked
          if (!setOptOut(value)) return setMessage('This browser blocks saved preferences. Reports are off.')
          setOff(value)
          setMessage(value ? 'Reports are off.' : 'Reports will resume on your next visit.')
        }}/>Turn off Focal’s visit and error reports</label>}
      <p role="status">{message}</p>
    </dialog>
  </>
}
