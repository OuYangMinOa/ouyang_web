import { useEffect, useRef, useState } from 'react'
import { Chips, CopyButton, Fullscreen, Stats } from '../kit/ui'
import { useStored } from '../kit/store'
import { now, useNow } from '../timer/clock'
import { GOODS } from '../slacking/work'
import './meeting-cost.css'

type Role = { id: number; name: string; icon: string; salary: number; count: number }

const ROLES: Role[] = [
  { id: 1, name: '老闆', icon: '👑', salary: 200000, count: 1 },
  { id: 2, name: '主管', icon: '👔', salary: 90000, count: 2 },
  { id: 3, name: '工程師', icon: '💻', salary: 70000, count: 3 },
  { id: 4, name: '一般同事', icon: '🙂', salary: 42000, count: 4 },
  { id: 5, name: '工讀生', icon: '🎒', salary: 31000, count: 0 },
]

/** 月薪換成每秒：勞基法平日工資的算法，月薪 ÷ 30 天 ÷ 8 小時 */
const perSecond = (salary: number) => salary / 30 / 8 / 3600

const PRESETS: { value: string; label: string; counts: number[] }[] = [
  { value: 'standup', label: '🧍 站立會議', counts: [0, 1, 5, 0, 0] },
  { value: 'weekly', label: '📅 週會', counts: [0, 2, 4, 6, 0] },
  { value: 'all', label: '📣 全體大會', counts: [1, 8, 20, 40, 3] },
  { value: 'boss', label: '👑 老闆突然想聊聊', counts: [1, 3, 2, 2, 0] },
]

/** 花到多少錢時出現的話 */
const REMARKS = [
  { at: 0, text: '會議剛開始，還有機會改成一封信' },
  { at: 100, text: '一個便當了' },
  { at: 300, text: '有人開始滑手機了' },
  { at: 600, text: '「我補充一下」' },
  { at: 1000, text: '一張小朋友燒掉了' },
  { at: 2000, text: '這個議題好像上週討論過' },
  { at: 3500, text: '「我們線下再對一下」' },
  { at: 5000, text: '夠大家吃一頓好的了' },
  { at: 8000, text: '有人的靈魂已經下班了' },
  { at: 12000, text: '結論：下週再開一次會' },
  { at: 20000, text: '夠買一台不錯的筆電來做會議記錄' },
  { at: 40000, text: '夠多請一個人來做事了' },
]

const isRoles = (v: unknown): v is Role[] =>
  Array.isArray(v) && v.length === ROLES.length && v.every((r) => typeof r?.salary === 'number' && typeof r?.count === 'number')

const money = (n: number, digits = 0) => n.toLocaleString('zh-TW', { minimumFractionDigits: digits, maximumFractionDigits: digits })
const clock = (s: number) => new Date(s * 1000).toISOString().slice(s >= 3600 ? 11 : 14, 19)

export default function MeetingCost() {
  const [roles, setRoles] = useStored<Role[]>('tools:meeting-cost:roles', ROLES, isRoles)
  // 人數中途會變，所以記「到上次變動為止花了多少、過了多久」，之後的用現在的人數算
  const [base, setBase] = useState({ cost: 0, seconds: 0 })
  const [since, setSince] = useState<number | null>(null)
  const [big, setBig] = useState(false)
  const t = useNow(since !== null, 100)

  const people = roles.reduce((n, r) => n + r.count, 0)
  const rate = roles.reduce((sum, r) => sum + r.count * perSecond(r.salary), 0)
  const running = since === null ? 0 : Math.max(0, (t - since) / 1000)
  const cost = base.cost + running * rate
  const seconds = base.seconds + running
  const remark = REMARKS.findLast((r) => cost >= r.at)!.text

  /** 把到目前為止的結算起來；人數、薪水要改之前都要先結算 */
  const settle = (at = now()) => {
    if (since === null) return
    const s = Math.max(0, (at - since) / 1000)
    setBase((b) => ({ cost: b.cost + s * rate, seconds: b.seconds + s }))
    setSince(at)
  }
  const update = (id: number, patch: Partial<Role>) => {
    settle()
    setRoles((all) => all.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  }
  function toggle() {
    if (since === null) return setSince(now())
    settle()
    setSince(null)
  }
  const reset = () => {
    setSince(null)
    setBase({ cost: 0, seconds: 0 })
  }

  const equivalents = GOODS.filter((g) => cost >= g.price).slice(-3)

  const controls = (
    <>
      <button type="button" onClick={toggle} disabled={people === 0}>
        {since !== null ? '暫停' : seconds > 0 ? '繼續燒' : '會議開始'}
      </button>
      <button type="button" className="secondary" onClick={reset} disabled={seconds === 0}>
        歸零
      </button>
    </>
  )

  return (
    <div className="kit">
      <section className={`card meet-hero ${since !== null ? 'on' : ''}`}>
        <span>這場會議已經燒掉</span>
        <strong className="kit-hero">
          <Flame on={since !== null} /> NT$ {money(cost, cost < 1000 ? 2 : 0)}
        </strong>
        <span className="muted">
          {clock(seconds)}・{people} 個人・每分鐘 NT${money(rate * 60, 1)}
        </span>
        <p role="status">{seconds > 0 ? remark : '按下開始，讓大家看看時間就是金錢'}</p>
        <div className="kit-actions">
          {controls}
          <button type="button" className="secondary" onClick={() => setBig(true)}>
            投影到大螢幕
          </button>
        </div>
      </section>

      <div className="kit-split even">
        <section className="kit-col">
          <h2>誰在裡面</h2>
          <Chips
            label="常見會議"
            options={PRESETS}
            onPick={(v) => {
              settle()
              const counts = PRESETS.find((p) => p.value === v)!.counts
              setRoles((all) => all.map((r, i) => ({ ...r, count: counts[i] })))
            }}
          />
          <ul className="meet-roles">
            {roles.map((r) => (
              <li key={r.id}>
                <span className="meet-role">
                  <span aria-hidden="true">{r.icon}</span> {r.name}
                </span>
                <span className="meet-stepper">
                  <button type="button" className="secondary" aria-label={`少一個${r.name}`} disabled={r.count === 0} onClick={() => update(r.id, { count: r.count - 1 })}>
                    −
                  </button>
                  <output aria-label={`${r.name}人數`}>{r.count}</output>
                  <button type="button" className="secondary" aria-label={`多一個${r.name}`} onClick={() => update(r.id, { count: r.count + 1 })}>
                    ＋
                  </button>
                </span>
                <label className="meet-salary">
                  <span className="muted">月薪</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={1000}
                    value={r.salary || ''}
                    aria-label={`${r.name}月薪`}
                    onChange={(e) => update(r.id, { salary: Math.max(0, Number(e.target.value)) })}
                  />
                </label>
              </li>
            ))}
          </ul>
        </section>
        <section className="kit-col">
          <h2>這些錢可以買</h2>
          <Stats
            items={
              equivalents.length > 0
                ? equivalents.map((g) => ({ label: `${g.icon} ${g.name}`, value: `${money(Math.floor(cost / g.price))} ${g.unit}`, hint: `每${g.unit}約 ${g.price} 元` }))
                : [{ label: '🫙 還買不起東西', value: '0', hint: '會議再開久一點' }]
            }
          />
          {seconds > 0 && (
            <CopyButton
              label="複製會議結算"
              text={`【會議結算】${people} 個人開了 ${clock(seconds)}，燒掉 NT$${money(cost)}${equivalents.length ? `，相當於 ${money(Math.floor(cost / equivalents.at(-1)!.price))} ${equivalents.at(-1)!.unit}${equivalents.at(-1)!.name}` : ''}。${remark}。`}
            />
          )}
          <p className="muted kit-notes">
            只算本薪：月薪 ÷ 30 天 ÷ 8 小時。公司實際的花費還要加上勞健保、辦公室和冷氣，通常再乘 1.3 到 1.5 倍。中途有人加入或離開，直接改人數就好，之前燒掉的不會重算。
          </p>
        </section>
      </div>

      {big && (
        <Fullscreen label="會議燒錢" className="meet-big" onClose={() => setBig(false)}>
          <button type="button" className="kit-full-close" onClick={() => setBig(false)}>
            ✕ 離開
          </button>
          <Embers active={since !== null} rate={rate} />
          <div>
            <span>這場會議已經燒掉</span>
            <strong>NT$ {money(cost, 0)}</strong>
            <span>
              {clock(seconds)}・{people} 人・{seconds > 0 ? remark : '準備開始'}
            </span>
            <div className="kit-actions">{controls}</div>
          </div>
        </Fullscreen>
      )}
    </div>
  )
}

const Flame = ({ on }: { on: boolean }) => (
  <span className={on ? 'meet-flame on' : 'meet-flame'} aria-hidden="true">
    🔥
  </span>
)

/** 大螢幕背景飄上去的鈔票，燒得越快飄得越密 */
function Embers({ active, rate }: { active: boolean; rate: number }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!active) return
    const box = ref.current
    // 每燒掉 5 元飄一張，最快每秒 6 張
    const every = Math.max(160, Math.min(2500, (5 / Math.max(rate, 0.001)) * 1000))
    const timer = setInterval(() => {
      if (!box || box.childElementCount > 60) return
      const bill = document.createElement('span')
      bill.textContent = Math.random() < 0.85 ? '💸' : '🔥'
      bill.style.left = `${Math.random() * 96}%`
      bill.style.setProperty('--sway', `${(Math.random() - 0.5) * 30}vw`)
      bill.style.fontSize = `${24 + Math.random() * 32}px`
      bill.addEventListener('animationend', () => bill.remove())
      box.append(bill)
    }, every)
    return () => clearInterval(timer)
  }, [active, rate])
  return <div ref={ref} className="meet-embers" aria-hidden="true" />
}
