// 戰情室裡不是畫布的東西：大數字、紀錄、跑馬燈
import { useEffect, useState, type CSSProperties } from 'react'
import { freshRng } from '../../kit/random'
import { clamp } from './plot'

export type KpiSpec = {
  label: string
  note: string
  start: number
  /** 每次最多跳多少 */
  step: number
  min: number
  max: number
  show: (v: number) => string
}

const POINTS = 26
/** 一個大數字和它最近的走勢 */
function Kpi({ spec }: { spec: KpiSpec }) {
  const [rng] = useState(freshRng)
  const [data, setData] = useState(() => {
    const out = [spec.start]
    while (out.length < POINTS) out.push(clamp(out[out.length - 1] + (rng.next() - 0.5) * spec.step * 2, spec.min, spec.max))
    return out
  })
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const tick = () => {
      setData((d) => [...d.slice(1), clamp(d[d.length - 1] + (rng.next() - 0.48) * spec.step * 2, spec.min, spec.max)])
      timer = setTimeout(tick, rng.range(500, 1300))
    }
    timer = setTimeout(tick, rng.range(200, 900))
    return () => clearTimeout(timer)
  }, [rng, spec])
  const last = data[data.length - 1]
  const [low, high] = [Math.min(...data), Math.max(...data)]
  const y = (v: number) => (26 - ((v - low) / (high - low || 1)) * 22).toFixed(1)
  return (
    <div className="dash-kpi">
      <p>{spec.label}</p>
      <b>{spec.show(last)}</b>
      <svg viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">
        <polyline points={data.map((v, i) => `${(i / (POINTS - 1)) * 100},${y(v)}`).join(' ')} />
      </svg>
      <small>{spec.note}</small>
    </div>
  )
}

const pad = (n: number) => String(Math.floor(n)).padStart(2, '0')
const hms = (s: number) => `${pad(s / 3600)}:${pad((s % 3600) / 60)}:${pad(s % 60)}`

/** 這個是真的：現在離晚上六點還有多久 */
function OffWork() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])
  const left = 18 * 3600 - (now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds())
  const weekend = now.getDay() === 0 || now.getDay() === 6
  return (
    <div className="dash-kpi">
      <p>{weekend ? '今天是週末' : left > 0 ? '距離下班' : '加班時間'}</p>
      <b>{weekend ? '快回家' : hms(Math.abs(left))}</b>
      <span className="dash-meter" style={{ '--done': weekend ? 1 : clamp(1 - left / (9 * 3600)) } as CSSProperties} />
      <small>只有這個數字是真的</small>
    </div>
  )
}

export const Kpis = ({ specs, order }: { specs: readonly KpiSpec[]; order: number }) => (
  <div className="dash-kpis" style={{ '--order': order } as CSSProperties}>
    {specs.map((s) => (
      <Kpi key={s.label} spec={s} />
    ))}
    <OffWork />
  </div>
)

export type LogLine = [level: 'info' | 'ok' | 'warn' | 'bad', text: string]
/** 一直往上捲的紀錄 */
export function Log({ title, lines, order }: { title: string; lines: readonly LogLine[]; order: number }) {
  const [rng] = useState(freshRng)
  const [shown, setShown] = useState<{ id: number; at: string; line: LogLine }[]>([])
  useEffect(() => {
    let id = 0
    let timer: ReturnType<typeof setTimeout>
    const add = () => {
      const now = new Date()
      const fresh = { id: id++, at: `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`, line: rng.pick(lines) }
      setShown((all) => [...all, fresh].slice(-40))
    }
    for (let i = 0; i < 16; i++) add()
    const tick = () => {
      add()
      timer = setTimeout(tick, rng.chance(0.3) ? 110 : rng.range(350, 1900))
    }
    timer = setTimeout(tick, 600)
    return () => {
      clearTimeout(timer)
      setShown([])
    }
  }, [rng, lines])
  return (
    <section className="dash-panel dash-log" style={{ '--order': order } as CSSProperties}>
      <h3>
        {title}
        <small>即時</small>
      </h3>
      <ol aria-hidden="true">
        {shown.map(({ id, at, line: [level, text] }) => (
          <li key={id}>
            <time>{at}</time>
            <i className={level}>{{ info: 'INFO', ok: ' OK ', warn: 'WARN', bad: 'FAIL' }[level]}</i>
            <span>{text}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}

const NEWS = [
  '會議 ▲ 12.4%',
  '耐心 ▼ 8.1%',
  '咖啡因 ▲ 31.0%',
  '本日需求變更 27 次，創三日新低',
  '茶水間傳出有蛋糕，全體專注力 ▼ 64%',
  '系統正常（目前沒有人發現）',
  '「這個很簡單」指數突破 9,000 點',
  '印表機持續觀望',
  '準時下班 ▼ 3.2%，分析師：早就料到了',
  '氣象：會議室 B 冷，會議室 C 更冷',
]
/** 跑馬燈。同一串放兩次，第一串捲完剛好接上第二串 */
export const Ticker = () => (
  <footer className="dash-ticker" aria-hidden="true">
    {[0, 1].map((k) => (
      <p key={k}>
        {NEWS.map((text) => (
          <span key={text} className={text.includes('▲') ? 'up' : text.includes('▼') ? 'down' : ''}>
            {text}
          </span>
        ))}
      </p>
    ))}
  </footer>
)
