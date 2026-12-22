import { fromDay, toDay, weekday, type Day } from '../../calendar/dates'
import { lunarOf, lunarToDay } from '../../calendar/lunar'
import { addMonths } from '../date-calc/dateMath'
import { factors } from '../odd-clocks/clocks'

export type OddDay = { day: Day; title: string; note: string; icon: string; /** 越大越稀奇，同一天只留最稀奇的 */ rank: number }

/** 行星繞太陽一圈幾天 */
const PLANETS: [string, string, number, number[]][] = [
  ['水星', '🌑', 87.969, [50, 100, 150, 200, 250, 300, 400]],
  ['金星', '🌕', 224.701, [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 111, 123]],
  ['火星', '🔴', 686.98, [1, 5, 10, 15, 18, 20, 25, 30, 35, 40, 45, 50]],
  ['木星', '🟠', 4332.59, [1, 2, 3, 4, 5, 6, 7, 8]],
  ['土星', '🪐', 10759.22, [1, 2, 3]],
]

/** 後面直接接單位：「1 萬天」「1,500 天」 */
const big = (n: number) => (n % 1e8 === 0 ? `${n / 1e8} 億` : n % 1e4 === 0 ? `${n / 1e4} 萬` : `${n.toLocaleString()} `)

/** 從 start 開始算的怪日子；到 limit 為止 */
export function oddDays(start: Day, limit: Day): OddDay[] {
  const list: OddDay[] = []
  const add = (day: number, title: string, note: string, icon: string, rank: number) => {
    const d = Math.floor(day)
    if (d > start && d <= limit) list.push({ day: d, title, note, icon, rank })
  }

  // 幾天。第一天算第 1 天，跟交往紀念日的算法一樣
  for (const n of [100, 200, 300, 500, 1000, 1500, 2000, 3000, 5000, 7000, 8000, 10000, 15000, 20000, 25000, 30000, 35000, 40000]) add(start + n - 1, `第 ${big(n)}天`, n % 10000 === 0 ? '四個零，人生沒有幾次' : n % 1000 === 0 ? '整千，適合吃蛋糕' : '值得喝一杯的整數', n >= 10000 ? '🎆' : '🎉', n >= 10000 ? 9 : n % 1000 === 0 ? 6 : 3)
  for (const k of [1, 11, 111, 1111, 11111]) for (let d = 1; d <= 9; d++) if (k >= 111) add(start + k * d - 1, `第 ${(k * d).toLocaleString()} 天`, `${String(k * d).length} 個 ${d} 排排站`, '🎰', k === 11111 ? 10 : k === 1111 ? 7 : 4)
  for (const [n, note] of [[1234, '一二三四'], [2345, '二三四五'], [3456, '三四五六'], [4567, '四五六七'], [5678, '五六七八'], [6789, '六七八九'], [12345, '一二三四五，上山打老虎'], [23456, '同花順'], [9487, '就是八七'], [1314, '一生一世'], [5201, '我愛你一'], [2048, '2 的 11 次方'], [4096, '2 的 12 次方'], [8192, '2 的 13 次方'], [16384, '2 的 14 次方'], [10007, '最小的五位數質數']] as [number, string][]) add(start + n - 1, `第 ${n.toLocaleString()} 天`, note, '🔢', 5)

  // 幾週、幾個月
  for (const n of [100, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000]) add(start + n * 7, `滿 ${n.toLocaleString()} 週`, `已經過了 ${n.toLocaleString()} 個星期一`, '🗓️', n % 1000 === 0 ? 7 : 4)
  for (const n of [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]) add(addMonths(start, n), `滿 ${n} 個月`, `付了 ${n} 次電話費的概念`, '📱', n % 500 === 0 ? 6 : 3)

  // 時、分、秒（用出生那天的午夜算，最多差一天）
  for (const h of [1e4, 5e4, 1e5, 2e5, 3e5, 4e5, 5e5, 6e5, 7e5]) add(start + h / 24, `滿 ${big(h)}小時`, h === 1e4 ? '據說練習一萬小時就能變專家' : '其中三分之一在睡覺', '⏰', 5)
  for (const m of [1e6, 1e7, 2e7, 3e7, 4e7]) add(start + m / 1440, `滿 ${big(m)}分鐘`, '泡麵可以泡掉三分之一', '⏲️', 6)
  for (const s of [1e8, 5e8, 1e9, 1.5e9, 2e9, 2.5e9, 3e9]) add(start + s / 86400, `滿 ${big(s)}秒`, s === 1e9 ? '大約三十一歲又八個多月，一輩子大概只有兩次' : '眨眼就過了', '⚡', s === 1e9 ? 10 : 7)
  add(start + 1234567890 / 86400, '滿 1,234,567,890 秒', '大約三十九歲，一輩子只有這一次', '🎯', 10)

  // 別的行星上的生日
  for (const [name, icon, period, ages] of PLANETS) for (const n of ages) add(start + n * period, `${name}上滿 ${n} 歲`, `${name}一年是地球的 ${period < 365 ? `${Math.round(period)} 天` : `${(period / 365.25).toFixed(1)} 年`}`, icon, name === '土星' ? 8 : name === '木星' ? 7 : 4)

  const born = fromDay(start)
  const lunar = lunarOf(start)
  for (let age = 1; age <= 110; age++) {
    const birthday = toDay(born.year + age, born.month, born.day)
    if (birthday > limit) break
    // 國曆和農曆生日撞在一起，通常十九年一次
    if (lunar && !lunar.leap && lunarToDay(lunar.year + age, lunar.month, lunar.day) === birthday) add(birthday, `國曆和農曆生日同一天`, `${age} 歲這一年，蛋糕可以只買一次`, '🥮', 9)
    if (age % 9 === 0 && String(age).length === 2 && age % 11 === 0) add(birthday, `${age} 歲`, '兩位數一樣的歲數', '👯', 5)
    if (weekday(birthday) === 6) add(birthday, `${age} 歲生日在星期六`, '不用請假就能慶祝', '🥳', 2)
    if (age === born.day) add(birthday, `黃金生日`, `${born.day} 號滿 ${age} 歲，一輩子一次`, '👑', 9)
  }

  // 同一天只留最稀奇的
  const byDay = new Map<Day, OddDay>()
  for (const item of list) if ((byDay.get(item.day)?.rank ?? -1) < item.rank) byDay.set(item.day, item)
  return [...byDay.values()].sort((a, b) => a.day - b.day)
}

/** 今天是第幾天，有什麼特別的 */
export function todayNote(n: number): string {
  if (n < 1) return ''
  const f = factors(n)
  const s = String(n)
  if (n > 1 && f.length === 1) return `${n.toLocaleString()} 是質數，今天只能被 1 和自己整除`
  if (n > 10 && s === [...s].reverse().join('')) return `${n.toLocaleString()} 正著念、倒著念都一樣`
  if (Number.isInteger(Math.sqrt(n))) return `${n.toLocaleString()} 是 ${Math.sqrt(n)} 的平方`
  if (new Set(s).size === 1 && s.length > 1) return `${s.length} 個 ${s[0]}，去買刮刮樂`
  return `${n.toLocaleString()} = ${f.join(' × ')}`
}
