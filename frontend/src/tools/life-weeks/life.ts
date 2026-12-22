import { fromDay, toDay, type Day } from '../../calendar/dates'

export type Stage = { name: string; from: number; /** 用哪個顏色 */ color: number }
export type Plan = { birth: string; years: number; work: number; retire: number }

/** 人生的階段；上學的年紀照臺灣的學制 */
export const stages = ({ work, retire }: Plan): Stage[] =>
  [
    { name: '學齡前', from: 0, color: 7 },
    { name: '國小', from: 6, color: 6 },
    { name: '國中高中', from: 12, color: 4 },
    { name: '讀書', from: 18, color: 2 },
    { name: '工作', from: work, color: 1 },
    { name: '退休', from: retire, color: 5 },
  ].filter((s, i, all) => i === all.length - 1 || s.from < all[i + 1].from)

const birthdayIn = (birth: Day, year: number): Day => {
  const b = fromDay(birth)
  // 2 月 29 日生的，平年算 3 月 1 日
  return toDay(year, b.month, b.day)
}

/** 第幾歲的第幾週（一年 52 格，多出來的一兩天算在最後一格） */
export function cellOf(birth: Day, day: Day): { age: number; week: number } {
  const start = fromDay(birth).year
  let age = fromDay(day).year - start
  if (birthdayIn(birth, start + age) > day) age--
  return { age, week: Math.min(51, Math.floor((day - birthdayIn(birth, start + age)) / 7)) }
}

/** 從今天到幾歲生日之前，還會遇到幾次「月/日」 */
export function timesLeft(birth: Day, today: Day, untilAge: number, month: number, date: number): number {
  const end = birthdayIn(birth, fromDay(birth).year + untilAge)
  let n = 0
  for (let y = fromDay(today).year; toDay(y, month, date) < end; y++) if (toDay(y, month, date) > today) n++
  return n
}
