import { useMemo, useRef, useState } from 'react'
import { hiss, tone } from '../kit/audio'
import { CopyButton } from '../kit/ui'
import { isCount, useStored } from '../kit/store'
import { JOKES, type Joke } from './jokes'
import './cold-joke.css'

const START = 25
const LOWEST = -273.15

const STATES: [number, string][] = [
  [18, '室溫。人還很正常。'],
  [8, '有點涼，加件外套。'],
  [0, '開始起霧了。'],
  [-18, '冷凍庫的溫度，可以放水餃。'],
  [-40, '講話會冒白煙，沒有人敢笑。'],
  [-89, '比南極還冷，企鵝請你小聲一點。'],
  [-150, '空氣開始變成液體。'],
  [-272, '太空都比這裡溫暖。'],
  [-300, '絕對零度。分子都不想動了，恭喜。'],
]

/** 每次開頁面洗一次牌，全部講完之前不重複；有上下文的連續題黏在一起 */
function deck(): Joke[] {
  const groups: Joke[][] = []
  for (const j of JOKES) {
    if (/^(那|第二個|紅豆又|黑豆不|米的外|8 不|火柴著|老師又|老師不)/.test(j[0]) && groups.length) groups.at(-1)!.push(j)
    else groups.push([j])
  }
  for (let i = groups.length - 1; i > 0; i--) {
    const k = Math.floor(Math.random() * (i + 1))
    ;[groups[i], groups[k]] = [groups[k], groups[i]]
  }
  return groups.flat()
}

export default function ColdJoke() {
  const [cards] = useState(deck)
  const [index, setIndex] = useState(-1)
  const [shown, setShown] = useState(false)
  const [temp, setTemp] = useState(START)
  const [told, setTold] = useStored('tools:cold-joke:told', 0, isCount)
  const doorRef = useRef<HTMLDivElement>(null)
  const joke = index >= 0 ? cards[index % cards.length] : null
  const frost = Math.min(1, Math.max(0, (10 - temp) / 90))
  const state = STATES.find(([t]) => temp >= t)?.[1] ?? STATES.at(-1)![1]
  const flakes = useMemo(() => Array.from({ length: 26 }, (_, i) => ({ left: (i * 61.8) % 100, delay: ((i * 29) % 26) * 0.3, size: 10 + ((i * 7) % 14) })), [])

  function open() {
    setIndex(index + 1)
    setShown(false)
    hiss({ filter: 'lowpass', freq: 500, to: 160, attack: 0.02, release: 0.25, volume: 0.3 })
    tone({ freq: 70, release: 0.2, volume: 0.3 })
  }
  function reveal() {
    setShown(true)
    setTold((n) => n + 1)
    setTemp((t) => Math.max(LOWEST, t - joke![2] * (t < -60 ? 3 : 1)))
    // 冷場的風聲，加上一聲鼓
    hiss({ freq: 700, to: 420, q: 5, attack: 0.5, hold: 0.4, release: 1.2, volume: 0.22 })
    tone({ freq: 180, to: 80, release: 0.12, volume: 0.35 })
    tone({ freq: 150, to: 70, at: 0.16, release: 0.12, volume: 0.35 })
    hiss({ filter: 'highpass', freq: 6000, at: 0.36, attack: 0.001, release: 0.5, volume: 0.16 })
  }

  return (
    <div className="kit">
      <div className={`fridge ${joke ? 'open' : ''}`} style={{ '--frost': frost } as React.CSSProperties}>
        <div className="fridge-inside" aria-live="polite">
          {joke ? (
            <div className="fridge-note" key={index}>
              <p>{joke[0]}</p>
              {shown ? (
                <strong>{joke[1]}</strong>
              ) : (
                <button type="button" onClick={reveal}>
                  答案是？
                </button>
              )}
            </div>
          ) : null}
        </div>
        <div ref={doorRef} className="fridge-door" aria-hidden={!!joke}>
          <span className="fridge-handle" />
          <span className="fridge-magnets" aria-hidden="true">
            🍌🧲🐧
          </span>
          {!joke && (
            <button type="button" onClick={open}>
              打開冰箱
            </button>
          )}
        </div>
        <span className="fridge-temp">{temp <= LOWEST ? LOWEST : temp.toFixed(0)}°C</span>
        <div className="fridge-snow" aria-hidden="true">
          {temp < 0 && flakes.map((f, i) => <span key={i} style={{ left: `${f.left}%`, animationDelay: `${-f.delay}s`, fontSize: f.size }}>❄</span>)}
        </div>
      </div>
      <p className="fridge-state" role="status">
        {state}
      </p>
      {joke && (
        <div className="kit-actions fridge-actions">
          <button type="button" className={shown ? '' : 'secondary'} onClick={open}>
            再一個
          </button>
          <CopyButton text={`${joke[0]}\n\n\n${joke[1]}`} label="拿去冷別人" />
          <button type="button" className="secondary" disabled={temp >= START} onClick={() => setTemp((t) => Math.min(START, t + 20))}>
            貼一片暖暖包（+20°C）
          </button>
        </div>
      )}
      <p className="muted kit-notes">
        冰箱裡有 {JOKES.length} 個冷笑話，全部看完之前不會重複。{told > 0 && `你已經被冷過 ${told.toLocaleString()} 次。`}
      </p>
    </div>
  )
}
