import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { AiConnect, answeringState, type ConnectionState } from '@tensorpass/aiconnect'
import { AiChatPanel, AiConnectProvider, useAiConnect, type AiModuleHandle, type ChatTurn } from '@tensorpass/aiconnect-react'
import '@tensorpass/aiconnect-react/styles.css'
import { reportFailure } from './monitoring.ts'
import { chatResults } from './chatResults.ts'
import { areaForGuide, matchArea } from './diagnosis.ts'
import { toolsForStep } from './stepTool.ts'
import { promptPolicy } from './promptPolicy.ts'
import type { Progress } from './walkthrough.ts'

const client = new AiConnect({
  siteKey: import.meta.env.VITE_TENSORPASS_SITE_KEY,
  openRouterModel: 'openrouter/free',
})
const system = `You help owners of the fictional Focal compact camera.
These guides are for the Focal demo only. When asked about a real camera model, explain the difference and refer to its manufacturer's manual.
For lost photos or a card asking to be formatted, tell the visitor to stop using that card. Never suggest formatting to recover photos.
If a charge lamp flashes, advise disconnecting the cable and consulting the manufacturer's instructions.
The Camera remote is a real web feature for two phones. For phone remote controls or framing advice, use search_guides with "remote shutter" and base advice on its framing notes. You cannot see video, access a pairing code, or operate either device. Never ask for the pairing link or code.
For an AI camera director request with brightness measurements, use the supplied numeric measurements and the remote guide. Suggest two small adjustments the photographer can try now. Relate one to the measured light and one to framing. A detail center indicates contrast, not a recognized subject. Never claim you saw a photo. No troubleshooting flow is needed for this request.
For a new problem with phone connection, photo quality, battery or memory cards, call troubleshoot with the matching area.
Ask its question once and stop. The page draws the returned choices as buttons. Do not list the choices yourself.
For questions about the current step, call current_step when available. It provides the exact instruction and a practical hint.
Explain what to look for and how to tell the step worked. Never claim to see the camera or change its settings.
For other instructions call search_guides with the guide title or keywords.
Use only information in the returned guides. If they don't cover the question, say so. Keep the reply specific to the current step.
Preserve important precautions. Never advise formatting a card without verified backups. Never invent settings, URLs, contacts or features.
The page adds links to retrieved guides below your reply.`
const suggestions = [
  'My camera won’t connect to my phone.',
  'How do I pair my camera with my phone?',
  'How can I save a film recipe?',
  'Why are my photos blurry?',
]

function sources(turn: ChatTurn, close: () => void) {
  const {topics, guides} = chatResults(turn)
  if (!topics.length && !guides.length) return null
  return <>
    {topics.map(area => <div key={area.id} className="chat-paths" role="group" aria-label={area.question}>
      {(topics.length > 1 || !turn.answer.trim()) && <strong>{area.question}</strong>}
      {area.options.map(option => <button key={option.guide} type="button" onClick={() => {
        close()
        location.hash = 'troubleshoot/' + option.guide
      }}>{option.label}<ChevronRight size={18} aria-hidden="true"/></button>)}
    </div>)}
    {!!guides.length && <div className="sources" role="group" aria-label="Guides retrieved">
      <strong>Guides retrieved</strong>
      {guides.map(a => <a key={a.id} href={'#guide/' + a.id} onClick={close}>{a.title}</a>)}
    </div>}
  </>
}

// The SDK owns pending questions, retry and sign-in. Keep the local path available at every stage.
function accountHint(state: ConnectionState) {
  if (answeringState(state)) return 'Check AI answers against the guides.'
  switch (state.status) {
    case 'checking': return 'Checking your AI connection…'
    case 'signingIn': return 'Waiting for sign-in…'
    case 'connecting': return 'Connecting to AI Wallet…'
    case 'error': return 'AI connection unavailable.'
    case 'disconnected': return 'Connect AI Wallet to continue.'
    default: return 'Connect your AI account to ask a question.'
  }
}

function ChatHelp({question, close}: {question?: string, close: () => void}) {
  const {state} = useAiConnect()
  useEffect(() => {
    if (state.status === 'error') reportFailure('connection')
  }, [state.status])
  const [route, id] = location.hash.split('/')
  if (route==='#remote' || location.pathname==='/remote') return <div className="chat-help">
    <span role="status">{accountHint(state)}</span>{' '}
    <button onClick={close}>Back to camera</button>
  </div>
  const inSteps = route === '#troubleshoot' && areaForGuide(id)
  const area = question && matchArea(question)
  const href = inSteps ? '#troubleshoot/' + id : area ? '#troubleshoot/' + area : '#troubleshoot'
  return <div className="chat-help">
    <span role="status">{accountHint(state)}</span>{' '}
    <a href={href} onClick={close}>{inSteps ? 'Back to steps' : 'Troubleshoot without AI'}</a>
  </div>
}

export interface Request { question?: string, step?: Progress }

type Props = {request: Request | null, close: () => void}

export default function Assistant(props: Props) {
  return <AiConnectProvider client={client} locale="en"><Panel {...props}/></AiConnectProvider>
}

function ReviewQuestion({question, send, close}: {question: string, send: () => void, close: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  return <dialog ref={dialog} className="review-question" aria-labelledby="review-title" onCancel={close}>
    <h2 id="review-title">Ask TensorPass</h2>
    <p className="question-text">{question}</p>
    <p>Sending this question uses one free answer. TensorPass can read the relevant Focal guide.</p>
    <div><button onClick={close}>Cancel</button><button className="ask" onClick={send}>Send question</button></div>
  </dialog>
}

function Panel({request, close}: Props) {
  const {state} = useAiConnect()
  const [approved, setApproved] = useState<Request | null>(null)
  const sent = useRef<Request | null>(null)
  const policy = promptPolicy(state, request?.question)
  const waiting = policy === 'wait'
  const review = policy === 'review' && approved !== request && sent.current !== request
  const tools = useMemo(() => toolsForStep(request?.step), [request?.step])
  const panel = useRef<AiModuleHandle>(null)
  // The SDK moves focus into the panel on its first closed-to-open transition.
  const [mounted, setMounted] = useState(false)
  useEffect(() => { setMounted(true) }, [])
  useEffect(() => {
    if (!mounted || !request?.question || waiting || review || sent.current === request) return
    sent.current = request
    panel.current?.ask(request.question)
  }, [mounted, request, waiting, review])
  return <>
    {waiting && <div role="status" className="loading">Checking AI access…<button onClick={close}>Cancel</button></div>}
    {review && request?.question && <ReviewQuestion question={request.question} close={close} send={() => setApproved(request)}/>}
    <AiChatPanel ref={panel} hideLauncher open={mounted && !!request && !waiting && !review} onOpenChange={open => { if (!open) close() }}
      className="focal-chat" title="Ask AI" intro="What would you like to do with your Focal?"
      system={system} tools={tools} toolLabels={{current_step: 'Review current step', search_guides: 'Search Focal guides', troubleshoot: 'Guided troubleshooting'}}
      suggestions={suggestions} placeholder="Ask about your camera…"
      renderToolResults={turn => sources(turn, close)}
      footer={<ChatHelp question={request?.question} close={close}/>} />
  </>
}
