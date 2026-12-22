import { useEffect, useState } from 'react'
import { hiss, tone } from '../kit/audio'
import { freshRng } from '../kit/random'
import { Check, Chips, CopyButton, Tabs } from '../kit/ui'
import { LETTERS, MEANINGS, MOODS, ROWS, stomp, type Mood, type Press } from './cat'
import './cat-typing.css'

type Show = { presses: Press[]; at: number; /** 貓從第幾個字開始踩 */ from: number; before: string; after: string }

export default function CatTyping() {
  const [text, setText] = useState<string>(LETTERS[0].text)
  const [mood, setMood] = useState<Mood>('walk')
  const [zhuyin, setZhuyin] = useState(false)
  const [show, setShow] = useState<Show | null>(null)
  const [meaning, setMeaning] = useState('')
  const running = show !== null && show.at < show.presses.length
  const now = running && show.at > 0 ? show.presses[show.at - 1] : null

  useEffect(() => {
    if (!running) return
    const timer = setTimeout(
      () => {
        const p = show.presses[show.at]
        hiss({ freq: 1500 + p.col * 90, attack: 0.001, release: 0.03, volume: 0.22 })
        const next = { ...show, at: show.at + 1 }
        setShow(next)
        setText(next.before + next.presses.slice(0, next.at).map((x) => x.text).join('') + next.after)
        if (next.at === next.presses.length) {
          setMeaning(freshRng().pick(MEANINGS))
          tone({ freq: 620, to: 880, glide: 0.12, release: 0.3, volume: 0.1, type: 'sawtooth' })
        }
      },
      show.at === 0 ? 350 : mood === 'zoom' ? 38 : 85,
    )
    return () => clearTimeout(timer)
  }, [show, running, mood])

  const call = () => {
    const rng = freshRng()
    // 從句子中間踩進去才像真的
    const at = text.length > 6 ? Math.floor(rng.range(0.25, 0.95) * text.length) : text.length
    setMeaning('')
    setShow({ presses: stomp(mood, zhuyin, rng), at: 0, from: at, before: text.slice(0, at), after: text.slice(at) })
  }
  const typed = show?.presses.length ?? 0
  const count = show ? Object.entries(show.presses.reduce<Record<string, number>>((m, p) => ({ ...m, [p.text]: (m[p.text] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1])[0] : null

  return (
    <div className="kit">
      <Chips
        label="信的範本"
        options={LETTERS}
        onPick={(v) => {
          setText(LETTERS.find((l) => l.value === v)!.text)
          setShow(null)
          setMeaning('')
        }}
      />
      <label>
        你正在打的字
        <textarea
          rows={5}
          value={text}
          readOnly={running}
          maxLength={2000}
          onChange={(e) => {
            setText(e.target.value)
            setShow(null)
            setMeaning('')
          }}
        />
      </label>
      <div className="catkey-board" aria-hidden="true">
        {ROWS.map((row, r) => (
          <div key={r} style={{ paddingLeft: `${r * 2}%` }}>
            {row.map(([en, zh], c) => (
              <span key={en} className={now?.row === r && now.col === c ? 'down' : ''}>
                {en}
                <small>{zh === en ? '' : zh}</small>
              </span>
            ))}
          </div>
        ))}
        <b className={now ? 'on' : ''} style={{ left: `${now ? now.row * 2 + (now.col + 0.5) * ((100 - now.row * 2) / 11) : 50}%`, top: `${now ? now.row * 25 + 6 : -34}%`, transitionDuration: mood === 'zoom' ? '0.05s' : '0.16s' }}>
          {MOODS.find((m) => m.value === mood)!.icon}
        </b>
      </div>
      <Tabs label="貓的心情" value={mood} options={MOODS} onChange={setMood} disabled={running} />
      <div className="kit-actions">
        {running ? (
          <button type="button" className="danger" onClick={() => setShow({ ...show, presses: show.presses.slice(0, show.at) })}>
            把貓抱走
          </button>
        ) : (
          <button type="button" onClick={call}>
            讓貓上來
          </button>
        )}
        <CopyButton label="就這樣寄出去（複製）" text={text} disabled={running} />
      </div>
      <Check checked={zhuyin} onChange={setZhuyin} disabled={running}>
        輸入法停在注音
      </Check>
      {meaning && count && (
        <section className="card" role="status">
          <p>
            🐾 貓打了 {typed} 個字，其中 {count[1]} 個是「{count[0] === '\n' ? '換行' : count[0]}」。拿來當密碼的話，強度非常高。
          </p>
          <p>
            <strong>貓的意思是：</strong>
            {meaning}
          </p>
        </section>
      )}
    </div>
  )
}
