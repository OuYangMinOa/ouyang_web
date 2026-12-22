import { daysInMonth, fromDay, toDay, type Day } from '../../calendar/dates'
import { isDayOff, marksOf } from '../../calendar/holidays'

export type Settings = {
  /** 月薪或時薪 */
  payType: 'month' | 'hour'
  pay: number
  start: string
  end: string
  /** 午休從 12:00 開始幾分鐘，不算薪水 */
  lunch: number
  payday: number
}

export const DEFAULTS: Settings = { payType: 'month', pay: 40000, start: '09:00', end: '18:00', lunch: 60, payday: 5 }

export const isSettings = (v: unknown): v is Settings => {
  const s = v as Settings
  return (
    !!s &&
    (s.payType === 'month' || s.payType === 'hour') &&
    [s.pay, s.lunch, s.payday].every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    [s.start, s.end].every((t) => /^\d\d:\d\d$/.test(t))
  )
}

const LUNCH_START = 12 * 3600

const seconds = (time: string) => {
  const [h, m] = time.split(':').map(Number)
  return h * 3600 + m * 60
}

/** 這個月（date 所在的月份）要上幾天班 */
export function workdaysInMonth(day: Day): number {
  const { year, month } = fromDay(day)
  let count = 0
  for (let d = 1; d <= daysInMonth(year, month); d++) if (!isDayOff(toDay(year, month, d))) count++
  return count
}

/** 上班的起訖（從當天 0 點算的秒數）；下班比上班早就是跨過午夜的夜班 */
export function shift(s: Settings) {
  const from = seconds(s.start)
  const end = seconds(s.end)
  const to = end > from ? end : end + 86400
  const lunch = Math.max(0, Math.min(to, LUNCH_START + s.lunch * 60) - Math.max(from, LUNCH_START))
  return { from, to, lunch, paid: Math.max(1, to - from - lunch) }
}

/** 上班到現在，扣掉午休，實際工作了幾秒 */
export function workedSeconds(s: Settings, second: number): number {
  const { from, to } = shift(s)
  // 夜班過了午夜：用前一天的時間軸算
  const t = Math.min(to, second < from && second + 86400 <= to ? second + 86400 : second)
  if (t <= from) return 0
  const lunch = Math.max(0, Math.min(t, LUNCH_START + s.lunch * 60) - Math.max(from, LUNCH_START))
  return t - from - lunch
}

/** 每秒值多少錢；月薪用這個月真正的上班天數去分 */
export const perSecond = (s: Settings, day: Day) =>
  s.payType === 'hour' ? s.pay / 3600 : s.pay / Math.max(1, workdaysInMonth(day)) / shift(s).paid

/** 下一個發薪日；那個月沒有這天（例如 31 號）就是月底 */
export function nextPayday(day: Day, payday: number): Day {
  const { year, month } = fromDay(day)
  for (let i = 0; i < 2; i++) {
    const y = year + Math.floor((month - 1 + i) / 12)
    const m = ((month - 1 + i) % 12) + 1
    const d = toDay(y, m, Math.min(Math.max(1, payday), daysInMonth(y, m)))
    if (d >= day) return d
  }
  return day
}

/** 今天之後第一個國定假日 */
export function nextHoliday(day: Day): { day: Day; name: string } | null {
  for (let d = day + 1; d < day + 400; d++) {
    const mark = marksOf(d).find((m) => m.kind === 'holiday')
    if (mark) return { day: d, name: mark.detail ? `${mark.detail}補假` : mark.name }
  }
  return null
}

/** 下一段連續放假：從哪天開始、放幾天（只算三天以上的） */
export function nextLongWeekend(day: Day): { day: Day; days: number } | null {
  for (let d = day + 1; d < day + 400; d++) {
    if (!isDayOff(d) || isDayOff(d - 1)) continue
    let days = 1
    while (isDayOff(d + days)) days++
    if (days >= 3) return { day: d, days }
    d += days
  }
  return null
}

export const nextDayOff = (day: Day): Day => {
  let d = day
  while (!isDayOff(d)) d++
  return d
}

/** 換算成大家有感的東西（大約的街價） */
export const GOODS = [
  { icon: '🥚', name: '茶葉蛋', unit: '顆', price: 13 },
  { icon: '🧋', name: '珍奶', unit: '杯', price: 65 },
  { icon: '🍗', name: '雞排', unit: '片', price: 95 },
  { icon: '🍱', name: '便當', unit: '個', price: 110 },
  { icon: '🍲', name: '小火鍋', unit: '鍋', price: 250 },
  { icon: '🎬', name: '電影票', unit: '張', price: 330 },
  { icon: '🍣', name: '吃到飽', unit: '客', price: 900 },
  { icon: '👟', name: '球鞋', unit: '雙', price: 3200 },
  { icon: '📱', name: '新手機', unit: '支', price: 30000 },
] as const

/** 挑一個數量看起來剛好的東西 */
export function worth(money: number): string | null {
  const item = GOODS.findLast((g) => money >= g.price)
  if (!item) return null
  const n = money / item.price
  return `${item.icon} ${n >= 10 ? Math.floor(n) : Number(n.toFixed(1))} ${item.unit}${item.name}`
}
