import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import type { ChatMessage } from '../lib/types'

interface Props {
  messages: ChatMessage[]
  busy: boolean
  onSend: (message: string) => void
}

const examples = [
  'Order something spicy under ₹300, no peanuts',
  'A light Jain lunch, please',
  'Find a vegetarian dinner under ₹350',
  'Something nice',
]

export default function ChatPanel({ messages, busy, onSend }: Props) {
  const [draft, setDraft] = useState('')
  const transcript = useRef<HTMLDivElement>(null)

  useEffect(() => {
    transcript.current?.scrollTo({ top: transcript.current.scrollHeight, behavior: 'smooth' })
  }, [messages])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const message = draft.trim()
    if (!message || busy) return
    setDraft('')
    onSend(message)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      event.currentTarget.form?.requestSubmit()
    }
  }

  return (
    <section className="chat-card" aria-label="Genie chat">
      <header className="chat-header">
        <div>
          <p className="eyebrow">YOUR FOOD COMPANION</p>
          <h1>What sounds good?</h1>
        </div>
        <div className="secure-pill"><span /> Diet-aware ordering</div>
      </header>

      <div className="transcript" ref={transcript} aria-live="polite">
        {messages.length === 0 && (
          <div className="welcome-message">
            <span className="welcome-spark">✳</span>
            <h2>Hi, I’m Genie.</h2>
            <p>Tell me what you’re craving. I’ll check your profile, find a safe match, and show you the full cart before ordering.</p>
            <div className="quick-prompts">
              {examples.map((example) => (
                <button key={example} type="button" disabled={busy} onClick={() => onSend(example)}>
                  {example}<span aria-hidden="true">↗</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((message) => (
          <article className={`message ${message.role}`} key={message.id}>
            {message.role === 'assistant' && <span className="message-avatar">t</span>}
            <div className="message-bubble">
              <span className="message-author">{message.role === 'assistant' ? 'Genie' : 'You'}</span>
              <p>{message.content}</p>
            </div>
          </article>
        ))}
        {busy && <div className="thinking-indicator"><span /><span /><span /> Checking your options</div>}
      </div>

      <div className="composer-wrap">
        <form className="composer" onSubmit={submit}>
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Tell Genie what you’re craving…"
            aria-label="Message Genie"
            rows={1}
            disabled={busy}
          />
          <button className="send-button" type="submit" disabled={!draft.trim() || busy} aria-label="Send message">
            ↑
          </button>
        </form>
        <p className="composer-hint">Enter to send · Shift + Enter for a new line · Genie always asks before ordering</p>
      </div>
    </section>
  )
}
