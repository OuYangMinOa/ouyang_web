import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { loadFont } from '../../kit/canvas'
import { cells } from '../cells'
import { CodeLine } from '../CodeLine'
import { changedRanges, type DiffRow } from '../code'
import { Corner, Glyph, Mascot, Spark, Spinner } from './glyphs'
import { COMMANDS } from './script'
import { duration, useSession, type Block, type Mode, type Session, type View } from './session'
import './claude.css'

type Props = {
  session: Session
  cwd: string
  /** 一打開就可以直接打字；同時有好幾個終端機時只有一個要開 */
  autoFocus?: boolean
  /** 使用者打了 /exit */
  onExit: () => void
}

/** Claude Code 的畫面：上面是對話，輸入框緊接在最後一行下面 */
export default function Terminal({ session, cwd, autoFocus = false, onExit }: Props) {
  const view = useSession(session)
  const box = useRef<HTMLDivElement>(null)
  /** 使用者往上捲去看前面的時候，新的字不要把畫面拉走 */
  const stick = useRef(true)

  useEffect(() => {
    // 網站平常只用到一般粗細，粗體要另外載，不然瀏覽器會自己描粗，字糊成一團
    void loadFont("700 14px 'JetBrains Mono'", 'Bash', 'JetBrains+Mono:wght@700')
  }, [])
  useLayoutEffect(() => {
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight
  })
  useEffect(() => {
    const el = box.current
    if (!el) return
    const watch = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight
    })
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  return (
    <div
      ref={box}
      className="cl-term"
      onScroll={(e) => {
        const el = e.currentTarget
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
      }}
      onClick={(e) => {
        // 手機上點到輸入框才叫出鍵盤；滑鼠點哪裡都可以，但是正在選字的話不要打斷
        const touch = (e.nativeEvent as unknown as PointerEvent).pointerType === 'touch'
        if (!touch && getSelection()?.isCollapsed) e.currentTarget.querySelector('textarea')?.focus({ preventScroll: true })
      }}
    >
      <header className="cl-welcome">
        <Mascot />
        <p>
          <b>Claude Code</b> <span className="dim">v2.1.355</span>
        </p>
        <p className="dim">Opus 5.6 · Claude Max</p>
        <p className="dim">{cells(cwd)}</p>
      </header>
      {view.blocks.map((b) => (
        <BlockView key={b.id} block={b} />
      ))}
      {view.busy && <Busy busy={view.busy} plan={view.plan} />}
      {view.queued.map((text, i) => (
        <Row key={i} mark={<Glyph name="prompt" />} className="cl-queued">
          {cells(text)}
        </Row>
      ))}
      <Prompt session={session} view={view} autoFocus={autoFocus} onExit={onExit} />
    </div>
  )
}

/** 一行開頭有記號，折行之後對齊記號後面 */
const Row = ({ mark, className = '', children }: { mark: ReactNode; className?: string; children: ReactNode }) => (
  <div className={`cl-row ${className}`}>
    <span className="cl-mark">{mark}</span>
    <div>{children}</div>
  </div>
)
/** 工具做完的結果，掛在 ⎿ 底下 */
const Result = ({ className = '', children }: { className?: string; children: ReactNode }) => (
  <div className={`cl-result ${className}`}>
    <Corner />
    <div>{children}</div>
  </div>
)
const More = ({ lines }: { lines: number }) => (lines > 0 ? <p className="dim">… +{lines} lines (ctrl+o to expand)</p> : null)

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
/** Added 3 lines, removed 1 line */
function changes(rows: readonly DiffRow[]): string {
  const added = rows.filter((r) => r.kind === '+').length
  const removed = rows.filter((r) => r.kind === '-').length
  const parts = [added && `added ${count(added, 'line')}`, removed && `removed ${count(removed, 'line')}`].filter(Boolean).join(', ')
  return parts.charAt(0).toUpperCase() + parts.slice(1)
}

const BlockView = memo(function BlockView({ block: b }: { block: Block }) {
  if (b.kind === 'user')
    return (
      <Row mark={<Glyph name="prompt" />} className="cl-user">
        {cells(b.text)}
      </Row>
    )
  if (b.kind === 'say')
    return (
      <Row mark={<Glyph name="bullet" />}>
        <Prose text={b.text} />
      </Row>
    )
  if (b.kind === 'end')
    return (
      <Row mark={<Spark />} className="dim">
        {b.text}
      </Row>
    )
  if (b.kind === 'note')
    return (
      <Result className="cl-note dim">
        {b.lines.map((line, i) => (
          <p key={i}>{cells(line)}</p>
        ))}
      </Result>
    )
  return (
    <div className={`cl-tool ${b.state}`}>
      {b.kind === 'look' ? (
        <Row mark={<Glyph name="bullet" />}>
          <span className={b.state === 'run' ? undefined : 'dim'}>{looked(b.find.length, b.read.length, b.state === 'run')}</span> <span className="dim">(ctrl+o to expand)</span>
        </Row>
      ) : (
        <Row mark={<Glyph name="bullet" />}>
          <b>{b.kind === 'bash' ? 'Bash' : b.kind === 'edit' ? 'Update' : 'Write'}</b>({cells(b.kind === 'bash' ? b.command : b.path)})
        </Row>
      )}
      {b.kind === 'look' && b.state === 'run' && b.now && <Result className="dim">{cells(b.now)}</Result>}
      {b.kind === 'bash' &&
        (b.lines.length === 0 ? (
          b.state === 'run' && (
            <Result className="dim">
              <Running since={b.since} />
            </Result>
          )
        ) : (
          <Result className={b.state === 'bad' ? 'cl-bad' : ''}>
            {b.state === 'bad' && <p>Error: Exit code 1</p>}
            {b.lines.map((line, i) => (
              <p key={i} className={line === '(No output)' ? 'dim' : undefined}>
                {cells(line)}
              </p>
            ))}
            <More lines={b.more} />
          </Result>
        ))}
      {b.kind === 'edit' && (
        <Result>
          <p>{changes(b.rows)}</p>
          <Diff rows={b.rows} />
        </Result>
      )}
      {b.kind === 'write' && (
        <Result>
          <p>
            Wrote <b>{b.total}</b> lines to <b>{cells(b.path)}</b>
          </p>
          <Diff rows={b.rows} plain />
          <More lines={b.total - b.rows.length} />
        </Result>
      )}
    </div>
  )
})

/** Searched for 2 patterns, read 3 files */
function looked(find: number, read: number, busy: boolean): string {
  const parts = [find && `${busy ? 'searching' : 'searched'} for ${count(find, 'pattern')}`, read && `${busy ? 'reading' : 'read'} ${count(read, 'file')}`].filter(Boolean).join(', ')
  return parts.charAt(0).toUpperCase() + parts.slice(1) + (busy ? '…' : '')
}

/** 說的話：`反引號` 裡的換顏色 */
function Prose({ text }: { text: string }) {
  return text.split('\n').map((line, i) => (
    <p key={i}>{line ? line.split(/`([^`]+)`/).map((part, k) => (k % 2 ? <code key={k}>{cells(part)}</code> : <span key={k}>{cells(part)}</span>)) : '\u00a0'}</p>
  ))
}

/** plain：新檔案，全部都是新的就不用標 */
function Diff({ rows, plain = false }: { rows: readonly DiffRow[]; plain?: boolean }) {
  const marks = useMemo(() => (plain ? [] : changedRanges(rows)), [rows, plain])
  return (
    <div className="cl-diff">
      {rows.map((r, i) => (
        <div key={i} className={plain || r.kind === ' ' ? undefined : r.kind === '+' ? 'add' : 'del'}>
          <span>{r.no}</span>
          <span>{plain ? ' ' : r.kind}</span>
          <code>
            <CodeLine text={r.text} mark={marks[i]} />
          </code>
        </div>
      ))}
    </div>
  )
}

/** 從 since 到現在幾秒，每隔 every 毫秒更新 */
function useSince(since: number, every: number): number {
  const [now, setNow] = useState(since)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every)
    return () => clearInterval(timer)
  }, [every])
  return Math.max(0, now - since) / 1000
}
function Running({ since }: { since: number }) {
  const t = useSince(since, 1000)
  return `Running…${t >= 2 ? ` (${duration(t)})` : ''}`
}

function Busy({ busy, plan }: { busy: NonNullable<View['busy']>; plan: View['plan'] }) {
  const t = useSince(busy.since, 250)
  const tokens = Math.round(busy.rate * t)
  return (
    <div className="cl-busy">
      <Row mark={<Spinner />}>
        <span className="cl-verb">{busy.verb}…</span>{' '}
        <span className="dim">
          ({duration(t)}
          {tokens > 0 && ` · ↓ ${tokens < 1000 ? tokens : `${(tokens / 1000).toFixed(1)}k`} tokens`}
          {busy.thinking && ' · thinking'})
        </span>
      </Row>
      {plan.length > 0 && (
        <Result>
          <ul>
            {plan.map((p) => (
              <li key={p.text} className={p.state}>
                <Glyph name={p.state} />
                <span>{cells(p.text)}</span>
              </li>
            ))}
          </ul>
        </Result>
      )}
    </div>
  )
}

const MODE_TEXT: Record<Mode, string> = { edit: 'accept edits on', plan: 'plan mode on', bypass: 'bypass permissions on', ask: '? for shortcuts' }

/** 輸入框，或是要使用者准許的問題。真的輸入框是一個看不見的 textarea，蓋在畫出來的字上面，中文輸入法也能用 */
function Prompt({ session, view, autoFocus, onExit }: { session: Session; view: View; autoFocus: boolean; onExit: () => void }) {
  const input = useRef<HTMLTextAreaElement>(null)
  /** 使用者自己打的字和游標在哪；程式幫忙打的時候游標永遠在最後 */
  const [typed, setTyped] = useState({ text: '', at: 0 })
  const [picked, setPicked] = useState(0)
  const { draft, ask } = view
  const menu = !ask && draft.startsWith('/') && !/\s/.test(draft) ? COMMANDS.filter((c) => c.name.startsWith(draft.toLowerCase())) : []
  const choice = Math.min(picked, Math.max(0, (ask ? 3 : menu.length) - 1))

  useEffect(() => {
    if (!autoFocus) return
    // 外層的全螢幕框打開時會先把焦點搶走，等它搶完再拿回來。觸控裝置不搶，不然鍵盤會自己跳出來
    const timer = setTimeout(() => {
      if (matchMedia('(hover: hover)').matches) input.current?.focus({ preventScroll: true })
    })
    // 焦點跑到別的地方也可以直接打字
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && !(document.activeElement as HTMLElement | null)?.closest('textarea, input, button')) input.current?.focus({ preventScroll: true })
    }
    window.addEventListener('keydown', onKey)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('keydown', onKey)
    }
  }, [autoFocus])

  function send(text: string) {
    setPicked(0)
    if (text.trim() === '/exit') onExit()
    else session.submit(text)
  }
  function reply(index: number) {
    setPicked(0)
    session.answer(index < 2)
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    // 輸入法還在選字，按鍵是給它的
    if (e.nativeEvent.isComposing) return
    const move = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    const handled = () => {
      if (ask) {
        const n = ['1', '2', '3'].indexOf(e.key)
        if (n >= 0) reply(n)
        else if (e.key === 'Enter') reply(choice)
        else if (move) setPicked((choice + move + 3) % 3)
        // 問題還沒回答之前不能打字，但是 Esc 之類的照常
        return e.key.length === 1 || e.key === 'Enter' || move !== 0
      }
      if (e.key === 'Tab' && e.shiftKey) session.nextMode()
      else if (menu.length > 0 && move) setPicked((choice + move + menu.length) % menu.length)
      else if (menu.length > 0 && (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey))) {
        if (e.key === 'Tab') session.type(menu[choice].name)
        else send(menu[choice].name)
      } else if (e.key === 'Enter' && !e.shiftKey) send(draft)
      else if (e.key === 'Tab' && !draft && view.hint) session.type(view.hint)
      else if (e.key === 'ArrowUp' && !draft) session.recall()
      else if (e.key === 'c' && e.ctrlKey && getSelection()?.isCollapsed) {
        if (draft) session.type('')
        else return session.interrupt()
      } else return false
      return true
    }
    if (handled()) e.preventDefault()
  }

  const at = typed.text === draft ? typed.at : draft.length
  const follow = (el: HTMLTextAreaElement) => setTyped({ text: el.value, at: el.selectionStart })
  return (
    <div className={`cl-prompt${ask ? ' asking' : ''}`}>
      <div className="cl-input">
        <textarea
          ref={input}
          rows={1}
          value={draft}
          aria-label={ask ? '按 1、2、3 回答' : '打字給假的 Claude'}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          onChange={(e) => {
            setPicked(0)
            follow(e.currentTarget)
            if (!ask) session.type(e.currentTarget.value)
          }}
          onSelect={(e) => follow(e.currentTarget)}
          onKeyDown={onKeyDown}
        />
        {ask ? (
          <Ask {...ask} picked={choice} onPick={reply} />
        ) : (
          <Row mark={<Glyph name="prompt" />}>
            {draft ? (
              <>
                {cells(draft.slice(0, at))}
                <span className="cl-caret">{cells(/^[^\n]/u.exec(draft.slice(at))?.[0] ?? ' ')}</span>
                {cells(draft.slice(at).replace(/^[^\n]/u, ''))}
              </>
            ) : (
              <span className="dim">
                <span className="cl-caret">{cells(view.hint.slice(0, 1) || ' ')}</span>
                {cells(view.hint.slice(1))}
              </span>
            )}
          </Row>
        )}
      </div>
      {menu.length > 0 ? (
        <ul className="cl-menu">
          {menu.map((c, i) => (
            <li key={c.name}>
              <button type="button" tabIndex={-1} data-on={i === choice || undefined} onPointerDown={(e) => e.preventDefault()} onClick={() => send(c.name)}>
                <span>{c.name}</span>
                <span>{cells(c.hint)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        !ask && (
          <div className="cl-foot">
            <button type="button" tabIndex={-1} className={`cl-mode ${view.mode}`} onPointerDown={(e) => e.preventDefault()} onClick={session.nextMode}>
              {view.mode !== 'ask' && <Glyph name={view.mode === 'plan' ? 'plan' : 'auto'} />}
              {MODE_TEXT[view.mode]} {view.mode !== 'ask' && <span className="dim">(shift+tab to cycle)</span>}
            </button>
            <span className="dim">{view.queued.length > 0 ? 'Press up to edit queued messages' : view.room < 30 ? `Context left until auto-compact: ${view.room}%` : ''}</span>
          </div>
        )
      )}
    </div>
  )
}

function Ask({ command, why, picked, onPick }: { command: string; why: string; picked: number; onPick: (index: number) => void }) {
  return (
    <div className="cl-ask">
      <b>Bash command</b>
      <p className="cl-ask-what">
        {command}
        <br />
        <span className="dim">{cells(why)}</span>
      </p>
      <p>Do you want to proceed?</p>
      <ol>
        {['Yes', `Yes, and don’t ask again for: ${command.split(' ')[0]} *`, 'No'].map((text, i) => (
          <li key={text}>
            <button type="button" tabIndex={-1} data-on={i === picked || undefined} onPointerDown={(e) => e.preventDefault()} onClick={() => onPick(i)}>
              <span className="cl-mark">{i === picked && <Glyph name="prompt" />}</span>
              <span className="dim">{i + 1}.</span> {text}
            </button>
          </li>
        ))}
      </ol>
      <p className="dim cl-ask-foot">Enter to confirm · ↑/↓ to move</p>
    </div>
  )
}
