/**
 * 桌邊的聊天。平常只有新說的話在左下角飄過幾秒，拼圖不會被擋住；打開才是整段記錄和輸入框。
 * 名字的標籤跟桌上那個人滑鼠的名牌同一個顏色，一看就知道是哪一隻在說話。
 */

import { memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { MAX_CHAT } from '../shared/useParty'
import { Glyph } from './Glyph'
import type { ChatLine } from './stage'

/** 飄過的話留多久；跟 `jigsaw.css` 的 `jg-float` 一樣 */
const FLOAT_MS = 9000
const FLOATS = 5
/** 同一個人連著說，隔這麼久（秒）才再寫一次名字 */
const PAUSE = 300

const onVisible = (listener: () => void) => {
  document.addEventListener('visibilitychange', listener)
  return () => document.removeEventListener('visibilitychange', listener)
}

export const Chat = memo(function Chat({
  lines,
  open,
  onClose,
  onSay,
  onHeard,
}: {
  lines: ChatLine[]
  open: boolean
  onClose: () => void
  /** 說出去了就回傳 true */
  onSay: (text: string) => boolean
  /** 看到哪裡了（Unix 秒） */
  onHeard: (at: number) => void
}) {
  /** 飄過的、打開看過的到第幾句 */
  const [seen, setSeen] = useState(0)
  const visible = useSyncExternalStore(onVisible, () => !document.hidden)
  const timers = useRef(new Set<number>())
  const last = lines.at(-1)

  useEffect(() => {
    const all = timers.current
    return () => all.forEach(clearTimeout)
  }, [])

  // 切到別的分頁時說的話，回來才開始飄
  useEffect(() => {
    if (!last || !visible) return
    onHeard(last.at)
    const timer = window.setTimeout(
      () => {
        timers.current.delete(timer)
        setSeen((n) => Math.max(n, last.n))
      },
      open ? 0 : FLOAT_MS,
    )
    timers.current.add(timer)
  }, [last, open, visible, onHeard])

  if (open) return <Panel lines={lines} onClose={onClose} onSay={onSay} />
  return (
    <ol className="jg-floats" aria-live="polite" aria-label="剛說的話">
      {visible &&
        lines
          .filter((line) => line.n > seen)
          .slice(-FLOATS)
          .map((line) => (
            <li key={line.n}>
              <Who line={line} />
              {line.text}
            </li>
          ))}
    </ol>
  )
})

function Who({ line }: { line: ChatLine }) {
  return (
    <b className="jg-who" style={{ background: `var(--lot-${line.color + 1})` }}>
      {line.name}
    </b>
  )
}

function Panel({ lines, onClose, onSay }: { lines: ChatLine[]; onClose: () => void; onSay: (text: string) => boolean }) {
  const [draft, setDraft] = useState('')
  const box = useRef<HTMLElement>(null)
  const log = useRef<HTMLOListElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const stick = useRef(true)

  // 在最底下時才自動捲到最新，往上翻舊的時候不打擾
  useLayoutEffect(() => {
    const el = log.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [lines])

  // 手機上自己跳出鍵盤很煩，讓使用者點
  useEffect(() => {
    if (matchMedia('(pointer: fine)').matches) input.current?.focus()
  }, [])

  // 手機的鍵盤是蓋上來的，畫面不會自己變矮：整塊移到鍵盤上面，輸入框才看得到
  useEffect(() => {
    const view = window.visualViewport
    if (!view) return
    const fit = () => {
      const el = box.current
      if (!el) return
      const under = window.innerHeight - view.height - view.offsetTop
      el.toggleAttribute('data-typing', under > 80 && view.scale < 1.05)
      el.style.setProperty('--under', `${Math.max(0, under)}px`)
      el.style.setProperty('--room', `${view.height}px`)
      if (log.current && stick.current) log.current.scrollTop = log.current.scrollHeight
    }
    fit()
    view.addEventListener('resize', fit)
    view.addEventListener('scroll', fit)
    return () => {
      view.removeEventListener('resize', fit)
      view.removeEventListener('scroll', fit)
    }
  }, [])

  function submit(e: FormEvent) {
    e.preventDefault()
    // 貼上的文字可能夾著換行、控制字元
    const text = draft.replace(/\p{Cc}+/gu, ' ').trim()
    if (!text) return
    stick.current = true
    if (onSay(text)) setDraft('')
  }

  return (
    <section
      className="jg-chat"
      ref={box}
      aria-label="聊天"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) onClose()
      }}
    >
      <header>
        <h2>聊天</h2>
        <button type="button" className="jg-icon" aria-label="收起聊天" title="收起聊天（Esc）" onClick={onClose}>
          <Glyph name="close" />
        </button>
      </header>
      <ol
        ref={log}
        aria-live="polite"
        // 用鍵盤也要能往上翻
        tabIndex={0}
        aria-label="說過的話"
        onScroll={(e) => {
          const el = e.currentTarget
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
        }}
      >
        {lines.length === 0 && (
          <li className="jg-quiet">
            還沒有人說話。
            <br />
            聊過的會跟著拼圖留著，隔幾天回來也看得到。
          </li>
        )}
        {lines.map((line, i) => (
          <Said key={line.n} line={line} before={lines[i - 1]} />
        ))}
      </ol>
      <form onSubmit={submit}>
        <input
          ref={input}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="說點什麼…"
          maxLength={MAX_CHAT}
          enterKeyHint="send"
          autoComplete="off"
          aria-label="聊天訊息"
        />
        <button type="submit" className="jg-send" aria-label="送出" disabled={!draft.trim()}>
          <Glyph name="send" />
        </button>
      </form>
    </section>
  )
}

const day = (at: number) => new Date(at * 1000).toDateString()
const isToday = (at: number) => day(at) === new Date().toDateString()

/** 哪一天：今天、昨天，再來寫日期 */
function dayName(at: number) {
  if (isToday(at)) return '今天'
  const date = new Date(at * 1000)
  const now = new Date()
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  if (date.toDateString() === yesterday.toDateString()) return '昨天'
  const year = date.getFullYear() === now.getFullYear() ? '' : `${date.getFullYear()} 年 `
  return `${year}${date.getMonth() + 1} 月 ${date.getDate()} 日`
}

/** 一句話；換人說、隔了一陣子才寫名字和時間，換了一天先寫日期 */
const Said = memo(function Said({ line, before }: { line: ChatLine; before: ChatLine | undefined }) {
  const newDay = before ? day(before.at) !== day(line.at) : !isToday(line.at)
  const again = !newDay && before?.name === line.name && before.color === line.color && line.at - before.at < PAUSE
  const time = new Date(line.at * 1000)
  return (
    <>
      {newDay && <li className="jg-day">{dayName(line.at)}</li>}
      <li className={again ? 'again' : undefined}>
        {!again && (
          <span className="jg-by">
            <Who line={line} />
            <time dateTime={time.toISOString()}>{time.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}</time>
          </span>
        )}
        <p>{line.text}</p>
      </li>
    </>
  )
})
