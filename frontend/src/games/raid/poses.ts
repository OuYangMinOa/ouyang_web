// 星君的姿勢（從 `scripts/raid-twins/poses.py` 搬過來）：一個姿勢是一張表（腰在哪、怎麼轉、手伸去哪裡、看哪裡…），
// 每一招是幾個姿勢排成的時間軸。都用「自己面前是 +z」的座標寫，擺的時候才整張轉到要面向的方向。
import { wrapAngle } from './online'

export type V3 = readonly [number, number, number]

export type PoseSpec = {
  /** 腰在哪、整個身體轉身／前傾／側倒、多大 */
  waist: V3
  yaw: number
  pitch: number
  roll: number
  size: number
  /** 腰和胸口各自再轉多少（轉身、前傾、側倒） */
  spine: V3
  chest: V3
  /** 眼睛看哪裡、頭最多轉多少、頭歪多少 */
  eye: V3
  limit: number
  tilt: number
  /** 兩隻手：伸到哪、手肘朝哪、手指朝哪、手心朝哪、握多緊、張多開、是不是一定要碰到 */
  L: V3
  Lpole: V3
  Lf: V3
  Lp: V3
  Lc: number
  Ls: number
  Lx: number
  R: V3
  Rpole: V3
  Rf: V3
  Rp: V3
  Rc: number
  Rs: number
  Rx: number
  blink: number
  angry: number
  sorrow: number
  mouth: number
  /** 胸口（商）或三顆星（參）打開多少、裙瓣掀多少、背後的環多轉多少、發光的地方多亮 */
  open: number
  flare: number
  spin: number
  glow: number
  /** 頭髮：多聽話、多重、往哪裡甩 */
  hair: readonly [number, number, number, number, number]
  /** 星河：多鼓、繞到哪裡、流到哪裡 */
  bulge: number
  turn: number
  end: V3
}
type Key = keyof PoseSpec

const PI = Math.PI
const BASE: PoseSpec = {
  waist: [0, 12, -1], yaw: 0, pitch: 0, roll: 0, size: 12,
  spine: [0, 0, 0], chest: [0, 0, 0], eye: [0, 6, 40], limit: 1, tilt: 0,
  L: [6.4, 14.5, 3], Lpole: [0.3, -1, -0.5], Lf: [0.9, 0.1, 0.4], Lp: [0, -0.3, 1], Lc: 0.2, Ls: 0.6, Lx: 0,
  R: [-6.4, 14.5, 3], Rpole: [-0.3, -1, -0.5], Rf: [-0.9, 0.1, 0.4], Rp: [0, -0.3, 1], Rc: 0.2, Rs: 0.6, Rx: 0,
  blink: 0, angry: 0, sorrow: 0, mouth: 0, open: 0, flare: 0, spin: 0, glow: 1,
  hair: [1, 0.16, 0, 0, 0], bulge: 1, turn: 0, end: [0, -2.2, 0],
}
const KEYS = Object.keys(BASE) as Key[]
/** 每一欄在陣列裡從第幾個開始 */
export const AT = {} as Record<Key, number>
let size = 0
for (const key of KEYS) {
  AT[key] = size
  size += typeof BASE[key] === 'number' ? 1 : (BASE[key] as readonly number[]).length
}
const SIZE = size

/** 攤平的一張表 */
export type Pose = Float64Array

export const blank = (): Pose => new Float64Array(SIZE)

export function pose(base: Pose | null, change: Partial<PoseSpec>): Pose {
  const p = base ? base.slice() : pose0.slice()
  for (const key of Object.keys(change) as Key[]) put(p, key, change[key]!)
  return p
}
function put(p: Pose, key: Key, v: number | readonly number[]) {
  if (typeof v === 'number') p[AT[key]] = v
  else p.set(v, AT[key])
}
const pose0 = blank()
for (const key of KEYS) put(pose0, key, BASE[key])

/** 在一個姿勢上加一點（同名的欄位加上去） */
export function lean(base: Pose, change: Partial<PoseSpec>): Pose {
  const p = base.slice()
  for (const key of Object.keys(change) as Key[]) {
    const v = change[key]!
    const at = AT[key]
    if (typeof v === 'number') p[at] += v
    else v.forEach((x, i) => (p[at + i] += x))
  }
  return p
}

/** 左右對調 */
export function mirror(p: Pose): Pose {
  const q = p.slice()
  const flip = (to: Key, from: Key) => {
    q[AT[to]] = -p[AT[from]]
    q[AT[to] + 1] = p[AT[from] + 1]
    q[AT[to] + 2] = p[AT[from] + 2]
  }
  for (const key of ['waist', 'eye', 'end'] as Key[]) flip(key, key)
  for (const key of ['yaw', 'roll', 'tilt', 'spin'] as Key[]) q[AT[key]] = -p[AT[key]]
  for (const key of ['spine', 'chest'] as Key[]) {
    q[AT[key]] = -p[AT[key]]
    q[AT[key] + 2] = -p[AT[key] + 2]
  }
  for (const k of ['', 'pole', 'f', 'p']) {
    flip(`L${k}` as Key, `R${k}` as Key)
    flip(`R${k}` as Key, `L${k}` as Key)
  }
  for (const k of ['c', 's', 'x']) {
    q[AT[`L${k}` as Key]] = p[AT[`R${k}` as Key]]
    q[AT[`R${k}` as Key]] = p[AT[`L${k}` as Key]]
  }
  q[AT.hair + 2] = -p[AT.hair + 2]
  return q
}

/** 整張表繞著中軸轉 `angle`、再往 (x, z) 挪：同一個姿勢換個地方、換個方向演 */
export function swing(p: Pose, angle: number, x = 0, z = 0): Pose {
  const sin = Math.sin(angle)
  const cos = Math.cos(angle)
  const spin = (at: number, dx: number, dz: number) => {
    const a = p[at]
    const b = p[at + 2]
    p[at] = a * cos + b * sin + dx
    p[at + 2] = -a * sin + b * cos + dz
  }
  for (const key of PLACES) spin(AT[key], x, z)
  for (const key of WAYS) spin(AT[key], 0, 0)
  spin(AT.hair + 2, 0, 0)
  p[AT.yaw] = wrapAngle(p[AT.yaw] + angle)
  p[AT.turn] -= angle
  return p
}
const PLACES: Key[] = ['waist', 'L', 'R', 'eye']
const WAYS: Key[] = ['Lpole', 'Lf', 'Lp', 'Rpole', 'Rf', 'Rp']

export function blend(out: Pose, a: Pose, b: Pose, k: number): Pose {
  for (let i = 0; i < SIZE; i++) out[i] = a[i] + (b[i] - a[i]) * k
  return out
}

export const EASE = {
  io: (u: number) => u * u * (3 - 2 * u),
  in: (u: number) => u ** 2.6,
  slam: (u: number) => u ** 3.4,
  out: (u: number) => 1 - (1 - u) ** 2.4,
  line: (u: number) => u,
  back: (u: number) => 1 + 2.2 * (u - 1) ** 3 + 1.2 * (u - 1) ** 2,
}
export type Ease = keyof typeof EASE
export type Frames = readonly (readonly [time: number, pose: Pose, ease?: Ease])[]

/** 時間軸：現在是哪兩個姿勢之間的哪裡 */
export function track(out: Pose, keys: Frames, t: number): Pose {
  if (t <= keys[0][0]) {
    out.set(keys[0][1])
    return out
  }
  for (let i = 1; i < keys.length; i++) {
    const [t1, b, ease] = keys[i]
    if (t > t1) continue
    const [t0, a] = keys[i - 1]
    return blend(out, a, b, EASE[ease ?? 'io']((t - t0) / Math.max(t1 - t0, 1e-6)))
  }
  out.set(keys[keys.length - 1][1])
  return out
}

/** 一個數字的時間軸 */
export function curve(points: readonly (readonly [time: number, value: number, ease?: Ease])[], t: number): number {
  if (t <= points[0][0]) return points[0][1]
  for (let i = 1; i < points.length; i++) {
    const [t1, b, ease] = points[i]
    if (t > t1) continue
    const [t0, a] = points[i - 1]
    return a + (b - a) * EASE[ease ?? 'io']((t - t0) / Math.max(t1 - t0, 1e-6))
  }
  return points[points.length - 1][1]
}

// ───────────────────────── 站位 ─────────────────────────

/** 在天：立在祭壇上空，微微往前俯瞰。`side` 往旁邊挪 */
export const inSky = (side = 0, high = 12.5, change: Partial<PoseSpec> = {}): Pose =>
  pose(null, { waist: [side, high, -1.5], pitch: 0.1, chest: [0, 0.06, 0], eye: [0, 2, 26], L: [side + 6.6, high + 2.6, 3], R: [side - 6.6, high + 2.6, 3], ...change })

/** 商落在祭壇上：仰躺在井緣，胸口拱起來、頭往後垂，長髮散在地上；胸口裂開，心露出來 */
export const shangDown = (change: Partial<PoseSpec> = {}): Pose =>
  pose(null, {
    waist: [0, 2, 5.2], yaw: PI, pitch: -PI / 2 + 0.52, spine: [0, -0.3, 0], chest: [0, -0.42, 0], eye: [0, 2, 40], limit: 1.25, tilt: 0.1,
    L: [-7.2, 0.85, 12.6], Lpole: [-0.2, 1, -0.3], Lf: [-0.75, 0, 0.65], Lp: [0, 1, 0], Lc: 0.34, Ls: 0.4,
    R: [7, 0.85, 11.4], Rpole: [0.2, 1, -0.3], Rf: [0.85, 0, 0.35], Rp: [0, 1, 0], Rc: 0.42, Rs: 0.4,
    blink: 1, sorrow: 0.3, open: 1, hair: [0.06, 1, 0, 0, 0.42], end: [0, -2.6, -1], bulge: 0.4,
    ...change,
  })

/** 參落在祭壇上：像虎一樣伏在井緣，兩手撐地；三顆星浮在背上 */
export const shenDown = (change: Partial<PoseSpec> = {}): Pose =>
  pose(null, {
    waist: [0, 2.3, 3.6], pitch: 1.26, spine: [0, -0.3, 0], chest: [0, -0.42, 0], eye: [0, 2.2, 40], limit: 1.1,
    L: [5.8, 0.95, 14.2], Lpole: [1, 0.8, -0.5], Lf: [0.25, -0.1, 1], Lp: [0, -1, 0], Lc: 0.16, Ls: 0.9,
    R: [-5.4, 0.95, 13], Rpole: [-1, 0.8, -0.5], Rf: [-0.35, -0.1, 1], Rp: [0, -1, 0], Rc: 0.16, Rs: 0.9,
    angry: 0.7, open: 1, hair: [0.7, 0.5, 0, 0, -0.1], end: [0, -2.6, -1], bulge: 0.4,
    ...change,
  })
