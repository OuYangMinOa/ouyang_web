/** 飯店的蓮蓬頭：轉了要等一下才有反應，而且剛好的溫度只有一點點寬 */
export type Shower = { temp: number; /** 還在水管裡的設定，[時間, 轉到哪] */ pipe: [number, number][]; t: number; calm: number; flush: number; note: string }
export const newShower = (): Shower => ({ temp: 18, pipe: [], t: 0, calm: 0, flush: 14, note: '水來了' })

/** 轉到 knob（0～100）最後會是幾度 */
export const steady = (knob: number) => 12 + 46 / (1 + Math.exp(-(knob - 61.7) / 3))
export const DELAY = 2.2
export const GOAL = 4

export function flow(s: Shower, knob: number, dt: number): Shower {
  const t = s.t + dt
  const pipe: [number, number][] = [...s.pipe, [t, knob]]
  while (pipe.length > 1 && pipe[1][0] <= t - DELAY) pipe.shift()
  // 有人沖馬桶：冷水被搶走，忽然變燙
  const flushing = t > s.flush && t < s.flush + 2.5
  const target = steady(pipe[0][1]) + (flushing ? 14 : 0)
  const temp = s.temp + (target - s.temp) * Math.min(1, dt * 2.6)
  const good = temp >= 37 && temp <= 41
  const note = flushing ? '有人沖了馬桶！' : temp > 47 ? '燙燙燙燙燙' : temp > 41 ? '有點燙' : good ? '就是這個溫度，不要動！' : temp > 28 ? '溫溫的，不夠熱' : '冰的！！'
  return { t, pipe, temp, note, calm: good ? s.calm + dt : 0, flush: t > s.flush + 2.5 ? t + 11 : s.flush }
}
