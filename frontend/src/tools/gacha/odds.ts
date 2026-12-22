import type { Rng } from '../kit/random'

/** 抽到想要的：rate 是 %，soft 是第幾抽開始機率上升，hard 是保底（0 是沒有），want 是要幾張 */
export type Banner = { kind: 'hit'; rate: number; soft: number; hard: number; want: number }
/** 集滿一套：total 款，每款機會一樣 */
export type Series = { kind: 'set'; total: number }
export type Pool = Banner | Series

/** 上次中了之後的第 i 抽（從 1 開始）中獎的機率 */
export function chanceAt(b: Banner, i: number): number {
  const p = b.rate / 100
  if (b.hard && i >= b.hard) return 1
  // 從 soft 那一抽開始，每一抽都多一點，到保底剛好是 100%
  if (b.hard && b.soft && i >= b.soft) return p + ((1 - p) * (i - b.soft + 1)) / (b.hard - b.soft + 1)
  return p
}

const MAX = 30000

/** 第 n 個是「剛好在第 n 抽達成」的機率；加到 99.95% 為止 */
export function spread(pool: Pool): number[] {
  const out = [0]
  let done = 0
  if (pool.kind === 'set') {
    let have = new Float64Array(pool.total)
    have[0] = 1
    while (done < 0.9995 && out.length < MAX) {
      const next = new Float64Array(pool.total)
      let hit = 0
      have.forEach((p, j) => {
        const fresh = p * (1 - j / pool.total)
        next[j] += p - fresh
        if (j + 1 === pool.total) hit += fresh
        else next[j + 1] += fresh
      })
      have = next
      out.push(hit)
      done += hit
    }
    return out
  }
  // 沒有保底的話，每一抽都一樣，不用記上次中是多久以前
  const memory = pool.hard || 1
  let state = Array.from({ length: pool.want }, () => new Float64Array(memory))
  state[0][0] = 1
  const chance = Float64Array.from({ length: memory }, (_, i) => chanceAt(pool, i + 1))
  while (done < 0.9995 && out.length < MAX) {
    const next = Array.from({ length: pool.want }, () => new Float64Array(memory))
    let finished = 0
    state.forEach((row, j) =>
      row.forEach((p, i) => {
        if (!p) return
        const hit = p * chance[i]
        if (j + 1 === pool.want) finished += hit
        else next[j + 1][0] += hit
        if (p > hit) next[j][memory === 1 ? 0 : i + 1] += p - hit
      }),
    )
    state = next
    out.push(finished)
    done += finished
  }
  return out
}

export const within = (pdf: number[], n: number) => pdf.slice(0, n + 1).reduce((a, b) => a + b, 0)
/** 有 share 的人在幾抽以內達成 */
export function pullsFor(pdf: number[], share: number): number {
  let sum = 0
  for (let i = 0; i < pdf.length; i++) {
    sum += pdf[i]
    if (sum >= share) return i
  }
  return pdf.length - 1
}

/** 比多少人幸運：需要的抽數比你多的人，加上一半跟你一樣的 */
export const luckOf = (pdf: number[], used: number) => Math.max(0, Math.min(1, 1 - within(pdf, used) + (pdf[used] ?? 0) / 2))

export function verdict(luck: number): { name: string; note: string } {
  const list: [number, string, string][] = [
    [0.99, '系統親生的', '請低調，不要在群組裡貼截圖，會被踢出去。'],
    [0.9, '代抽一次五十', '朋友現在應該都把手機遞過來了。'],
    [0.7, '手氣不錯', '見好就收，下一抽就不一定了。'],
    [0.4, '平均值本人', '機率表就是照著你寫的。'],
    [0.2, '有一點點虧', '虧得不多，剛好夠抱怨一個下午。'],
    [0.05, '系統對你另有安排', '運氣守恆，下次等紅燈一定全部是綠的。'],
    [0, '保底是為你設計的', '謝謝你，讓別人的機率看起來好一點。'],
  ]
  const [, name, note] = list.find(([min]) => luck >= min)!
  return { name, note }
}

/** 模擬抽一次；since 是上次中了之後抽了幾次 */
export const pull = (b: Banner, since: number, rng: Rng) => rng.chance(chanceAt(b, since + 1))
