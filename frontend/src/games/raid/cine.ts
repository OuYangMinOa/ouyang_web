// 運鏡：開場首領醒過來、打倒牠的那一刻，鏡頭擺在哪都寫在這裡；什麼時候演、能不能跳過由 game.ts 決定。
// 換階段時玩家還在打，鏡頭不搶：只像放大招那樣拉遠一點（game.ts 的 `ultT`）。
//
// 位置都照巨像算：`a` 是繞著牠的角度（0 是牠面對的方向）、`r` 是離牠幾公尺、`y` 是鏡頭多高，看著中軸上 `to` 公尺高的地方，
// `fov` 是視角幾度、`roll` 是歪多少。一個鏡頭從頭到尾等速走完，下一個直接切過去。
import { MathUtils, Vector3, type PerspectiveCamera } from 'three'

type Key = { t: number; a: number; r: number; y: number; to: number; fov: number; roll: number }
/** 一個鏡頭的第一格和最後一格（`t` 是秒） */
export type Take = readonly [Key, Key]

/** 開場（`t` 是比賽時間，0 是開打）：貼著地板看牠睡著 → 眼睛亮起來的特寫 → 往後拉，最後接到自己背後 */
export const WAKE: readonly Take[] = [
  [
    { t: -6, a: 0.78, r: 26, y: 1, to: 9.2, fov: 53, roll: 0.04 },
    { t: -4.15, a: 0.42, r: 21, y: 1.7, to: 11.4, fov: 50, roll: 0.01 },
  ],
  [
    { t: -4.15, a: -0.42, r: 9, y: 11.6, to: 15.7, fov: 46, roll: -0.05 },
    { t: -2.75, a: -0.16, r: 10.5, y: 13, to: 16.6, fov: 46, roll: -0.01 },
  ],
  [
    { t: -2.75, a: 0.05, r: 14, y: 13.2, to: 14.5, fov: 52, roll: 0 },
    { t: -1.2, a: 0, r: 25, y: 7, to: 11, fov: 58, roll: 0 },
  ],
]
/** 參商的開場：貼著地板看兩尊閉著眼睛、手快要碰到 → 臉和手的特寫，睜開眼 → 被扯開，拉回自己背後 */
export const WAKE_TWINS: readonly Take[] = [
  [
    { t: -6, a: 0.5, r: 27, y: 0.9, to: 10.4, fov: 50, roll: 0.03 },
    { t: -4.6, a: 0.24, r: 21, y: 2.2, to: 13, fov: 46, roll: 0.01 },
  ],
  [
    { t: -4.6, a: 0.03, r: 17.5, y: 15.6, to: 15.6, fov: 37, roll: -0.03 },
    { t: -3.2, a: -0.03, r: 15, y: 16.6, to: 16, fov: 35, roll: 0.02 },
  ],
  [
    { t: -3.2, a: 0.1, r: 18, y: 11, to: 11.5, fov: 60, roll: -0.03 },
    { t: -1.2, a: 0, r: 27, y: 6, to: 10.5, fov: 58, roll: 0 },
  ],
]
/** 開場：什麼時候開始往自己背後拉、什麼時候到（秒） */
export const WAKE_HOME = -2.7
export const WAKE_END = -1.35
/** 開場：眼睛什麼時候亮、什麼時候吼（毫秒，比賽時間） */
export const WAKE_EYES = -4050
export const WAKE_ROAR = -1050

/** 打倒牠的特寫（`t` 是打倒之後幾秒）：從自己那一邊看牠仰頭、光從裂縫裡射出來 */
export const FALL: readonly Take[] = [
  [
    { t: 0, a: 0.62, r: 19.5, y: 7.6, to: 14.2, fov: 47, roll: 0.07 },
    { t: 1.5, a: 0.42, r: 16, y: 10.4, to: 15.5, fov: 46, roll: 0.02 },
  ],
]
/** 打倒參商的特寫：眼睛碎掉、額頭靠上額頭，慢慢拉開看著祂們散成光 */
export const REST: readonly Take[] = [
  [
    { t: 0, a: 0.16, r: 20, y: 12.4, to: 15.6, fov: 44, roll: 0.05 },
    { t: 2.3, a: -0.05, r: 14.6, y: 15.4, to: 15.8, fov: 40, roll: 0 },
  ],
]
/** 參商：特寫演多久、倒下之後幾秒開始散成光（之後的時間都從這裡算） */
export const REST_CLOSE = 2.3
export const REST_AWAY = 2
/** 最後一擊留在場上的煙和冰晶，這段時間裡走快幾倍：不要擋住額頭靠上額頭 */
export const REST_CLEAR = 0.55
export const REST_HURRY = 4
/** 特寫演多久；炸開之後幾秒鏡頭開始升起來、幾秒出大字、幾秒換結算面板 */
export const FALL_CLOSE = 1.5
export const BLAST_CRANE = 1.5
export const BLAST_TITLE = 1.1
export const BLAST_PANEL = 3.7
/** 全滅：幾秒出大字、幾秒換結算面板 */
export const LOST_TITLE = 0.5
export const LOST_PANEL = 2.8
/** 最後一擊之後這幾秒按什麼都不算跳過（大家都還在按攻擊） */
export const SKIP_LOCK = 1.4

const aim = new Vector3()

/** 鏡頭擺到 `takes` 在 `t` 秒的位置；`face` 是巨像面對的方向，`side` 是 -1 的話左右相反。回傳視角幾度 */
export function film(cam: PerspectiveCamera, takes: readonly Take[], t: number, face: number, side = 1): number {
  let take = takes[0]
  for (const next of takes) if (t >= next[0].t) take = next
  const [from, to] = take
  const k = MathUtils.clamp((t - from.t) / (to.t - from.t), 0, 1)
  const at = (key: 'a' | 'r' | 'y' | 'to' | 'fov' | 'roll') => from[key] + (to[key] - from[key]) * k
  const a = face + side * at('a')
  cam.position.set(Math.sin(a) * at('r'), at('y'), Math.cos(a) * at('r'))
  cam.lookAt(aim.set(0, at('to'), 0))
  // 手持的感覺：很慢、很小的晃
  cam.rotateZ(side * at('roll') + Math.sin(t * 1.7) * 0.006)
  cam.rotateX(Math.sin(t * 2.3 + 1) * 0.003)
  return at('fov')
}

/**
 * 低低地站在 (x, z) 那個人背後看巨像：人在畫面的三分之一、牠在正中間。離得越遠鏡頭越長（視角越窄），牠在畫面上都差不多大。
 * `back` 是退到人後面幾公尺、`shift` 是往旁邊偏幾公尺；`kick` 是炸開時鏡頭被往後推多少（0～1）。回傳視角幾度
 */
export function behind(cam: PerspectiveCamera, x: number, z: number, back: number, shift: number, kick: number, t: number): number {
  const r = Math.max(0.001, Math.hypot(x, z))
  const nx = x / r
  const nz = z / r
  const d = back + kick * 3.2
  cam.position.set(x + nx * d + nz * shift, 1.3 + kick * 1.5, z + nz * d - nx * shift)
  cam.lookAt(aim.set(0, 9.6 + kick * 1.4, 0))
  cam.rotateZ(0.02 * Math.sin(t * 0.9) + 0.02)
  const far = Math.hypot(cam.position.x, cam.position.z)
  return MathUtils.clamp(MathUtils.radToDeg(2 * Math.atan(16.4 / far)), 36, 70) + kick * 7
}
