import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { duration, useSession, type Block, type Session, type View } from '../claude/session'
import { Icon, StatusIcon, type IconName } from './icons'

/** 一來一回：使用者說的話、中間做的事、做完了沒 */
type Turn = { id: number; prompt: string; items: Block[]; seconds: number | null }

function toTurns(blocks: readonly Block[]): Turn[] {
  const turns: Turn[] = []
  for (const b of blocks) {
    if (b.kind === 'user') turns.push({ id: b.id, prompt: b.text, items: [], seconds: null })
    else if (turns.length > 0 && b.kind === 'end') turns[turns.length - 1].seconds = b.seconds
    else turns.at(-1)?.items.push(b)
  }
  return turns
}

/** Orca 自己的對話畫面，跟終端機看的是同一種工作階段 */
export default function Chat({ session, model }: { session: Session; model: string }) {
  const view = useSession(session)
  const turns = useMemo(() => toTurns(view.blocks), [view.blocks])
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  useLayoutEffect(() => {
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight
  })

  return (
    <div className="or-chat">
      <div
        ref={box}
        className="or-talk"
        onScroll={(e) => {
          const el = e.currentTarget
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
        }}
      >
        {turns.map((t, i) => (
          <TurnView key={t.id} turn={t} busy={i === turns.length - 1 ? view.busy : null} />
        ))}
        {view.ask && (
          <div className="or-ask">
            <p>
              要執行 <code>{view.ask.command}</code> 嗎？
            </p>
            <button type="button" onClick={() => session.answer(false)}>
              Deny
            </button>
            <button type="button" className="main" onClick={() => session.answer(true)}>
              Allow
            </button>
          </div>
        )}
        {view.queued.map((text, i) => (
          <p key={i} className="or-mine queued">
            {text}
          </p>
        ))}
      </div>
      <Composer session={session} view={view} model={model} />
    </div>
  )
}

function TurnView({ turn, busy }: { turn: Turn; busy: View['busy'] }) {
  const [open, setOpen] = useState(false)
  // 做完之後只留結論，過程收起來
  const last = turn.items.findLastIndex((b) => b.kind !== 'say')
  const steps = busy ? turn.items : turn.items.slice(0, last + 1)
  const answer = busy ? [] : turn.items.slice(last + 1)
  return (
    <article>
      <p className="or-mine">{turn.prompt}</p>
      {busy ? (
        <Working since={busy.since} />
      ) : (
        <button type="button" className="or-worked" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          Worked for {duration(turn.seconds ?? 1)}
          <Icon name={open ? 'down' : 'next'} size={14} />
        </button>
      )}
      {(busy || open) && steps.map((b) => <Item key={b.id} block={b} />)}
      {answer.map((b) => (
        <Item key={b.id} block={b} />
      ))}
      {busy && (
        <p className="or-step now">
          <StatusIcon status="busy" />
          {busy.thinking ? 'Thinking…' : 'Working…'}
        </p>
      )}
    </article>
  )
}

function Working({ since }: { since: number }) {
  const [now, setNow] = useState(since)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(timer)
  }, [])
  return <p className="or-worked">Working for {duration((now - since) / 1000)}</p>
}

function Item({ block: b }: { block: Block }) {
  if (b.kind === 'say') return b.text.split(/\n+/).map((line, i) => <p key={i}>{line.split(/`([^`]+)`/).map((part, k) => (k % 2 ? <code key={k}>{part}</code> : part))}</p>)
  if (b.kind === 'note') return <pre className="or-note">{b.lines.join('\n')}</pre>
  if (b.kind === 'look')
    return (
      <>
        {b.find.map((text) => (
          <Step key={`find ${text}`} icon="search" verb="Searched" what={text} />
        ))}
        {b.read.map((path, i) => (
          <Step key={path} icon="book" verb={b.state === 'run' && i === b.read.length - 1 ? 'Reading' : 'Read'} what={path} />
        ))}
      </>
    )
  if (b.kind === 'bash') return <Step icon="terminal" verb={b.state === 'run' ? 'Running' : b.state === 'bad' ? 'Failed' : 'Ran'} what={b.command} bad={b.state === 'bad'} />
  if (b.kind === 'edit' || b.kind === 'write') return <Step icon="pencil" verb={b.kind === 'edit' ? 'Edited' : 'Created'} what={b.path} />
  return null
}
const Step = ({ icon, verb, what, bad }: { icon: IconName; verb: string; what: string; bad?: boolean }) => (
  <p className={`or-step${bad ? ' bad' : ''}`}>
    <Icon name={icon} size={14} />
    <span>{verb}</span>
    <code>{what}</code>
  </p>
)

function Composer({ session, view, model }: { session: Session; view: View; model: string }) {
  const stop = view.busy !== null && !view.draft
  return (
    <form
      className="or-composer"
      onSubmit={(e) => {
        e.preventDefault()
        if (view.draft.trim()) session.submit(view.draft)
      }}
    >
      <textarea
        rows={2}
        value={view.draft}
        placeholder="Ask anything, @ to mention files, / for commands"
        aria-label="打字給假的代理"
        onChange={(e) => session.type(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
          e.preventDefault()
          if (view.draft.trim()) session.submit(view.draft)
        }}
      />
      <div>
        <span aria-hidden="true">
          <Icon name="plus" />
        </span>
        <span className="or-access" aria-hidden="true">
          <Icon name="shield" size={15} />
          Full access
          <Icon name="down" size={12} />
        </span>
        <span className="or-model" aria-hidden="true">
          {model}
          <Icon name="down" size={12} />
        </span>
        <span aria-hidden="true">
          <Icon name="mic" />
        </span>
        {stop ? (
          <button type="button" className="or-send" aria-label="停下來" onClick={session.interrupt}>
            <i />
          </button>
        ) : (
          <button type="submit" className="or-send" aria-label="送出" disabled={!view.draft.trim()}>
            <Icon name="up" />
          </button>
        )}
      </div>
    </form>
  )
}
