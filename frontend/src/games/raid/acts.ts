// 參商的每一招怎麼演（從 `scripts/raid-twins/moves.py` 的分鏡搬過來，時間照 `raid/twins.rs`）。
// 每個函式把「出招後第 `s` 秒」的姿勢寫進 `out`；座標是出招那一尊自己面前（+z），要打的地方也先換成那樣。
import { AT, blend, curve, EASE, inSky, mirror, pose, shangDown, shenDown, swing, track, type Frames, type Pose, type PoseSpec } from './poses'

const PI = Math.PI
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
const ease = (x: number) => EASE.io(clamp(x, 0, 1))
const mix = (a: number, b: number, k: number) => a + (b - a) * k
const flip = (keys: Frames): Frames => keys.map(([t, p, e]) => [t, mirror(p), e] as const)

/** 地上的一點（出招那一尊面前的座標） */
export type Spot = { x: number; z: number }

/** 身體和手跟著要打的地方挪；身體只跟一部分的左右 */
function carry(p: Pose, dx: number, dz: number, k: number, wide = 0.55) {
  p[AT.waist] += dx * wide * k
  p[AT.waist + 2] += dz * k
  for (const at of [AT.L, AT.R, AT.eye]) {
    p[at] += dx * k
    p[at + 2] += dz * k
  }
}

// ───────────────────────── 沒在出招 ─────────────────────────

export const SHANG_SKY = pose(inSky(0, 13.2), { angry: 0.4 })
export const SHEN_SKY = pose(inSky(0, 12), { angry: 0.55 })
export const SHANG_LIES = shangDown()
export const SHEN_LIES = shenDown()
/** 天上那一尊彎下來的時候，倒著的往井的另一邊滑開一點 */
export const SHANG_BACK = pose(SHANG_LIES, { waist: [0, 1.5, -4.6], L: [-7, 0.85, 3], R: [7, 0.85, 2] })
export const SHEN_BACK = pose(SHEN_LIES, { waist: [0, 1.4, -4.5], L: [5.4, 0.9, 5], R: [-5.4, 0.9, 4] })

// ───────────────────────── 商 ─────────────────────────

/** 流火：兩手舉高召喚，手一揮、跟著火雨掃過去。`end` 是整招多長 */
const raised = pose(SHANG_SKY, {
  waist: [0, 14.4, -2.5], pitch: -0.1, chest: [0, -0.16, 0], L: [5, 23.6, -1], R: [-5, 23.6, -1], Lf: [0.25, 1, 0.1], Rf: [-0.25, 1, 0.1], Lp: [-0.7, 0, 0.6], Rp: [0.7, 0, 0.6],
  Lpole: [1, 0, -0.3], Rpole: [-1, 0, -0.3], eye: [0, 24, 20], flare: 0.16, mouth: 0.3, spin: 0.6, glow: 1.3,
})
const order = pose(SHANG_SKY, {
  waist: [0, 12.8, -0.5], pitch: 0.26, L: [6.8, 13.2, 5.4], R: [-6.4, 17, 5], Lf: [0.6, -0.35, 0.8], Lp: [0.1, -1, 0.1], Rf: [-0.3, 0.4, 1], Rp: [0, -0.8, 0.6], eye: [0, 0, 24], flare: 0.2, spin: 1.6, mouth: 0.15,
})
const swept = pose(order, { waist: [0.8, 13, -0.5], yaw: -0.3, L: [4.4, 16.6, 6.2], R: [-8, 13.6, 3.4], Rf: [-1, -0.2, 0.3], eye: [-10, 0, 24], spin: 2.8 })
const RAIN: Frames = [[0, SHANG_SKY], [0.85, raised, 'out'], [1.1, raised], [1.42, order, 'in'], [3.6, swept], [4.9, pose(swept, { spin: 3.6, waist: [0.8, 13.3, -0.8] })]]
const RAIN_BACK = flip(RAIN)
export function rain(out: Pose, s: number, end: number, hand: number) {
  const u = s <= 1.42 ? s : 1.42 + ((s - 1.42) * 2.18) / Math.max(1, end - 1.97)
  track(out, hand === 1 ? RAIN : RAIN_BACK, u)
}

/** 曳光：兩手捧著心口的火，往 `at` 射出去。`fired` 是射出去之後幾秒（還沒是負的）、`left` 是還要射幾秒 */
export function drag(out: Pose, s: number, fired: number, left: number, at: Spot, t: number) {
  const w = clamp(Math.atan2(at.x, at.z), -1.4, 1.4) * 0.92
  const sin = Math.sin(w)
  const cos = Math.cos(w)
  const q = ease((s - 0.1) / 0.7)
  const shot = ease((fired + 0.06) / 0.1) * ease(1 + left / 0.4)
  const high = 15.4 + 0.05 * Math.sin(t * 70) * shot
  const wide = mix(5.6, 1.75, q) + shot * 0.75
  const far = mix(3, 4.7, q) + shot * 0.5
  out.set(SHANG_SKY)
  out[AT.waist + 1] = 13 - 0.3 * shot
  out[AT.waist + 2] = -1 - 0.6 * shot
  out[AT.yaw] = w
  out[AT.pitch] = 0.1 + 0.12 * shot
  const put = (key: keyof PoseSpec, x: number, y: number, z: number, lift = 0) => {
    const i = AT[key]
    out[i] = x * cos + z * sin
    out[i + 1] = y
    out[i + 2] = -x * sin + z * cos + lift
  }
  put('L', wide, high, far, -1)
  put('R', -wide, high, far, -1)
  put('Lf', mix(0.9, 0.15, q), 0.25, 1)
  put('Rf', mix(-0.9, -0.15, q), 0.25, 1)
  put('Lp', -1, 0, 0.35 * shot)
  put('Rp', 1, 0, 0.35 * shot)
  put('Lpole', 1, -0.6, -0.4)
  put('Rpole', -1, -0.6, -0.4)
  out[AT.Lc] = out[AT.Rc] = 0.12
  out.set([at.x, 0, at.z], AT.eye)
  out[AT.angry] = 0.7
  out[AT.mouth] = 0.35 * shot
  out[AT.spin] = 2.2 * s + 3 * ease(s - 0.4)
  out[AT.flare] = 0.12 + 0.1 * shot
  out.set([0.9, 0.12, 0, 0.3 * shot, -0.9 * shot], AT.hair)
  out[AT.open] = 0.55 * q + 0.45 * shot
  out[AT.glow] = 1 + 0.6 * shot
}

/** 墜星：往上收、頭下腳上砸下來、撐起來喘（胸口開著） */
const FALL_AT: Spot = { x: 1.5, z: 17.5 }
const fallUp = pose(SHANG_SKY, { waist: [0, 14, -1] })
const fallHigh = pose(fallUp, {
  waist: [0, 21.5, -5], pitch: -0.35, spine: [0, -0.2, 0], chest: [0, -0.25, 0], L: [3, 30, -3], Lf: [0, 1, 0.1], Lp: [-1, 0, 0], R: [-3, 30, -3], Rf: [0, 1, 0.1], Rp: [1, 0, 0],
  Lpole: [1, 0, -0.5], Rpole: [-1, 0, -0.5], flare: 0.3, eye: [0, 10, 30], hair: [0.8, 0.5, 0, -0.6, 0], bulge: 1.2, glow: 1.4,
})
const fallOver = pose(fallHigh, {
  waist: [0.4, 24, 3], pitch: 1.65, spine: [0, 0.15, 0], chest: [0, 0.1, 0], L: [2, 24, 14], R: [-1.4, 24, 14], Lf: [0, -0.2, 1], Rf: [0, -0.2, 1], Lp: [-0.4, -1, 0], Rp: [0.4, -1, 0],
  eye: [1.5, 0, 17], flare: -0.1, hair: [0.6, 0, 0, 1, -1.2], bulge: 0.3,
})
const fallDown = pose(fallOver, { waist: [1.3, 9.5, 12], pitch: 2.45, L: [3, 1, 18.5], R: [0.2, 1, 18.5], Lf: [0.1, -0.9, 0.5], Rf: [-0.1, -0.9, 0.5], hair: [0.4, -0.2, 0, 1.6, -1], glow: 1.8 })
const fallLow = pose(SHEN_LIES, {
  waist: [1, 3, 9.5], pitch: 1.15, L: [7, 0.9, 17.2], R: [-4.8, 0.9, 16.4], eye: [1, 0, 30], angry: 0, sorrow: 0.5, blink: 0.4, open: 0, hair: [0.5, 0.6, 0, 0, 0.2], flare: 0.25, glow: 1,
})
/** 商撐在地上喘：胸口開著（墜星之後、韌性打滿跌下來都是這個樣子） */
const fallRest = pose(fallLow, { waist: [0.8, 3.6, 8.2], pitch: 0.95, chest: [0, -0.62, 0], eye: [2, 6, 34], open: 1, blink: 0.1, sorrow: 0.4 })
const FALL: Frames = [
  [0, fallUp], [0.75, fallHigh, 'out'], [1.35, fallOver], [2, fallDown, 'slam'], [2.1, fallLow, 'out'], [2.9, fallLow], [3.5, fallRest], [4.75, pose(fallRest, { waist: [0.8, 3.75, 8.1] })],
  [5.2, pose(fallRest, { waist: [0.6, 6.5, 5], pitch: 0.6, open: 0.6, L: [7, 5, 12], R: [-5.4, 5, 11.4] })],
]
export function fall(out: Pose, s: number, at: Spot | null) {
  track(out, FALL, s)
  if (at) carry(out, at.x - FALL_AT.x, at.z - FALL_AT.z, curve([[0.75, 0], [1.35, 0.5], [2, 1, 'slam'], [4.75, 1], [5.2, 0.8]], s), 1)
}

// ───────────────────────── 參 ─────────────────────────

/** 交掌：左右輪流拍，最後兩掌一起。`hits` 是每一掌打在哪（還沒決定的是 null）、`at` 是幾秒 */
const palmBase = pose(null, {
  waist: [0, 9.6, 0.5], pitch: 0.35, chest: [0, 0.1, 0], eye: [0, 1, 20], angry: 0.6, L: [6.6, 11.5, 4.5], R: [-6.6, 11.5, 4.5], Lc: 0.35, Rc: 0.35, Ls: 0.9, Rs: 0.9, Lpole: [1, -0.6, -0.5], Rpole: [-1, -0.6, -0.5],
})
const upR = pose(palmBase, { waist: [0.8, 10.4, 0], yaw: -0.42, pitch: 0.12, roll: -0.1, R: [-5.6, 20, 1], Rf: [-0.1, 1, 0.15], Rp: [0.1, 0, 1], Rpole: [-1, 0, -0.4], L: [6.4, 9.5, 6], flare: 0.08 })
const hitR = pose(palmBase, {
  waist: [-0.8, 6, 6.5], yaw: 0.34, pitch: 1, roll: 0.16, R: [-5, 1.15, 12.2], Rf: [-0.2, -0.12, 1], Rp: [0, -1, 0], Rx: 1, Rpole: [-1, 0.7, -0.3], L: [5.5, 9.5, 6], Lpole: [1, 0.2, -1], Rc: 0.05,
  flare: 0.22, eye: [-4, 0, 18], hair: [0.8, 0.1, 0, 0.6, -0.6],
})
const upBoth = pose(palmBase, {
  waist: [0, 12, -0.5], pitch: -0.12, chest: [0, -0.15, 0], L: [4.2, 21.6, 0], R: [-4.2, 21.6, 0], Lf: [0.1, 1, 0.1], Rf: [-0.1, 1, 0.1], Lp: [-0.2, 0, 1], Rp: [0.2, 0, 1], Lpole: [1, 0, -0.4], Rpole: [-1, 0, -0.4], flare: 0.1,
})
const hitBoth = pose(palmBase, {
  waist: [0, 5.2, 7], pitch: 1.12, L: [2.6, 1.15, 12.4], R: [-2.6, 1.15, 12.4], Lf: [0.15, -0.1, 1], Rf: [-0.15, -0.1, 1], Lp: [0, -1, 0], Rp: [0, -1, 0], Lx: 0.8, Rx: 0.8, Lpole: [1, 0.6, -0.3], Rpole: [-1, 0.6, -0.3],
  Lc: 0.05, Rc: 0.05, flare: 0.25, eye: [0, 1, 26], hair: [0.8, 0.1, 0, 0.6, -0.6],
})
const hitRest = pose(hitBoth, { waist: [0, 6.6, 5.4], pitch: 0.85, Lx: 0.2, Rx: 0.2, eye: [0, 3, 30] })
const PALMS = { R: [upR, hitR], L: [mirror(upR), mirror(hitR)], both: [upBoth, hitBoth] } as const
const A = pose(null, {})
const B = pose(null, {})
export function palms(out: Pose, s: number, hits: readonly (Spot | null)[], at: readonly number[], hand: number) {
  const last = at.length - 1
  let i = 0
  while (i < last && s > at[i] + 0.19) i++
  /** 第 `k` 掌打在地上的樣子 */
  const landed = (to: Pose, k: number) => {
    const right = (k % 2 === 0) === (hand === 1)
    const kind = k === last ? 'both' : right ? 'R' : 'L'
    to.set(PALMS[kind][1])
    const hit = hits[k]
    if (hit) carry(to, hit.x - (kind === 'both' ? 0 : right ? -5 : 5), hit.z - 13.2, 1)
    return kind
  }
  const kind = landed(B, i)
  const up = PALMS[kind][0]
  const T = at[i]
  const start = i ? at[i - 1] + 0.19 : 0
  const ready = T - (i === last ? 0.42 : i ? 0.33 : 0.43)
  if (s < ready) {
    if (i) landed(A, i - 1)
    else A.set(palmBase)
    blend(out, A, up, i ? EASE.io(clamp((s - start) / (ready - start), 0, 1)) : EASE.out(clamp(s / ready, 0, 1)))
  } else if (s < T) blend(out, up, B, EASE.slam(clamp((s - T + 0.2) / 0.2, 0, 1)))
  else if (i < last || s < T + 0.55) out.set(B)
  else {
    A.set(hitRest)
    const hit = hits[i]
    if (hit) carry(A, hit.x, hit.z - 13.2, 0.8)
    blend(out, B, A, ease((s - T - 0.55) / 1))
  }
}

/** 星脈：兩爪插進地裡，往上一掀，水晶竄出來 */
const ridgeAir = pose(inSky(0, 11.5), { angry: 0.6 })
const ridgeUp = pose(ridgeAir, {
  waist: [0, 13.2, -1], pitch: -0.18, chest: [0, -0.18, 0], L: [5.4, 21.8, 0], R: [-5.4, 21.8, 0], Lf: [0.2, 1, 0.3], Rf: [-0.2, 1, 0.3], Lp: [-0.3, -0.2, 1], Rp: [0.3, -0.2, 1], Lpole: [1, 0, -0.5], Rpole: [-1, 0, -0.5],
  Lc: 0.45, Rc: 0.45, Ls: 1, Rs: 1, flare: 0.12, mouth: 0.4,
})
const ridgeLow = pose(SHEN_LIES, {
  waist: [0, 4.4, 4.2], pitch: 1.1, spine: [0, -0.15, 0], chest: [0, -0.25, 0], L: [3.7, 1, 11.4], R: [-3.7, 1, 11.4], Lf: [0.1, -0.92, 0.45], Rf: [-0.1, -0.92, 0.45], Lp: [0, -0.45, -0.9], Rp: [0, -0.45, -0.9],
  Lx: 0.6, Rx: 0.6, Lc: 0.25, Rc: 0.25, open: 0.4, flare: 0.22, eye: [0, 1, 30], hair: [0.8, 0.2, 0, 0.4, -0.4],
})
const heave = pose(ridgeLow, { waist: [0, 5.2, 3.2], pitch: 0.92, chest: [0, -0.45, 0], eye: [0, 4, 30], mouth: 0.6, angry: 0.9, open: 1, flare: 0.3, glow: 1.5 })
const RIDGES: Frames = [[0, ridgeAir], [0.68, ridgeUp, 'out'], [0.78, ridgeUp], [0.95, ridgeLow, 'slam'], [1.85, pose(ridgeLow, { waist: [0, 4.1, 4.4] })], [2.15, heave, 'out'], [3.9, pose(heave, { waist: [0, 5.4, 3], glow: 1 })]]
export const ridges = (out: Pose, s: number) => void track(out, RIDGES, s)

/** 伐：從胸口拔出劍，貼著地掃過去（困難再掃回來），再從頭頂劈下來 */
const bladeAir = pose(inSky(0, 11.6), { angry: 0.6 })
const draw = pose(bladeAir, { waist: [0, 11.8, -0.4], R: [0.6, 13.6, 4.6], Rf: [1, -0.1, 0.3], Rp: [0, 0, -1], Rpole: [-1, -0.7, 0.2], Rc: 0.7, L: [6.6, 12, 4], eye: [0, 8, 20], pitch: 0.06 })
const drawn = pose(bladeAir, {
  waist: [0.4, 12.4, -0.6], yaw: -0.35, pitch: 0.02, R: [-6.4, 17.6, 2], Rf: [-0.3, 0.2, 1], Rp: [0.9, 0.1, 0.2], Rpole: [-1, -0.4, -0.3], Rc: 0.9, L: [6, 13.2, 6], Lf: [0.4, 0.2, 1], Lp: [0, -0.8, 0.5], eye: [-2, 0, 22], flare: 0.1, glow: 1.4,
})
const ready = pose(drawn, { waist: [1.2, 8.8, 1.2], yaw: -0.75, pitch: 0.42, roll: -0.05, R: [-8, 4.6, 0.8], Rf: [0, -1, 0], Rp: [0.2, 0, 1], L: [3, 8.6, 8.6], Lf: [-0.2, 0, 1], eye: [0, 0, 24], flare: 0.16 })
const after = pose(ready, { waist: [-1, 8.6, 1.4], yaw: 0.85, pitch: 0.44, R: [7.4, 5, 3], Rf: [0, -1, 0], Rp: [-0.2, 0, -1], Rpole: [-0.4, 0.2, 1], L: [6.8, 9.5, -1.5], Lpole: [1, 0, -1], flare: 0.26, hair: [0.8, 0.1, -1.2, 0.1, -0.2] })
const over = pose(bladeAir, {
  waist: [0, 12.2, -1], pitch: -0.14, chest: [0, -0.16, 0], R: [-1, 22, -1], L: [1.4, 21, -1], Rf: [0.5, 0.7, 0.4], Rp: [0.9, 0, 0.1], Lf: [-0.5, 0.7, 0.4], Lp: [-0.9, 0, 0.1], Lc: 0.9, Rc: 0.95, Rpole: [-1, 0, -0.2], Lpole: [1, 0, -0.2], eye: [0, 0, 24], flare: 0.1, glow: 1.4,
})
const cut = pose(over, {
  waist: [-0.6, 6.4, 5], pitch: 0.98, R: [-0.6, 2.6, 11.2], L: [0.6, 3.4, 10.4], Rf: [0.75, -0.6, 0.2], Rp: [0.7, 0.6, 0.2], Lf: [-0.75, -0.6, 0.2], Lp: [-0.7, 0.6, 0.2], Rx: 0.8, Rpole: [-1, 0.4, 0], Lpole: [1, 0.4, 0], flare: 0.26, eye: [0, 0, 26], hair: [0.8, 0.1, 0, 0.7, -0.8],
})
const SWEEP = [1.95, 2.42] as const
const BACK = 1.15
/** 掃過去之後那一段；`late` 是困難多掃一次晚多久 */
const chop = (late: number): Frames => [[2.75 + late, late ? ready : after], [3.45 + late, over], [3.66 + late, over], [3.95 + late, cut, 'slam'], [4.6 + late, cut], [5.1 + late, pose(cut, { waist: [-0.4, 6.9, 4.4], pitch: 0.86, Rx: 0.3 })]]
const open: Frames = [[0, bladeAir], [0.45, draw], [0.6, draw], [1.15, drawn, 'out'], [1.75, ready], [SWEEP[0], ready], [SWEEP[1], after, 'line']]
const BLADE1: Frames = [...open, ...chop(0)]
const BLADE2: Frames = [...open, [SWEEP[0] + BACK, after], [SWEEP[1] + BACK, ready, 'line'], ...chop(BACK)]
const BLADES = [
  [BLADE1, BLADE2],
  [flip(BLADE1), flip(BLADE2)],
] as const
/** 半邊多寬（和 `raid/twins.rs` 的 `BLADE_HALF` 一樣） */
const HALF = 1.72

/** 劍現在掃到哪個角度（右手拿劍的時候；沒在掃是 null）、離掃的那一段多近（0～1） */
function sweeping(s: number, n: number): { a: number; k: number } {
  let a = -HALF
  let k = 0
  for (let i = 0; i < n; i++) {
    const [s0, s1] = [SWEEP[0] + BACK * i, SWEEP[1] + BACK * i]
    const near = ease((s - s0 + 0.25) / 0.25) * (1 - ease((s - s1) / 0.2))
    if (near <= k) continue
    k = near
    // 前後各多掃一點點，中間等速（伺服器的判定是等速的）
    const u = clamp((s - s0) / (s1 - s0), -0.08, 1.08)
    a = (i % 2 ? -1 : 1) * mix(-HALF, HALF, u)
  }
  return { a, k }
}
export function blade(out: Pose, s: number, n: number, hand: number) {
  track(out, BLADES[hand === 1 ? 0 : 1][n > 1 ? 1 : 0], s)
  const { a, k } = sweeping(s, n)
  if (k <= 0) return
  // 橫掃：手跟著劍繞身體前面走一圈
  const side = hand === 1 ? 1 : -1
  const w = clamp(a, -1.55, 1.55) * side
  const R = hand === 1 ? AT.R : AT.L
  out[R] = mix(out[R], Math.sin(w) * 6.6, k)
  out[R + 1] = mix(out[R + 1], 2.3, k)
  out[R + 2] = mix(out[R + 2], Math.cos(w) * 8 + 1.6, k)
  out[hand === 1 ? AT.Rx : AT.Lx] = k
  out[AT.yaw] = mix(out[AT.yaw], w * 0.62, k)
  out[AT.pitch] = mix(out[AT.pitch], 0.62, k)
  out[AT.waist] = mix(out[AT.waist], Math.sin(w) * -0.6, k)
  out[AT.waist + 1] = mix(out[AT.waist + 1], 6.4, k)
  out[AT.waist + 2] = mix(out[AT.waist + 2], 1.6, k)
}

/** 劍朝哪裡（出招那一尊面前的方向）；掃的時候 `low` 是劍尖要貼著地多少、`a` 是掃到哪個角度 */
export function bladeWay(out: [number, number, number], s: number, n: number, hand: number): { a: number; low: number; grown: number; swing: number; chop: number } {
  const late = BACK * (n - 1)
  const { a, k } = sweeping(s, n)
  const side = hand === 1 ? 1 : -1
  const done = n > 1 ? -1 : 1
  let v: number[]
  const u3 = (w: number, y: number) => [Math.sin(w), y, Math.cos(w)]
  const line = (keys: readonly (readonly [number, number[], keyof typeof EASE])[]) => {
    let i = 1
    while (i < keys.length - 1 && s > keys[i][0]) i++
    const [t0, p] = keys[i - 1]
    const [t1, q, e] = keys[i]
    const u = EASE[e](clamp((s - t0) / (t1 - t0), 0, 1))
    return p.map((x, j) => x + (q[j] - x) * u)
  }
  if (s < SWEEP[0]) v = line([[0.45, [0.1, 1, 0.15], 'io'], [1.15, [-0.35, 0.92, 0.15], 'io'], [1.75, [-0.98, 0.1, -0.2], 'io'], [SWEEP[0], u3(-HALF - 0.12, 0.02), 'io']])
  else if (s < SWEEP[1] + late) v = u3(k > 0 ? a : HALF, -0.035)
  else
    v = line([
      [SWEEP[1] + late, u3((HALF + 0.12) * done, -0.03), 'io'], [2.75 + late, [0.98 * done, 0.1, -0.1], 'io'], [3.1 + late, [0.5 * done, 0.9, -0.35], 'io'], [3.45 + late, [-0.05, 0.62, -0.78], 'io'],
      [3.66 + late, [-0.05, 0.6, -0.8], 'io'], [3.95 + late, [0, -0.075, 1], 'slam'],
    ])
  const l = Math.hypot(v[0], v[1], v[2])
  out[0] = (v[0] / l) * side
  out[1] = v[1] / l
  out[2] = v[2] / l
  const on = SWEEP[0] - 0.05
  let swinging = 0
  for (let i = 0; i < n; i++) if (s > on + BACK * i && s < SWEEP[1] + 0.12 + BACK * i) swinging = 1
  return { a: a * side, low: k, grown: ease((s - 0.48) / 0.55) * (1 - ease((s - 4.75 - late) / 0.35)), swing: swinging, chop: s > 3.6 + late && s < 4.15 + late ? 1 : 0 }
}

/** 三星在天：把星星叫上天，指著場上，往前推 */
const starAir = pose(inSky(0, 11.6), { angry: 0.5 })
const call = pose(starAir, {
  waist: [0, 12.6, -1.6], pitch: -0.16, chest: [0, -0.15, 0], R: [-3.6, 22.4, 0.2], Rf: [0.1, 1, 0.1], Rp: [0.3, 0, 1], Rpole: [-1, 0, -0.3], Rc: 0.1, L: [6.4, 12, 4.8], Lp: [0, 0.8, 0.6], eye: [0, 26, 16], flare: 0.12, mouth: 0.3,
})
const bring = pose(starAir, { waist: [0, 11, 0.6], pitch: 0.34, R: [-4.6, 11.4, 7.4], Rf: [-0.1, -0.5, 1], Rp: [0, -0.9, -0.4], L: [5.4, 12.6, 6.6], Lf: [0.2, -0.3, 1], Lp: [0, -0.9, -0.3], eye: [0, 0, 24], flare: 0.2, hair: [0.8, 0.12, 0, 0.5, -0.5] })
const push = pose(bring, { waist: [0, 10.6, 1.2], pitch: 0.4, R: [-4.2, 12.4, 8.2], Rf: [-0.1, 0.45, 1], Rp: [0, -0.4, 1], L: [4.4, 12.4, 8.2], Lf: [0.1, 0.45, 1], Lp: [0, -0.4, 1], Rs: 0.9, Ls: 0.9 })
const STARS: Frames = [[0, starAir], [0.7, call, 'out'], [1.45, call], [1.75, bring, 'slam'], [2.6, push], [4.4, pose(push, { waist: [0, 10.9, 0.9] })]]
export const stars = (out: Pose, s: number) => void track(out, STARS, s)

// ───────────────────────── 兩尊一起 ─────────────────────────

/** 最終階段浮在兩邊 */
export const SIDE = 7.2
export const SHANG_SIDE = pose(SHANG_SKY, { waist: [-SIDE, 13.6, -1.5], yaw: 0.2, L: [-1.4, 15.8, 3], R: [-13.6, 16.6, 2.4], turn: PI * 0.9 })
export const SHEN_SIDE = pose(SHEN_SKY, { waist: [SIDE, 12.6, -1.5], yaw: -0.2, L: [13.8, 15.4, 2.4], R: [1.6, 14.6, 3], turn: PI * 1.9 })

/** 此起彼落：商被打穿、掉在井邊；參從井邊撐著站起來、仰天一吼 */
const hurt = pose(SHANG_SKY, {
  waist: [0, 13.9, -2.2], pitch: -0.34, spine: [0, -0.2, 0], chest: [0, -0.3, 0], L: [7.6, 17.6, -2], R: [-7.6, 17.6, -2], Lf: [0.8, 0.5, -0.2], Rf: [-0.8, 0.5, -0.2], Lp: [0, 0, 1], Rp: [0, 0, 1], Lpole: [0.3, -1, -0.6], Rpole: [-0.3, -1, -0.6],
  eye: [0, 30, 10], open: 1, sorrow: 0.8, angry: 0, mouth: 0.7, flare: 0.3, hair: [0.9, 0, 0, 0.7, 0.9], glow: 2,
})
const reel = pose(hurt, { waist: [-2, 12.4, -2.4], yaw: 1.5, pitch: -0.5, roll: 0.2, L: [-1.5, 18.6, -6], R: [3.5, 17, 4.5], blink: 0.6, hair: [0.5, 0, 0, 1.4, 0], glow: 1.2 })
const near = pose(SHANG_LIES, { waist: [-0.6, 5, 3.4], pitch: -0.86, L: [-5, 8.4, 9], R: [5.6, 9, 7.6], Lf: [-0.4, 0.8, 0.3], Rf: [0.4, 0.8, 0.3], hair: [0.2, 0.1, 0, 2, 0], blink: 0.9 })
const SWAP_FIRE: Frames = [
  [0, SHANG_SKY], [0.42, SHANG_SKY], [0.62, hurt, 'out'], [1.15, pose(hurt, { waist: [0, 14.2, -2.4] })], [1.75, reel], [2.23, near, 'in'], [2.35, SHANG_LIES, 'line'], [2.49, pose(SHANG_LIES, { waist: [0, 2.5, 5.2] })], [2.67, SHANG_LIES],
]
const shove = pose(SHEN_LIES, { waist: [1.6, 4, 1.4], pitch: 0.8, eye: [0, 14, 24], mouth: 0.2, angry: 0.9, L: [5.8, 1, 12], R: [-4.4, 1, 11] })
const rise = pose(inSky(1.2, 9.6), { pitch: 0.22, L: [7.2, 7.4, 5], R: [-5.4, 7, 5.4], Lf: [0.4, -0.7, 0.5], Rf: [-0.4, -0.7, 0.5], eye: [0, 9, 26], angry: 0.9, open: 0.4, flare: 0.3, hair: [0.7, 0.6, 0, -0.6, 0], glow: 1.4 })
/** 參仰天一吼（換階段、開打都用這個） */
export const SHEN_HOWL = pose(inSky(0.4, 13.6), {
  pitch: -0.2, chest: [0, -0.26, 0], L: [8, 17.4, 1.2], R: [-7.4, 17.4, 1.2], Lf: [0.8, 0.5, 0.3], Rf: [-0.8, 0.5, 0.3], Lp: [-0.2, 0.2, 1], Rp: [0.2, 0.2, 1], Lc: 0.35, Rc: 0.35, Ls: 1, Rs: 1, eye: [0, 26, 24], mouth: 1, angry: 1, open: 1, flare: 0.42, spin: 1.2, glow: 1.8,
})
export const SHANG_HOWL = pose(raised, { mouth: 0.9, angry: 0.9, flare: 0.36, open: 1, glow: 1.8 })
const SWAP_ICE: Frames = [[0, SHEN_LIES], [1.2, SHEN_LIES], [1.95, shove], [2.25, shove], [3.15, rise], [3.75, SHEN_HOWL, 'out'], [4.7, pose(SHEN_HOWL, { waist: [0.4, 13.9, -1.6] })], [5.6, pose(SHEN_SKY, { spin: 1.6 })]]
export const swapShang = (out: Pose, s: number) => void track(out, SWAP_FIRE, s)
export const swapShen = (out: Pose, s: number) => void track(out, SWAP_ICE, s)

/**
 * 日尋干戈：從兩邊夾住被鎖定的人，一起撲過去；`hit` 是這一尊幾秒撲到（不撲是 null）。
 * `from` 是停在哪裡、`at` 是撲向哪裡、`ok` 是有沒有打到彼此（還不知道是 null）
 */
const stalk = pose(null, { waist: [0, 12.2, 0], pitch: 0.14, eye: [0, 1, 14], angry: 0.8, L: [6.2, 14, 4], R: [-6.2, 14.4, 3.4], Lpole: [0.4, -1, -0.4], Rpole: [-0.4, -1, -0.4], bulge: 1.1 })
const wind = pose(stalk, { waist: [0.4, 13, -2.4], yaw: -0.3, pitch: -0.06, roll: -0.05, R: [-4.8, 19.6, -2.6], Rf: [-0.3, 1, 0.1], Rp: [0.6, 0, 0.8], Rpole: [-0.8, 0, -0.8], L: [5, 13.4, 4.4], Lf: [0.4, 0.2, 0.9], Lp: [0.2, -1, 0], flare: 0.14, mouth: 0.4, angry: 1, glow: 1.4 })
// 撲過去：原點換成要打的那一點
const lunge = pose(wind, { waist: [0.4, 6.4, -8], yaw: 0.36, pitch: 0.88, roll: 0, R: [-0.4, 2.8, -0.8], Rf: [0.2, -0.15, 1], Rp: [0.25, -0.85, 0.2], Rx: 1, Rpole: [-0.8, 0.8, -0.2], L: [5.6, 10.5, -7], Lpole: [1, 0.4, -1], flare: 0.26, hair: [0.7, 0.05, 0, 0.4, -1.4], eye: [0, 1, 0], glow: 1.8 })
const struck = pose(wind, {
  waist: [0, 10, -14], yaw: -0.2, pitch: -0.46, roll: 0.2, chest: [0, -0.2, 0], L: [6.4, 15, -13], R: [-6.4, 14, -10.4], Lf: [0.6, 0.6, 0.2], Rf: [-0.6, 0.5, 0.4], Lp: [0, 0, 1], Rp: [0, 0, 1], eye: [0, 30, 4], angry: 0, sorrow: 0.9, mouth: 0.7, open: 1, flare: 0.35, hair: [0.8, 0.1, 0, 0.6, 1.2], glow: 1.2,
})
const slump = pose(struck, { waist: [0, 7.4, -12], yaw: 0, pitch: 0.42, roll: 0.1, L: [5, 5.4, -5], R: [-5, 5.2, -6], Lf: [0.2, -0.8, 0.5], Rf: [-0.2, -0.8, 0.5], Lp: [0, -0.2, -1], Rp: [0, -0.2, -1], eye: [0, 1, 8], blink: 0.35, mouth: 0.1, flare: 0.12, hair: [0.6, 0.6, 0, 0, 0], glow: 1 })
const held = pose(stalk, { waist: [0, 12.8, 0.6] })
const duo = (p: Pose) => [p, mirror(p)] as const
const STALK: Frames = [[0, stalk], [1.2, stalk], [2.4, held]]
const CLASH = { stalk: [STALK, flip(STALK)], held: duo(held), wind: duo(wind), lunge: duo(lunge), back: duo(pose(stalk, { waist: [0, 11.6, 0] })), struck: duo(struck), slump: duo(slump) } as const
export function clash(out: Pose, who: 0 | 1, s: number, hit: number | null, from: Spot, at: Spot, ok: boolean | null) {
  const a = Math.atan2(at.x - from.x, at.z - from.z)
  const put = (to: Pose, p: Pose, where: Spot) => {
    to.set(p)
    return swing(to, a, where.x, where.z)
  }
  const T = hit ?? 1e9
  if (s < T - 0.72) {
    swing(track(out, CLASH.stalk[who], s), a, from.x, from.z)
  } else if (s < T - 0.22) {
    swing(blend(out, CLASH.held[who], CLASH.wind[who], EASE.io(clamp((s - T + 0.72) / 0.42, 0, 1))), a, from.x, from.z)
  } else if (s < T) {
    blend(out, put(A, CLASH.wind[who], from), put(B, CLASH.lunge[who], at), EASE.slam(clamp((s - T + 0.22) / 0.22, 0, 1)))
  } else if (!ok) {
    // 撲空或打到人：停一下，退回去
    blend(out, put(A, CLASH.lunge[who], at), put(B, CLASH.back[who], from), ease((s - T - 0.5) / 0.9))
  } else if (s < T + 0.65) {
    // 打到彼此：整個人往後彈，胸口裂開
    blend(out, put(A, CLASH.lunge[who], at), put(B, CLASH.struck[who], at), EASE.out(clamp((s - T - 0.12) / 0.42, 0, 1)))
  } else {
    blend(out, put(A, CLASH.struck[who], at), put(B, CLASH.slump[who], at), ease((s - T - 0.9) / 0.9))
  }
}

/** 今夕何夕：兩尊升到高處，手往天上舉，黑潮收攏的那一刻一起壓下來。`close` 是幾秒收攏 */
const meetA = pose(null, {
  waist: [-4.3, 12.6, -1.5], yaw: 0.3, pitch: 0.05, roll: 0.2, spine: [0.05, 0.05, -0.08], chest: [0.12, 0.05, -0.14], eye: [2, 3, 30], tilt: -0.12, L: [-0.75, 20.2, 2.6], Lpole: [0.2, -1, -0.2], Lf: [0.45, 0.85, 0.15], Lp: [0.95, -0.35, 0.2], Lc: 0.12, Ls: 0.5,
  R: [-10.6, 17.2, 3], Rpole: [0, -1, -0.6], Rf: [-0.75, 0.55, 0.35], Rp: [-0.1, 0.5, 1], Rc: 0.22, Rs: 0.8, turn: PI * 0.9, flare: 0.1,
})
const meetB = pose(null, {
  waist: [4.3, 11.8, -1], yaw: -0.3, pitch: 0.08, roll: -0.2, spine: [-0.05, 0.05, 0.08], chest: [-0.12, 0.05, 0.14], eye: [-2, 3, 30], tilt: 0.12, angry: 0.5, R: [0.75, 19.6, 3], Rpole: [-0.2, -1, -0.2], Rf: [-0.45, 0.85, 0.15], Rp: [-0.95, -0.35, 0.2], Rc: 0.12, Rs: 0.6,
  L: [10.4, 14.6, 4.6], Lpole: [0, -1, -0.6], Lf: [0.7, 0.25, 0.6], Lp: [0.1, 0.6, 0.9], Lc: 0.3, Ls: 0.9, turn: PI * 1.9, flare: 0.1,
})
/** 開場：兩尊閉著眼睛，手快要碰到 */
export const MEET = [meetA, meetB] as const
export const ASLEEP = [pose(meetA, { blink: 1, glow: 0.12, eye: [6, 6, 22], limit: 0.8 }), pose(meetB, { blink: 1, angry: 0, glow: 0.12, eye: [-6, 6, 22], limit: 0.8 })] as const
const nightA = pose(meetA, { waist: [-3.4, 16.4, -4], roll: 0.1, L: [-1.4, 25.6, -2.2], R: [-10, 22.6, -1], Lf: [0.3, 1, 0.1], Lp: [0.5, 0, 0.8], Rf: [-0.6, 0.8, 0.2], Rp: [0.2, 0, 1], eye: [0, 24, 20], flare: 0.25, bulge: 1.5, mouth: 0.4, turn: PI * 1.9 })
const nightB = pose(meetB, { waist: [3.4, 15.8, -4], roll: -0.1, R: [1.4, 25, -2.2], L: [10, 21.8, -1], Rf: [-0.3, 1, 0.1], Rp: [-0.5, 0, 0.8], Lf: [0.6, 0.8, 0.2], Lp: [-0.2, 0, 1], eye: [0, 24, 20], flare: 0.25, bulge: 1.5, mouth: 0.4, turn: PI * 2.9 })
const pressA = pose(nightA, { waist: [-3.6, 15.4, -3], pitch: 0.3, L: [-0.8, 13.2, 6], R: [-9.6, 14, 5], Lf: [0.1, -0.7, 0.7], Lp: [0.1, -0.7, -0.6], Rf: [-0.3, -0.7, 0.7], Rp: [0, -0.7, -0.6], eye: [0, 0, 22], mouth: 0.8, angry: 1, flare: 0.4, turn: PI * 2.6, glow: 1.8 })
const pressB = pose(nightB, { waist: [3.6, 14.8, -3], pitch: 0.3, R: [0.8, 12.8, 6], L: [9.6, 13.4, 5], Rf: [-0.1, -0.7, 0.7], Rp: [-0.1, -0.7, -0.6], Lf: [0.3, -0.7, 0.7], Lp: [0, -0.7, -0.6], eye: [0, 0, 22], mouth: 0.8, angry: 1, flare: 0.4, turn: PI * 3.6, glow: 1.8 })
const NIGHT = [
  [meetA, nightA, pose(nightA, { waist: [-3.4, 17, -4.2], turn: PI * 2.4, glow: 1.4 }), pressA, pose(pressA, { waist: [-3.6, 15, -3], glow: 1 })],
  [meetB, nightB, pose(nightB, { waist: [3.4, 16.4, -4.2], turn: PI * 3.4, glow: 1.4 }), pressB, pose(pressB, { waist: [3.6, 14.4, -3], glow: 1 })],
] as const
export function night(out: Pose, who: 0 | 1, s: number, close: number) {
  const [a, b, c, d, e] = NIGHT[who]
  track(out, [[0, a], [1.6, b], [close - 0.5, c], [close, d, 'slam'], [close + 1.9, e]], s)
}

/** 同輝：兩張臉靠在一起，中間睜開一隻眼。`k` 是時間過了多少（0～1） */
export const EYE_AT: readonly [number, number, number] = [0, 16.6, 2.6]
const coreA = pose(null, {
  waist: [-6.3, 11.2, -0.4], yaw: 1.2, pitch: 0.16, chest: [0, 0.1, 0], eye: EYE_AT, limit: 1, tilt: -0.1, L: [-1.9, 13.9, 1], R: [-1.8, 13.5, 4.4], Lf: [0.9, 0.35, 0.1], Rf: [0.9, 0.35, -0.1], Lp: [-0.2, 1, 0.35], Rp: [-0.2, 1, -0.35], Lpole: [-0.5, -1, -0.6], Rpole: [-0.5, -1, 0.6],
  Lc: 0.18, Rc: 0.18, turn: PI * 0.9, bulge: 0.9, flare: 0.06, open: 0.8,
})
const coreFar = pose(coreA, { waist: [-8.2, 11.6, -1], yaw: 0.8, L: [-4.4, 17, 2], R: [-10.4, 15, 5], open: 0.3 })
const coreMad = pose(coreA, { waist: [-6.6, 11.4, -0.4], L: [-2.5, 13.7, 0.7], R: [-2.4, 13.2, 4.6], mouth: 0.5, angry: 0.9, open: 1, flare: 0.14, glow: 1.6 })
/** 最後額頭靠著額頭，閉上眼睛 */
const coreCalm = pose(coreA, {
  waist: [-4, 11.7, -0.6], L: [-1.9, 15.4, 0.6], R: [-1.8, 14.8, 4.8], Lf: [0.8, 0.6, 0], Rf: [0.8, 0.6, 0], Lp: [0.5, -0.2, 1], Rp: [0.5, 0.1, -1], blink: 1, sorrow: 0.35, open: 1, tilt: -0.22, flare: 0.02,
})
const both = (p: Pose): readonly [Pose, Pose] => [p, pose(mirror(p), { turn: PI * 1.9 })]
const CORE = { far: both(coreFar), near: both(coreA), mad: both(coreMad), calm: both(coreCalm) }
export function dawn(out: Pose, who: 0 | 1, s: number, k: number, t: number) {
  if (s < 1.1) blend(out, CORE.far[who], CORE.near[who], EASE.io(clamp(s / 1.1, 0, 1)))
  else {
    blend(out, CORE.near[who], CORE.mad[who], ease(k * 1.4))
    // 快到的時候開始抖
    const shake = 0.12 * k * k
    out[AT.waist] += Math.sin(t * 43 + who) * shake
    out[AT.waist + 1] += Math.sin(t * 37 + who * 2) * shake
  }
}
/** 打贏：眼睛碎了，兩尊往中間靠，額頭碰到額頭 */
export function rest(out: Pose, who: 0 | 1, s: number) {
  const recoil = EASE.out(clamp(s / 0.22, 0, 1)) * (1 - ease((s - 0.3) / 0.5))
  blend(out, CORE.mad[who], CORE.calm[who], ease((s - 0.45) / 0.9))
  out[AT.pitch] -= recoil * 0.34
  out[AT.waist] += (who ? 1 : -1) * recoil * 1.6
  out[AT.glow] = 1 + 1.4 * recoil
}

/** 跪下：弱點全開。`k` 是跪了多久（秒） */
const shenKneel = pose(SHEN_LIES, { waist: [0, 3.1, 5.6], pitch: 1.08, chest: [0, -0.32, 0], L: [5.6, 0.95, 14.6], R: [-5.2, 0.95, 13.8], eye: [0, 1, 24], angry: 0.2, sorrow: 0.6, blink: 0.35, open: 1, flare: 0.18 })
export function kneel(out: Pose, who: 0 | 1, s: number, t: number) {
  if (who) out.set(shenKneel)
  else {
    blend(out, fallLow, fallRest, ease((s - 0.6) / 0.7))
    out[AT.open] = 1
    carry(out, -0.8, -1.2, 1, 1)
  }
  // 喘
  out[AT.waist + 1] += 0.16 * Math.sin(t * 2.6)
  out[AT.chest + 1] += 0.05 * Math.sin(t * 2.6 + 0.6)
}
