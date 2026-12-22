import { useRef, useState } from 'react'
import { Range } from '../image-kit/controls'
import { hiss, tone } from '../kit/audio'
import { useFrame } from '../kit/canvas'
import { Check } from '../kit/ui'
import { flow, GOAL, newShower } from './shower'

export type ExhibitProps = { onDone: () => void }
const buzz = () => tone({ freq: 170, to: 130, release: 0.3, volume: 0.14, type: 'square' })

// ---- 音量大砲 ----

const WANT = 37
export function Cannon({ onDone }: ExhibitProps) {
  const [volume, setVolume] = useState(100)
  const [power, setPower] = useState(0)
  const [ball, setBall] = useState<{ x: number; y: number } | null>(null)
  const [tries, setTries] = useState(0)
  const charging = useRef(false)
  const shot = useRef<{ t: number; vx: number; vy: number } | null>(null)
  /** 每一發的風都不一樣 */
  const [wind, setWind] = useState(3)

  useFrame((dt) => {
    if (charging.current) setPower((p) => (p + dt * 48) % 100)
    const s = shot.current
    if (!s) return
    s.t += dt * 1.6
    const x = s.vx * s.t + 0.5 * wind * s.t * s.t
    const y = s.vy * s.t - 14 * s.t * s.t
    if (y > 0) return setBall({ x, y })
    shot.current = null
    setBall(null)
    const landed = Math.round(Math.max(0, Math.min(100, x)))
    setVolume(landed)
    setTries((n) => n + 1)
    setWind(Math.round(Math.random() * 12 - 6))
    tone({ freq: 660, release: 0.4, volume: 0.02 + landed * 0.002 })
    if (Math.abs(landed - WANT) <= 2) onDone()
  })
  const fire = () => {
    if (!charging.current) return
    charging.current = false
    const speed = 12 + power * 0.42
    shot.current = { t: 0, vx: speed * 0.78, vy: speed * 0.72 }
    hiss({ freq: 300, to: 90, filter: 'lowpass', release: 0.35, volume: 0.4 })
  }
  const load = () => {
    if (shot.current) return
    setPower(0)
    charging.current = true
  }
  return (
    <>
      <p>
        請把音量調到 <strong>{WANT}%</strong>。按住發射鈕蓄力，放開就會射出去。
      </p>
      <p className="bui-wind">風 {wind === 0 ? '停了' : `${wind > 0 ? '→' : '←'} ${Math.abs(wind)}`}</p>
      <svg className="bui-field" viewBox="0 0 110 42" role="img" aria-label={`音量 ${volume}%`}>
        <rect className="track" x="5" y="36" width="100" height="2" rx="1" />
        <rect className="goal" x={5 + WANT - 2} y="35" width="4" height="4" rx="1" />
        <rect className="fill" x="5" y="36" width={volume} height="2" rx="1" />
        {!ball && <circle className="knob" cx={5 + volume} cy="37" r="2.4" />}
        <g transform="rotate(-43 5 35)">
          <rect className="barrel" x="4" y="32.5" width="10" height="5" rx="1.5" />
        </g>
        <circle className="wheel" cx="5" cy="37" r="3" />
        {ball && <circle className="knob" cx={5 + ball.x} cy={35 - ball.y} r="2.4" />}
      </svg>
      <div className="bui-power" aria-hidden="true">
        <i style={{ width: `${power}%` }} />
      </div>
      <button
        type="button"
        className="bui-fire"
        onPointerDown={load}
        onPointerUp={fire}
        onPointerLeave={fire}
        onKeyDown={(e) => {
          if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) load()
        }}
        onKeyUp={fire}
        onContextMenu={(e) => e.preventDefault()}
      >
        按住蓄力，放開發射
      </button>
      <p className="muted" role="status">
        目前音量 {volume}%{tries > 0 && `，已經射了 ${tries} 發`}
      </p>
    </>
  )
}

// ---- 電話號碼拉桿 ----

const PHONE = 912345678
const phoneText = (n: number) => `0${String(n).padStart(9, '0').replace(/(\d{3})(\d{3})(\d{3})/, '$1-$2-$3')}`
export function Phone({ onDone }: ExhibitProps) {
  const [n, setN] = useState(950000000)
  const go = (v: number) => {
    const next = Math.max(900000000, Math.min(999999999, Math.round(v)))
    setN(next)
    if (next === PHONE) onDone()
  }
  const flip = (v: number) => Number(`9${[...String(v).slice(1)].reverse().join('')}`)
  return (
    <>
      <p>
        請輸入電話號碼 <strong>{phoneText(PHONE)}</strong>。
      </p>
      <p className="bui-phone">{phoneText(n)}</p>
      <Range label="拉到正確的號碼" value={n} min={900000000} max={999999999} onChange={go} display={n === PHONE ? '對了！' : n < PHONE ? '太小' : '太大'} />
      <div className="kit-chips">
        {[-1234567, -98765, -4321, -10, -1, 1, 10, 4321, 98765, 1234567].map((d) => (
          <button key={d} type="button" className="kit-chip" onClick={() => go(n + d)}>
            {d > 0 ? '+' : '−'}
            {Math.abs(d).toLocaleString()}
          </button>
        ))}
        <button type="button" className="kit-chip" onClick={() => go(flip(n))}>
          倒過來念
        </button>
        <button type="button" className="kit-chip" onClick={() => go(900000000 + Math.random() * 1e8)}>
          幫我猜
        </button>
      </div>
    </>
  )
}

// ---- 生日 ----

const GOAL_DAY = { y: 1995, m: 8, d: 17 }
const HAN = '〇一二三四五六七八九'
const yearHan = (y: number) => [...String(y)].map((d) => HAN[Number(d)]).join('')
const MONTHS = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月']
const byLook = (list: string[]) => [...list].sort((a, b) => a.length - b.length || a.localeCompare(b, 'zh-Hant-u-co-stroke'))
export function Birthday({ onDone }: ExhibitProps) {
  const [year, setYear] = useState('')
  const [month, setMonth] = useState('')
  const [nth, setNth] = useState('')
  const [week, setWeek] = useState('')
  const [error, setError] = useState('')
  const years = byLook(Array.from({ length: 107 }, (_, i) => yearHan(1920 + i)))
  const submit = () => {
    if (!year || !month || !nth || !week) return setError('還有欄位沒填。我們不會告訴你是哪一個。')
    const y = Number([...year].map((c) => HAN.indexOf(c)).join(''))
    const m = MONTHS.indexOf(month) + 1
    const first = new Date(y, m - 1, 1).getDay()
    const d = 1 + ((Number(week) - first + 7) % 7) + (Number(nth) - 1) * 7
    if (d > new Date(y, m, 0).getDate()) setError(`${y} 年 ${m} 月沒有這一天。欄位已經幫你清空了。`)
    else if (y === GOAL_DAY.y && m === GOAL_DAY.m && d === GOAL_DAY.d) return onDone()
    else setError(`你選的是 ${y} 年 ${m} 月 ${d} 日。欄位已經幫你清空了。`)
    setYear('')
    setMonth('')
    setNth('')
    setWeek('')
    buzz()
  }
  const pick = (label: string, value: string, set: (v: string) => void, options: { value: string; label: string }[]) => (
    <label>
      {label}
      <select value={value} onChange={(e) => (set(e.target.value), setError(''))}>
        <option value="">請選擇</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  )
  return (
    <>
      <p>
        請輸入生日 <strong>1995 年 8 月 17 日</strong>。為了方便查找，選項已經照筆畫排好。
      </p>
      <div className="bui-selects">
        {pick('年', year, setYear, years.map((y) => ({ value: y, label: `西元${y}年` })))}
        {pick('月', month, setMonth, byLook(MONTHS).map((m) => ({ value: m, label: m })))}
        {pick('第幾個', nth, setNth, ['三', '五', '一', '四', '二'].map((c) => ({ value: String(HAN.indexOf(c)), label: `第${c}個` })))}
        {pick('星期', week, setWeek, [...'六四二日五一三'].map((c) => ({ value: String('日一二三四五六'.indexOf(c)), label: `星期${c}` })))}
      </div>
      {error && <p className="error">{error}</p>}
      <button type="button" onClick={submit}>
        送出
      </button>
    </>
  )
}

// ---- 取消訂閱 ----

type Step = { text: string; right: string; wrong: string; small?: boolean; swap?: boolean }
const STEPS: Step[] = [
  { text: '您確定不要取消訂閱嗎？', right: '不，我要', wrong: '是，我不要' },
  { text: '要取消「取消訂閱」嗎？', right: '取消', wrong: '確定', swap: true },
  { text: '小編會很難過喔。他昨天才失戀。', right: '讓小編難過', wrong: '我最愛小編了 ❤️', small: true },
  { text: '您的申請將在 7 到 14 個工作年內處理完畢。要改成現在處理嗎？', right: '要，我很急', wrong: '不用，慢慢來', swap: true },
]
export function Unsubscribe({ onDone }: ExhibitProps) {
  const [step, setStep] = useState(0)
  const [letters, setLetters] = useState(1)
  const [thanks, setThanks] = useState(false)
  const [ticked, setTicked] = useState(true)
  const s = STEPS[step]
  const fail = () => {
    setStep(0)
    setTicked(true)
    setLetters(letters + 1)
    setThanks(true)
    buzz()
  }
  return (
    <>
      <p>請取消訂閱電子報。</p>
      <p className="muted" role="status">
        目前訂閱：{letters} 份{thanks && '。感謝您續訂，已經再加贈一份！'}
      </p>
      <div className="bui-dialog">
        {s ? (
          <>
            <p>{s.text}</p>
            <div className={`bui-choice${s.small ? ' small' : ''}${s.swap ? ' swap' : ''}`}>
              <button type="button" onClick={fail}>
                {s.wrong}
              </button>
              <button type="button" className="bui-quiet" onClick={() => (setThanks(false), setStep(step + 1))}>
                {s.right}
              </button>
            </div>
          </>
        ) : (
          <>
            <p>最後一步，請確認以下事項：</p>
            <Check checked={ticked} onChange={setTicked}>
              我不同意不再收到電子報
            </Check>
            {/* 「不同意」加「不再收到」是還想收，所以要取消勾選才對 */}
            <button type="button" onClick={() => (ticked ? fail() : onDone())}>
              送出
            </button>
          </>
        )}
      </div>
    </>
  )
}

// ---- 我不是機器人 ----

const ROUNDS: { ask: string; cells: string[]; reply: string }[] = [
  { ask: '請選出所有「星期一早上」的格子', cells: ['😫', '☕', '🚌', '🌴', '🎉', '🥱', '📈', '🛌', '💻'], reply: '機器人也是這樣選的。請再證明一次。' },
  { ask: '請選出所有「看起來很好吃，但是不應該吃」的格子', cells: ['🧼', '🍔', '🕯️', '🧁', '🧽', '🍄', '🥗', '🪨', '🍩'], reply: '選得很有人性，但是太快了，很可疑。' },
  { ask: '請選出所有「正在想晚餐」的格子', cells: ['🐶', '🧍', '🦖', '🐟', '👩‍💻', '🗿', '🐈', '👻', '🧙'], reply: '都對，牠們都在想晚餐。最後一關。' },
]
export function Captcha({ onDone }: ExhibitProps) {
  const [round, setRound] = useState(0)
  const [picked, setPicked] = useState<number[]>([])
  const [reply, setReply] = useState('')
  const [sigh, setSigh] = useState(0)
  const holding = useRef(false)
  const r = ROUNDS[round]
  useFrame((dt) => {
    if (!holding.current) return setSigh((v) => (v > 0 ? Math.max(0, v - dt) : v))
    const next = sigh + dt / 2.2
    setSigh(next)
    if (next >= 1) {
      holding.current = false
      onDone()
    }
  }, !r)
  if (!r)
    return (
      <>
        <p>請證明你有靈魂：按住按鈕，嘆一口長長的氣。</p>
        <button type="button" className="bui-fire" onPointerDown={() => ((holding.current = true), hiss({ freq: 900, to: 300, attack: 0.3, release: 2, volume: 0.12 }))} onPointerUp={() => (holding.current = false)} onPointerLeave={() => (holding.current = false)} onKeyDown={() => (holding.current = true)} onKeyUp={() => (holding.current = false)} onContextMenu={(e) => e.preventDefault()}>
          唉{'—'.repeat(Math.round(sigh * 14))}
        </button>
        <p className="muted">{sigh > 0.55 ? '感受到了，再用力一點。' : '機器人不會嘆氣，它們沒有星期一。'}</p>
      </>
    )
  return (
    <>
      <p>
        <strong>{r.ask}</strong>
      </p>
      <div className="bui-captcha">
        {r.cells.map((c, i) => (
          <button key={c} type="button" aria-pressed={picked.includes(i)} onClick={() => setPicked(picked.includes(i) ? picked.filter((x) => x !== i) : [...picked, i])}>
            {c}
          </button>
        ))}
      </div>
      <p className="muted" role="status">
        {reply || '沒有的話請按略過（沒有略過鈕）。'}
      </p>
      <button
        type="button"
        disabled={picked.length === 0}
        onClick={() => {
          setReply(r.reply)
          setPicked([])
          setRound(round + 1)
        }}
      >
        驗證
      </button>
    </>
  )
}

// ---- 飯店的蓮蓬頭 ----

export function ShowerKnob({ onDone }: ExhibitProps) {
  const [knob, setKnob] = useState(0)
  const [s, setS] = useState(newShower)
  const over = s.calm >= GOAL
  useFrame((dt) => {
    const next = flow(s, knob, dt)
    setS(next)
    if (next.calm >= GOAL) onDone()
  }, !over)
  const heat = Math.max(0, Math.min(1, (s.temp - 14) / 40))
  return (
    <>
      <p>
        請把水溫調到剛好，維持 {GOAL} 秒。水管有點長，轉了要等一下才會變。
      </p>
      <div className="bui-shower" style={{ '--heat': heat } as React.CSSProperties}>
        <span aria-hidden="true">🚿</span>
        <div className="drops" aria-hidden="true">
          {Array.from({ length: 14 }, (_, i) => (
            <i key={i} style={{ left: `${(i * 37) % 100}%`, animationDelay: `${-((i * 0.17) % 0.9)}s` }} />
          ))}
        </div>
        <strong>{s.temp.toFixed(1)}°</strong>
        <p role="status">{s.note}</p>
        <progress max={GOAL} value={s.calm} aria-label="維持了多久" />
      </div>
      <Range label="冷 ← 水龍頭 → 熱" value={knob} min={0} max={100} step={0.1} onChange={setKnob} display={knob.toFixed(1)} />
      <div className="kit-actions">
        <button type="button" className="secondary" onClick={() => setKnob(Math.max(0, knob - 0.4))}>
          往冷轉一點點
        </button>
        <button type="button" className="secondary" onClick={() => setKnob(Math.min(100, knob + 0.4))}>
          往熱轉一點點
        </button>
      </div>
    </>
  )
}
