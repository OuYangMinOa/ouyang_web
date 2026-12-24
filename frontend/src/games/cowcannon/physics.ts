/**
 * 走路、彈道、挖洞：和 backend/src/cowcannon.rs 一模一樣，用來預覽自己這一砲和播放時跟著挖洞。
 * 結果以伺服器為準（播完會換成伺服器的地面）。
 */

export const WIDTH = 1600
export const COL = 4
export const COLS = WIDTH / COL + 1
export const COW_H = 20
export const MAX_WALK = 110
const GRAVITY = 260
const MAX_SPEED = 690
const WIND_PULL = 5
const STEP = 1 / 120
const BARREL = 28
const STRIDE = 2
const CLIMB = 4.6

const round1 = (v: number) => Math.round(v * 10) / 10

export function height(ground: number[], x: number): number {
  if (!(x >= 0 && x <= WIDTH)) return 0
  const at = x / COL
  const i = Math.min(Math.floor(at), COLS - 2)
  const k = at - i
  return ground[i] * (1 - k) + ground[i + 1] * k
}

/** 炸一個圓：圓裡的土不見，上面的土塌下來 */
export function carve(ground: number[], x: number, y: number, r: number) {
  for (let i = 0; i < ground.length; i++) {
    const dx = i * COL - x
    if (Math.abs(dx) >= r) continue
    const half = Math.sqrt(r * r - dx * dx)
    const [low, high] = [y - half, y + half]
    if (ground[i] > high) ground[i] -= high - low
    else if (ground[i] > low) ground[i] = low
    ground[i] = round1(Math.max(0, ground[i]))
  }
}

/** 堆一座小土丘 */
export function heap(ground: number[], x: number, y: number, r: number) {
  for (let i = 0; i < ground.length; i++) {
    const dx = i * COL - x
    if (Math.abs(dx) >= r) continue
    const top = y + Math.sqrt(r * r - dx * dx)
    ground[i] = round1(Math.max(ground[i], Math.min(top, ground[i] + r * 1.3)))
  }
}

/** 從 `x` 走 `offset` 遠會停在哪；太陡或前面是水就停下來 */
export function walkTo(ground: number[], water: number, x: number, offset: number): number {
  let at = x
  const dir = Math.sign(offset)
  for (let i = 0; i < Math.floor(Math.abs(offset) / STRIDE); i++) {
    const next = at + dir * STRIDE
    const h = height(ground, next)
    if (h - height(ground, at) > CLIMB || h < water + 2) break
    at = next
  }
  return at
}

/** 砲口的位置 */
export function muzzle(x: number, y: number, angle: number): [number, number] {
  const a = (angle * Math.PI) / 180
  return [x + Math.cos(a) * BARREL, y + COW_H + Math.sin(a) * BARREL]
}

/** 預覽：這一砲頭 `secs` 秒會飛到哪（每 0.05 秒一點），碰到地面就停 */
export function preview(
  ground: number[],
  wind: number,
  from: { x: number; y: number },
  angle: number,
  power: number,
  secs: number,
): [number, number][] {
  const a = (angle * Math.PI) / 180
  const v = (MAX_SPEED * power) / 100
  let [x, y] = muzzle(from.x, from.y, angle)
  let [vx, vy] = [Math.cos(a) * v, Math.sin(a) * v]
  const out: [number, number][] = [[x, y]]
  for (let i = 1; i <= secs * 120; i++) {
    vx += wind * WIND_PULL * STEP
    vy -= GRAVITY * STEP
    x += vx * STEP
    y += vy * STEP
    if (y <= height(ground, x)) break
    if (i % 6 === 0) out.push([x, y])
  }
  return out
}
