import { useEffect, useState } from 'react'
import { formatDay, fromDay, longLabel, parseDay, today, type Day } from '../../calendar/dates'
import { downloadBlob } from '../image-kit/files'
import { hiss, tone } from '../kit/audio'
import { toIcs } from '../kit/ics'
import { packTexts, unpackTexts } from '../kit/link'
import { Chips, CopyButton } from '../kit/ui'
import './time-capsule.css'

type Letter = { to: string; from: string; text: string; open: Day; sealed: Day }
const readHash = (): Letter | null => {
  const list = location.hash.startsWith('#c=') ? unpackTexts(location.hash.slice(3), 5) : null
  if (!list || !Number.isInteger(Number(list[3])) || !Number.isInteger(Number(list[4]))) return null
  return { to: list[0], from: list[1], text: list[2], open: Number(list[3]), sealed: Number(list[4]) }
}
const linkOf = (l: Letter) => `${location.origin}/tools/time-capsule#c=${packTexts([l.to, l.from, l.text, String(l.open), String(l.sealed)])}`
const label = (day: Day) => `${fromDay(day).year} 年 ${longLabel(day)}`
const MAX = 800

export default function TimeCapsule() {
  const [letter, setLetter] = useState(readHash)
  useEffect(() => {
    const change = () => setLetter(readHash())
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  if (letter)
    return (
      <Capsule
        key={letter.text}
        letter={letter}
        onNew={() => {
          history.replaceState(history.state, '', location.pathname)
          setLetter(null)
        }}
      />
    )
  return <Write />
}

const LATER = [
  { value: '100', label: '一百天後' },
  { value: '365', label: '一年後' },
  { value: '1000', label: '一千天後' },
  { value: '3652', label: '十年後' },
] as const
const ASKS = ['你現在還喜歡喝半糖少冰嗎？', '那件事後來怎麼樣了？', '現在煩惱的事，你還記得嗎？', '你有沒有去成那個地方？', '今天午餐吃了什麼，寫下來，以後會想知道。']

function Write() {
  const now = today()
  const [to, setTo] = useState('一年後的我')
  const [from, setFrom] = useState('現在的我')
  const [text, setText] = useState('')
  const [date, setDate] = useState(formatDay(now + 365))
  const [done, setDone] = useState<Letter | null>(null)
  const open = /^\d{4}-\d\d-\d\d$/.test(date) ? parseDay(date) : NaN
  const valid = text.trim() !== '' && Number.isFinite(open) && open > now
  const change = <T,>(set: (v: T) => void) => (v: T) => {
    set(v)
    setDone(null)
  }
  const link = done ? linkOf(done) : ''

  return (
    <div className="kit">
      <div className="tc-names">
        <label>
          寫給
          <input value={to} maxLength={20} onChange={(e) => change(setTo)(e.target.value)} />
        </label>
        <label>
          誰寫的
          <input value={from} maxLength={20} onChange={(e) => change(setFrom)(e.target.value)} />
        </label>
      </div>
      <label>
        信
        <textarea className="tc-text" rows={8} maxLength={MAX} value={text} placeholder={ASKS.join('\n')} onChange={(e) => change(setText)(e.target.value)} />
        <span className="muted">
          {text.length}／{MAX}
        </span>
      </label>
      <label>
        哪一天才能打開
        <input type="date" value={date} min={formatDay(now + 1)} onChange={(e) => change(setDate)(e.target.value)} />
      </label>
      <Chips label="多久以後" value={LATER.find((l) => open === now + Number(l.value))?.value} options={LATER} onPick={(v) => change(setDate)(formatDay(now + Number(v)))} />
      <button
        type="button"
        disabled={!valid}
        onClick={() => {
          setDone({ to: to.trim() || '你', from: from.trim() || '我', text: text.trim(), open, sealed: now })
          hiss({ freq: 500, to: 200, release: 0.4, volume: 0.25 })
          tone({ freq: 196, to: 98, release: 0.5, volume: 0.25, type: 'triangle', at: 0.15 })
        }}
      >
        封起來
      </button>
      {done && (
        <section className="card tc-sealed" role="status">
          <span aria-hidden="true">🥫</span>
          <h2>封好了，{label(done.open)}才能打開</h2>
          <p>這封信整個放在連結裡，網站沒有留底。連結不見，信就不見了，請把它存到不會不見的地方。</p>
          <div className="kit-actions">
            <CopyButton className="" label="複製膠囊的連結" text={`${done.to}，這裡有一封給你的信，${label(done.open)}才能打開：\n${link}`} />
            <button type="button" className="secondary" onClick={() => downloadBlob(new Blob([toIcs([{ day: done.open, title: `打開時光膠囊（${done.from}寫給${done.to}）`, note: `今天可以打開了：\n${link}` }])], { type: 'text/calendar' }), '時光膠囊.ics')}>
              存到行事曆，那天提醒我
            </button>
            <a className="tc-look" href={link}>
              看看封好的樣子
            </a>
          </div>
        </section>
      )}
      <p className="muted kit-notes">時間還沒到，頁面不會讓你看。不過信就在連結裡，懂電腦的人硬要拆還是拆得開，所以不要寫密碼或不能說的祕密。</p>
    </div>
  )
}

const PEEKS = ['還沒到喔。', '蓋子很緊，你打不開。', '裡面傳來「再等一下」的聲音。', '偷看會讓驚喜變少。', '你敲了敲，它沒有理你。', '好奇心可以留著，信也是。']

function Capsule({ letter, onNew }: { letter: Letter; onNew: () => void }) {
  const [opened, setOpened] = useState(false)
  const [taps, setTaps] = useState(0)
  const left = letter.open - today()
  const past = today() - letter.sealed

  if (opened)
    return (
      <div className="kit">
        <article className="tc-letter">
          <p>{letter.to}：</p>
          <p className="tc-body">{letter.text}</p>
          <p className="tc-from">
            {letter.from}
            <br />
            {label(letter.sealed)}
          </p>
        </article>
        <p className="muted">這封信等了 {past.toLocaleString()} 天。</p>
        <div className="kit-actions">
          <button type="button" onClick={onNew}>
            換我寫一封
          </button>
          <CopyButton label="複製信的內容" text={`${letter.to}：\n${letter.text}\n\n${letter.from}\n${label(letter.sealed)}`} />
        </div>
      </div>
    )
  return (
    <div className="kit">
      <section className="card tc-sealed">
        <button
          type="button"
          key={taps}
          className={`tc-can${taps ? ' shake' : ''}`}
          aria-label="敲敲看"
          onClick={() => {
            setTaps(taps + 1)
            tone({ freq: 620 - (taps % 4) * 60, release: 0.25, volume: 0.14, type: 'square' })
          }}
        >
          🥫
        </button>
        <h2>
          {letter.from}寫給{letter.to}的信
        </h2>
        {left > 0 ? (
          <>
            <p className="tc-left">
              還有 <strong>{left.toLocaleString()}</strong> 天
            </p>
            <p>{label(letter.open)}才能打開</p>
            <p className="muted" role="status">
              {taps ? PEEKS[(taps - 1) % PEEKS.length] : `封在 ${label(letter.sealed)}`}
            </p>
          </>
        ) : (
          <>
            <p>時間到了。它從 {label(letter.sealed)}等到現在。</p>
            <button
              type="button"
              onClick={() => {
                setOpened(true)
                ;[523, 659, 784, 1047, 1319].forEach((freq, i) => tone({ freq, at: i * 0.12, release: 0.9, volume: 0.12, type: 'sine' }))
              }}
            >
              打開
            </button>
          </>
        )}
      </section>
      <button type="button" className="secondary" onClick={onNew}>
        我也要埋一個
      </button>
    </div>
  )
}
