import { useEffect, useState, type CSSProperties, type FormEvent } from 'react'
import { api, errorMessage } from '../../api'
import { SECTIONS } from '../homeContent'
import Section from './Section'

type Message = { id: number; content: string; created_at: string }

/** 便條紙的傾斜角度由 id 決定，重新整理也不會變 */
function noteTilt(id: number) {
  return `${(((id * 37) % 9) - 4) * 0.5}deg`
}

/** 留言牆：不用登入，便條紙貼在牆上 */
export default function Guestbook() {
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [fresh, setFresh] = useState<number | null>(null)

  useEffect(() => {
    api<Message[]>('/messages').then(setMessages).catch((e) => setError(errorMessage(e)))
  }, [])

  async function submit(e: FormEvent) {
    e.preventDefault()
    try {
      const created = await api<Message>('/messages', {
        method: 'POST',
        body: JSON.stringify({ content: draft }),
      })
      setMessages((prev) => [created, ...prev])
      setFresh(created.id)
      setDraft('')
      setError(null)
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  return (
    <Section id="guestbook" title={SECTIONS.guestbook.title} note={SECTIONS.guestbook.note}>
      <form className="note-form" onSubmit={submit}>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="寫點什麼…"
          maxLength={500}
          aria-label="留言內容"
        />
        <button type="submit" disabled={!draft.trim()}>
          貼上去
        </button>
      </form>
      {error && <p className="error">{error}</p>}
      {messages.length === 0 && !error && <p className="muted notes-empty">還沒有人留言，來當第一個。</p>}
      <ul className="notes">
        {messages.map((m) => (
          <li
            key={m.id}
            className={`note ${m.id === fresh ? 'fresh' : ''}`}
            style={{ '--tilt': noteTilt(m.id) } as CSSProperties}
          >
            <p>{m.content}</p>
            <time dateTime={m.created_at}>{new Date(m.created_at).toLocaleDateString('zh-TW', { dateStyle: 'long' })}</time>
          </li>
        ))}
      </ul>
    </Section>
  )
}
