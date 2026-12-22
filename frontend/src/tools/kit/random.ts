// 亂數：一種是「同一個名字每次都一樣」的（用文字當種子），一種是每次都不同的

/** 同一段文字永遠得到同一個 32 位元數字（FNV-1a 再攪拌一次） */
export function hashText(text: string): number {
  let h = 0x811c9dc5
  for (const byte of new TextEncoder().encode(text)) {
    h ^= byte
    h = Math.imul(h, 0x01000193)
  }
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}

export type Rng = {
  /** 0 ≤ 結果 < 1 */
  next: () => number
  /** 0 ≤ 結果 < n 的整數 */
  int: (n: number) => number
  /** from ≤ 結果 < to */
  range: (from: number, to: number) => number
  chance: (p: number) => boolean
  pick: <T>(list: readonly T[]) => T
  /** 抽 n 個不重複的 */
  sample: <T>(list: readonly T[], n: number) => T[]
  /** 依權重抽一個 */
  weighted: <T>(list: readonly T[], weight: (item: T) => number) => T
}

/** 有種子的亂數（mulberry32）：同一個種子抽出來的順序永遠一樣 */
export function createRng(seed: number): Rng {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 0x1_0000_0000
  }
  const int = (n: number) => Math.floor(next() * n)
  return {
    next,
    int,
    range: (from, to) => from + next() * (to - from),
    chance: (p) => next() < p,
    pick: (list) => list[int(list.length)],
    sample: (list, n) => {
      const pool = [...list]
      const out = []
      while (out.length < n && pool.length > 0) out.push(pool.splice(int(pool.length), 1)[0])
      return out
    },
    weighted: (list, weight) => {
      let left = next() * list.reduce((sum, item) => sum + weight(item), 0)
      for (const item of list) {
        left -= weight(item)
        if (left < 0) return item
      }
      return list[list.length - 1]
    },
  }
}

/** 給一個新的種子，每次都不同 */
export const freshSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]

/** 每次都不同的亂數 */
export const freshRng = () => createRng(freshSeed())

/** 隨便抽一個，但不要跟上一個一樣 */
export function pickOther<T>(list: readonly T[], last: T | undefined): T {
  const rest = list.length > 1 ? list.filter((x) => x !== last) : list
  return rest[Math.floor(Math.random() * rest.length)]
}
