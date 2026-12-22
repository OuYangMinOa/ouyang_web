import { useMemo, useState } from 'react'
import { fromDay, longLabel, today, WEEKDAY_NAMES, weekday } from '../../calendar/dates'
import { isDayOff } from '../../calendar/holidays'
import { Check, CopyButton, Stats } from '../kit/ui'
import { isBool, useStored } from '../kit/store'
import { now, useNow } from '../timer/clock'
import {
  DEFAULTS,
  isSettings,
  nextDayOff,
  nextHoliday,
  nextLongWeekend,
  nextPayday,
  perSecond,
  shift,
  workdaysInMonth,
  workedSeconds,
  worth,
  type Settings,
} from './work'
import './slacking.css'

const KINDS = [
  { id: 'toilet', icon: '🚽', name: '上廁所' },
  { id: 'phone', icon: '📱', name: '滑手機' },
  { id: 'coffee', icon: '☕', name: '買咖啡' },
  { id: 'chat', icon: '💬', name: '聊天' },
  { id: 'daze', icon: '😶', name: '發呆' },
  { id: 'shop', icon: '🛒', name: '逛網拍' },
] as const
type Kind = (typeof KINDS)[number]['id']

type Active = { kind: Kind; since: number }
/** 每天每種摸了幾秒 */
type Log = Record<string, Partial<Record<Kind, number>>>

const isActive = (v: unknown): v is Active | null =>
  v === null || (typeof v === 'object' && KINDS.some((k) => k.id === (v as Active).kind) && typeof (v as Active).since === 'number')
const isLog = (v: unknown): v is Log => typeof v === 'object' && v !== null && !Array.isArray(v)

const KEEP_DAYS = 60

const money = (n: number, digits = 2) => n.toLocaleString('zh-TW', { minimumFractionDigits: digits, maximumFractionDigits: digits })

function duration(seconds: number): string {
  const s = Math.floor(seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (h > 0) return `${h} 小時 ${m} 分`
  return m > 0 ? `${m} 分 ${s % 60} 秒` : `${s} 秒`
}

const total = (day: Partial<Record<Kind, number>> = {}) => Object.values(day).reduce((a, b) => a + (b ?? 0), 0)

export default function Slacking() {
  const [settings, setSettings] = useStored<Settings>('tools:slacking:settings', DEFAULTS, isSettings)
  const [extra, setExtra] = useStored('tools:slacking:extra', false, isBool)
  const [active, setActive] = useStored<Active | null>('tools:slacking:active', null, isActive)
  const [log, setLog] = useStored<Log>('tools:slacking:log', {}, isLog)
  const [lastKind, setLastKind] = useState<Kind>('toilet')
  const t = useNow(true, 100)

  const day = today()
  const date = new Date(t)
  const second = date.getHours() * 3600 + date.getMinutes() * 60 + date.getSeconds() + date.getMilliseconds() / 1000
  const rate = useMemo(() => perSecond(settings, day), [settings, day])
  const { from, to, paid } = shift(settings)
  const off = isDayOff(day) && !extra

  const worked = off ? 0 : workedSeconds(settings, second)
  const finished = !off && worked >= paid
  const key = `${day}`
  const session = active ? Math.max(0, (t - active.since) / 1000) : 0
  const slacked = total(log[key]) + session
  const allTime = Object.values(log).reduce((sum, d) => sum + total(d), 0) + session

  const holiday = useMemo(() => nextHoliday(day), [day])
  const longWeekend = useMemo(() => nextLongWeekend(day), [day])
  const dayOff = nextDayOff(day)
  const payday = nextPayday(day, settings.payday)
  const untilOff = (second < from && second + 86400 <= to ? second + 86400 : second) < to ? to - (second < from && second + 86400 <= to ? second + 86400 : second) : 0

  const set = (patch: Partial<Settings>) => setSettings((s) => ({ ...s, ...patch }))

  function stop() {
    if (!active) return
    const seconds = Math.max(0, (now() - active.since) / 1000)
    setLog((all) => {
      const next = { ...all, [key]: { ...all[key], [active.kind]: (all[key]?.[active.kind] ?? 0) + seconds } }
      for (const old of Object.keys(next)) if (Number(old) < day - KEEP_DAYS) delete next[old]
      return next
    })
    setActive(null)
  }

  const activeKind = KINDS.find((k) => k.id === active?.kind)
  const topKind = KINDS.map((k) => ({ ...k, seconds: log[key]?.[k.id] ?? 0 })).sort((a, b) => b.seconds - a.seconds)[0]

  return (
    <div className="kit">
      <section className={`card slack-hero ${active ? 'on' : ''}`}>
        {active && activeKind ? (
          <>
            <span className="slack-label">
              {activeKind.icon} {activeKind.name}中，公司正在付錢給你
            </span>
            <strong className="kit-hero">NT$ {money(session * rate, 3)}</strong>
            <span className="muted">
              {duration(session)}
              {worth(session * rate) && `，已經賺到 ${worth(session * rate)}`}
            </span>
            <button type="button" onClick={stop}>
              回去工作
            </button>
          </>
        ) : (
          <>
            <span className="slack-label">{off ? `今天是${longLabel(day)}，放假` : finished ? '下班了，今天總共賺了' : worked > 0 ? '今天到現在賺了' : '還沒開始上班'}</span>
            <strong className="kit-hero">NT$ {money(worked * rate)}</strong>
            <span className="muted">
              {off
                ? '躺著就好，摸魚不算錢'
                : `每分鐘 NT$${money(rate * 60)}，眨一次眼 NT$${money(rate * 0.3, 3)}${worth(worked * rate) ? `，等於 ${worth(worked * rate)}` : ''}`}
            </span>
            {!off && (
              <div className="slack-bar" role="img" aria-label={`今天的工作完成 ${Math.floor((worked / paid) * 100)}%`}>
                <span style={{ width: `${(worked / paid) * 100}%` }} />
              </div>
            )}
          </>
        )}
      </section>

      <section className="kit-col">
        <h2>開始摸魚</h2>
        <div className="slack-kinds">
          {KINDS.map((k) => (
            <button
              key={k.id}
              type="button"
              className={active?.kind === k.id ? 'active' : ''}
              onClick={() => {
                stop()
                if (active?.kind === k.id) return
                setLastKind(k.id)
                setActive({ kind: k.id, since: now() })
              }}
            >
              <span aria-hidden="true">{k.icon}</span>
              {k.name}
              <small>{log[key]?.[k.id] ? duration(log[key][k.id]!) : '—'}</small>
            </button>
          ))}
        </div>
        <Stats
          items={[
            { label: '今天摸了', value: duration(slacked), hint: `公司付了 NT$${money(slacked * rate)}` },
            { label: '佔上班時間', value: `${((slacked / paid) * 100).toFixed(1)}%`, hint: slacked / paid > 0.25 ? '請低調一點' : slacked / paid > 0.08 ? '合理的休息' : '太認真了吧' },
            { label: `最近 ${KEEP_DAYS} 天`, value: `NT$${money(allTime * rate, 0)}`, hint: worth(allTime * rate) ?? '再接再厲' },
          ]}
        />
        {slacked > 1 && !active && (
          <CopyButton
            className="secondary"
            label="複製戰績"
            text={`我今天帶薪摸魚 ${duration(slacked)}（最愛${topKind.icon}${(KINDS.find((k) => k.id === (topKind.seconds ? topKind.id : lastKind)) ?? KINDS[0]).name}），公司付了我 NT$${money(slacked * rate)} 🐟`}
          />
        )}
      </section>

      <section className="kit-col">
        <h2>還要撐多久</h2>
        <Stats
          items={[
            off || untilOff === 0
              ? { label: '下班', value: '已經自由了', hint: '還開著這頁做什麼' }
              : { label: '下班', value: new Date(untilOff * 1000).toISOString().slice(11, 19), hint: `${settings.end} 準時走` },
            { label: '下次放假', value: dayOff === day ? '就是今天' : `${dayOff - day} 天`, hint: `星期${WEEKDAY_NAMES[weekday(dayOff)]}` },
            { label: '發薪日', value: payday === day ? '今天！' : `${payday - day} 天`, hint: longLabel(payday) },
            ...(holiday ? [{ label: holiday.name, value: `${holiday.day - day} 天`, hint: longLabel(holiday.day) }] : []),
            ...(longWeekend ? [{ label: `${longWeekend.days} 天連假`, value: `${longWeekend.day - day} 天`, hint: `${longLabel(longWeekend.day)}開始` }] : []),
          ]}
        />
      </section>

      <details className="card slack-settings">
        <summary>
          薪水與上班時間<span className="muted">（只存在這個瀏覽器，不會傳出去）</span>
        </summary>
        <div className="slack-form">
          <label>
            計薪方式
            <select value={settings.payType} onChange={(e) => set({ payType: e.target.value as Settings['payType'], pay: e.target.value === 'hour' ? 200 : 40000 })}>
              <option value="month">月薪</option>
              <option value="hour">時薪</option>
            </select>
          </label>
          <label>
            {settings.payType === 'month' ? '月薪' : '時薪'}（元）
            <input type="number" inputMode="numeric" min={0} value={settings.pay || ''} onChange={(e) => set({ pay: Math.max(0, Number(e.target.value)) })} />
          </label>
          <label>
            上班
            <input type="time" value={settings.start} onChange={(e) => e.target.value && set({ start: e.target.value })} />
          </label>
          <label>
            下班
            <input type="time" value={settings.end} onChange={(e) => e.target.value && set({ end: e.target.value })} />
          </label>
          <label>
            中午休息（分鐘）
            <input type="number" inputMode="numeric" min={0} max={180} value={settings.lunch} onChange={(e) => set({ lunch: Math.min(180, Math.max(0, Number(e.target.value))) })} />
          </label>
          <label>
            每月幾號發薪
            <input type="number" inputMode="numeric" min={1} max={31} value={settings.payday || ''} onChange={(e) => set({ payday: Math.min(31, Math.max(0, Number(e.target.value))) })} />
          </label>
        </div>
        <Check checked={extra} onChange={setExtra} hint="輪班、假日加班的人打開這個">
          放假的日子也照算
        </Check>
      </details>

      <p className="muted kit-notes">
        {settings.payType === 'month'
          ? `月薪除以這個月的 ${workdaysInMonth(day)} 個上班日（${fromDay(day).month} 月，已扣掉國定假日），再除以每天 ${(paid / 3600).toFixed(1).replace('.0', '')} 小時。`
          : '時薪除以 3,600 秒。'}
        關掉網頁計時也會繼續，記得回來按「回去工作」。
      </p>
    </div>
  )
}
