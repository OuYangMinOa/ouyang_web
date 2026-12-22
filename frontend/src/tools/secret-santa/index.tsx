import { useEffect, useState } from 'react'
import { tone } from '../kit/audio'
import { freshRng } from '../kit/random'
import { isText, useStored } from '../kit/store'
import { CopyButton, Tabs } from '../kit/ui'
import { assign, packCard, unpackCard, type Bans, type Card } from './draw'
import './secret-santa.css'

const readHash = () => (location.hash.startsWith('#g=') ? unpackCard(location.hash.slice(3)) : null)
const isBans = (v: unknown) => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.values(v).every((x) => Array.isArray(x) && x.every(isText))

export default function SecretSanta() {
  const [card, setCard] = useState<Card | null>(readHash)
  useEffect(() => {
    const change = () => setCard(readHash())
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  if (card)
    return (
      <div className="kit">
        <Gift card={card} />
        <button
          type="button"
          className="link"
          onClick={() => {
            history.replaceState(null, '', location.pathname)
            setCard(null)
          }}
        >
          我也要辦一場交換禮物
        </button>
      </div>
    )
  return <Setup />
}

function Setup() {
  const [text, setText] = useStored('tools:secret-santa:names', '小美\n阿德\n志明\n春嬌\n豆豆', isText)
  const [title, setTitle] = useStored('tools:secret-santa:title', '聖誕交換禮物', isText)
  const [note, setNote] = useStored('tools:secret-santa:note', '預算 500 元，12/25 晚上帶來', isText)
  const [bans, setBans] = useStored<Bans>('tools:secret-santa:bans', {}, isBans)
  const [giver, setGiver] = useState('')
  const [cards, setCards] = useState<Card[] | null>(null)
  const [error, setError] = useState('')
  const [way, setWay] = useState<'links' | 'pass'>('links')
  const names = [...new Set(text.split(/[\n,，、]/).map((s) => s.trim()).filter(Boolean))]
  const count = names.reduce((n, a) => n + (bans[a] ?? []).filter((b) => names.includes(b)).length, 0)

  function draw() {
    setError('')
    if (names.length < 3) return setError('至少要三個人，不然一看就知道是誰送的。')
    const result = assign(names, bans, freshRng())
    if (!result) return setError('照這些限制排不出來，請拿掉幾個「不能抽到」。')
    setCards(names.map((from) => ({ from, to: result.get(from)!, title: title.trim(), note: note.trim() })))
    tone({ freq: 660, release: 0.3, volume: 0.15 })
    tone({ freq: 880, at: 0.12, release: 0.5, volume: 0.15 })
  }
  const toggle = (to: string) => {
    const now = bans[giver] ?? []
    setBans({ ...bans, [giver]: now.includes(to) ? now.filter((x) => x !== to) : [...now, to] })
  }

  if (cards)
    return (
      <div className="kit">
        <p>🎁 抽好了，連你也不知道誰抽到誰。</p>
        <Tabs
          label="怎麼發"
          value={way}
          options={[
            { value: 'links', label: '一人傳一個連結', icon: '🔗' },
            { value: 'pass', label: '手機輪流傳著看', icon: '📱' },
          ]}
          onChange={setWay}
        />
        {way === 'links' ? <Links cards={cards} /> : <Pass cards={cards} />}
        <button type="button" className="secondary" onClick={() => setCards(null)}>
          回去改名單（籤會重抽）
        </button>
        <p className="muted kit-notes">籤寫在連結裡面，沒有存在伺服器上，所以離開這一頁就找不回來了，請先把連結都傳出去。</p>
      </div>
    )

  return (
    <div className="kit">
      <div className="kit-split even">
        <label>
          參加的人（一行一個）
          <textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} />
          <span className="muted">{names.length} 個人</span>
        </label>
        <div className="kit-col">
          <label>
            活動名稱
            <input value={title} maxLength={30} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label>
            提醒大家的話
            <input value={note} maxLength={80} placeholder="預算、日期、禁止送的東西" onChange={(e) => setNote(e.target.value)} />
          </label>
          <details className="santa-bans">
            <summary>不能抽到誰{count > 0 && `（${count} 條）`}</summary>
            <p className="muted">夫妻、情侶，或是去年已經送過的。先選一個人，再點不要讓他抽到的。</p>
            <select value={names.includes(giver) ? giver : ''} aria-label="誰" onChange={(e) => setGiver(e.target.value)}>
              <option value="">選一個人…</option>
              {names.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
            {names.includes(giver) && (
              <div className="kit-chips">
                {names
                  .filter((n) => n !== giver)
                  .map((n) => {
                    const on = bans[giver]?.includes(n) ?? false
                    return (
                      <button key={n} type="button" className={on ? 'kit-chip active' : 'kit-chip'} aria-pressed={on} onClick={() => toggle(n)}>
                        {on ? '🚫 ' : ''}
                        {n}
                      </button>
                    )
                  })}
              </div>
            )}
          </details>
        </div>
      </div>
      <button type="button" className="santa-draw" onClick={draw}>
        🎅 開始抽籤
      </button>
      {error && <p className="error">{error}</p>}
      <p className="muted kit-notes">每個人剛好送一份、收一份，不會抽到自己。名單只記在你的瀏覽器裡。</p>
    </div>
  )
}

const linkOf = (card: Card) => `${location.origin}/tools/secret-santa#g=${packCard(card)}`

function Links({ cards }: { cards: Card[] }) {
  // 同一次抽籤，連結只做一次
  const [links] = useState(() => cards.map(linkOf))
  const [sent, setSent] = useState<string[]>([])
  const canShare = typeof navigator.share === 'function'
  return (
    <ul className="santa-links">
      {cards.map((c, i) => (
        <li key={c.from}>
          <span>
            {sent.includes(c.from) ? '✅' : '✉️'} 給<strong>{c.from}</strong>的
          </span>
          <span className="kit-actions" onClick={() => setSent((s) => (s.includes(c.from) ? s : [...s, c.from]))}>
            <CopyButton text={`${c.from}，${c.title || '交換禮物'}的籤在這裡，自己偷偷打開：\n${links[i]}`} label="複製" />
            {canShare && (
              <button type="button" className="secondary" onClick={() => void navigator.share({ title: c.title, text: `${c.from}，${c.title || '交換禮物'}的籤在這裡，自己偷偷打開：`, url: links[i] }).catch(() => {})}>
                分享
              </button>
            )}
          </span>
        </li>
      ))}
    </ul>
  )
}

function Pass({ cards }: { cards: Card[] }) {
  const [index, setIndex] = useState(0)
  const [open, setOpen] = useState(false)
  const card = cards[index]
  if (!card)
    return (
      <section className="card santa-gift">
        <span className="santa-box">🎄</span>
        <h2>大家都看過了</h2>
        <p>不要說出去，到時候見。</p>
      </section>
    )
  if (!open)
    return (
      <section className="card santa-gift">
        <span className="santa-box">📱</span>
        <h2>把手機交給 {card.from}</h2>
        <p className="muted">
          第 {index + 1}／{cards.length} 個，其他人請把頭轉過去
        </p>
        <button type="button" onClick={() => setOpen(true)}>
          我是 {card.from}，我準備好了
        </button>
      </section>
    )
  return (
    <>
      <Gift key={index} card={card} />
      <button
        type="button"
        onClick={() => {
          setOpen(false)
          setIndex(index + 1)
        }}
      >
        看好了，蓋起來換下一個
      </button>
    </>
  )
}

/** 拆禮物：點三下打開 */
function Gift({ card }: { card: Card }) {
  const [taps, setTaps] = useState(0)
  const opened = taps >= 3
  const tap = () => {
    if (opened) return
    setTaps(taps + 1)
    if (taps === 2) [523, 659, 784, 1047, 1319].forEach((freq, i) => tone({ freq, at: i * 0.09, release: 0.8, volume: 0.13 }))
    else tone({ freq: 180, to: 320, release: 0.12, volume: 0.25, type: 'triangle' })
  }
  return (
    <section className="card santa-gift">
      {card.title && <p>{card.title}</p>}
      {opened ? (
        <>
          <span className="santa-box santa-open">🎉</span>
          <p>{card.from}，你要準備禮物給</p>
          <p className="kit-hero">{card.to}</p>
          {card.note && <p className="santa-note">📌 {card.note}</p>}
          <p className="muted">記得裝作什麼都不知道。</p>
        </>
      ) : (
        <>
          <button key={taps} type="button" className={taps ? 'santa-tap shake' : 'santa-tap'} aria-label="拆禮物" onClick={tap}>
            🎁
          </button>
          <p>
            <strong>{card.from}</strong>，{['點禮物打開你的籤', '再用力一點', '快開了！'][taps]}
          </p>
        </>
      )}
    </section>
  )
}
