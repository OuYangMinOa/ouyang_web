// 睡眠定時：時間到之前慢慢變小聲。
import { useState } from 'react'
import { now, useNow } from '../../timer/clock'

export const CHOICES = [
  { value: '0', label: '不停' },
  { value: '15', label: '15 分' },
  { value: '30', label: '30 分' },
  { value: '60', label: '60 分' },
] as const
type Choice = (typeof CHOICES)[number]['value']
/** 最後這麼久慢慢變小聲 */
const FADE = 60_000

export interface Sleep {
  choice: Choice
  left: number | null
  /** 聲音要乘多少（0～1） */
  fade: number
  /** 時間到了 */
  over: boolean
  pick: (v: Choice) => void
}

/** `active`：聲音有沒有在播，沒有就不用一直算 */
export function useSleep(active: boolean): Sleep {
  const [choice, setChoice] = useState<Choice>('0')
  const [endAt, setEndAt] = useState<number | null>(null)
  const t = useNow(active && endAt !== null, 500)
  const left = endAt === null ? null : Math.max(0, endAt - t)
  return {
    choice,
    left,
    fade: left === null ? 1 : Math.min(1, left / FADE),
    over: left === 0,
    pick: (v) => {
      setChoice(v)
      setEndAt(v === '0' ? null : now() + Number(v) * 60_000)
    },
  }
}
