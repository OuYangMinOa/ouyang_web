/**
 * 格子路上怎麼走。和 backend/src/waterballs.rs 的 `walk`、`spiral` 一樣，要改兩邊一起改：
 * 用戶端照這個推算自己和別人的位置，走法不同畫面就會抖。
 */

import type { Dir } from './types'

export type Cell = [x: number, y: number]
export type Point = [x: number, y: number]

export const DIRS: Cell[] = [
  [0, 0],
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
]

/** 沿著格線走 `dist` 格：轉彎時先對齊那一排；被擋住、但偏向隔壁排而且隔壁走得過去，就順著滑過去 */
export function walk(open: (x: number, y: number) => boolean, at: Point, dir: Dir, dist: number): Point {
  const EPS = 1e-6
  if (dir === 0) return at
  const flat = dir === 2 || dir === 4
  const s = dir === 2 || dir === 3 ? 1 : -1
  let [a, b] = flat ? at : [at[1], at[0]]
  const free = (ca: number, cb: number) => (flat ? open(ca, cb) : open(cb, ca))
  while (dist > EPS) {
    const [ca, cb] = [Math.floor(a), Math.floor(b)]
    const off = b - (cb + 0.5)
    const t = off > 0 ? 1 : -1
    if (free(ca + s, cb)) {
      if (Math.abs(off) > EPS) {
        const m = Math.min(Math.abs(off), dist)
        b -= t * m
        dist -= m
        continue
      }
      const m = Math.min(Math.abs(ca + s + 0.5 - a), dist)
      a += s * m
      dist -= m
      continue
    }
    const left = (ca + 0.5 - a) * s
    if (left > EPS) {
      const m = Math.min(left, dist)
      a += s * m
      dist -= m
      continue
    }
    if (Math.abs(off) > EPS && free(ca, cb + t) && free(ca + s, cb + t)) {
      const m = Math.min(Math.abs(cb + t + 0.5 - b), dist)
      b += t * m
      dist -= m
      continue
    }
    break
  }
  return flat ? [a, b] : [b, a]
}

/** 從左上角順時針往內繞，漲潮照這個順序 */
export function spiral(w: number, h: number): Cell[] {
  const out: Cell[] = []
  let [x0, y0, x1, y1] = [0, 0, w - 1, h - 1]
  while (x0 <= x1 && y0 <= y1) {
    for (let x = x0; x <= x1; x++) out.push([x, y0])
    for (let y = y0 + 1; y <= y1; y++) out.push([x1, y])
    if (y1 > y0) for (let x = x1 - 1; x >= x0; x--) out.push([x, y1])
    if (x1 > x0) for (let y = y1 - 1; y > y0; y--) out.push([x0, y])
    ;[x0, y0, x1, y1] = [x0 + 1, y0 + 1, x1 - 1, y1 - 1]
  }
  return out
}
