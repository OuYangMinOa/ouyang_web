// 每張地圖的空氣：天空的顏色、霧、調色。太陽的方向和顏色跟著 Blender 烘光時的設定（在 world.bin 裡）。
import { Color, Vector3 } from 'three'
import type { Grade } from './post'

type Spot = [number, number, number]
/** 站在哪、看哪、上下看幾度 */
export type Shot = [at: Spot, to: Spot, fov: number]

export interface Mood {
  zenith: Color
  horizon: Color
  toward: Color
  cloud: number
  /** 晚上：天上有星星，數字是多亮 */
  night?: number
  /** 極光多亮 */
  veils?: number
  /** 月亮多大（半徑幾弧度）；位置就是烘光時光照過來的方向 */
  moon?: number
  /** 在太空裡：沒有空氣，天上掛著一顆地球或一個黑洞 */
  orb?: { kind: 'earth' | 'hole'; way: Spot }
  fogNear: Color
  fogSun: Color
  /** 濃度、從哪個高度開始變薄、變薄多快 */
  fog: Vector3
  grade: Grade
  /** 地上的草、沙 */
  cover: Color
  /** 飄的東西：雪、螢火蟲、灰塵 */
  air: 'snow' | 'embers' | 'dust' | 'none'
  /** 球被載著走的時候在地底下、肚子裡，鏡頭留在外面：從上面跟，或是退遠一點看著整隻（牠的頭會動，上面多高量不準） */
  ride?: 'above' | 'far'
  /** 球被載著走的地方是星門：進去、出來的時候閃什麼顏色的光 */
  warp?: Color[]
  /** 坑裡裝的不是水：叫什麼、濺起來的顏色、冒的煙 */
  pool?: { name: string; drop: Color; mist: Color }
  /** 飛出球道是掉進哪裡（沒有就只說飛出球道） */
  beyond?: string
  /** 海面多高：海一直鋪到天邊，球飛到地圖外面也是掉進海裡 */
  sea?: number
  /** 大廳背景輪流看的幾個角度 */
  shots: Shot[]
}

const c = (hex: string, k = 1) => new Color(hex).multiplyScalar(k)

const MOODS: Record<string, Mood> = {
  frost: {
    zenith: c('#3f78c9', 0.95),
    horizon: c('#b9d2ec', 1.0),
    toward: c('#ffd9a8', 1.25),
    cloud: 0.52,
    fogNear: c('#a9c4e4', 0.85),
    fogSun: c('#ffd3a0', 1.0),
    fog: new Vector3(0.0042, 2, 0.06),
    grade: { exposure: 1.06, contrast: 1.1, vivid: 1.16, shadows: [-0.004, 0.0, 0.02], lights: [0.012, 0.004, -0.01], corner: 0.2, glow: 0.07 },
    cover: c('#ffffff'),
    air: 'snow',
    shots: [
      [[-20, 12, 10], [5.4, 5.4, -20], 46],
      [[23, 2, 30], [27, 0.6, 18], 58],
      [[44, 20, -52], [30, 3, -22], 50],
      [[0, 2.6, 20], [-12, -2, 34], 58],
    ],
  },
  aurora: {
    zenith: c('#0f1c42', 0.62),
    horizon: c('#2b5a74', 0.58),
    toward: c('#5c7fb4', 0.62),
    cloud: 0,
    night: 1,
    veils: 1,
    moon: 0.034,
    fogNear: c('#28526b', 0.48),
    fogSun: c('#5f86b8', 0.55),
    fog: new Vector3(0.0055, 1, 0.055),
    grade: { exposure: 1.2, contrast: 1.1, vivid: 1.2, shadows: [-0.004, 0.002, 0.016], lights: [0.014, 0.004, -0.010], corner: 0.26, glow: 0.3 },
    cover: c('#ffffff'),
    air: 'snow',
    ride: 'far',
    shots: [
      [[2, 4, 4], [2, 6, -30], 58],
      [[-6, 3.5, -2], [4, 3.5, -22], 52],
      [[-12, 8, 41], [-27, 0, 42], 54],
      [[-31, 7, 15], [-42, 1, 15], 54],
      [[21, 9, 30], [37, 6, 22], 54],
    ],
  },
  lantern: {
    zenith: c('#2a4585', 0.95),
    horizon: c('#cf9590', 1.0),
    toward: c('#ff9c55', 1.4),
    cloud: 0.55,
    fogNear: c('#b88c95', 0.92),
    fogSun: c('#f0905e', 0.95),
    fog: new Vector3(0.0048, -10, 0.045),
    grade: { exposure: 1.22, contrast: 1.08, vivid: 1.14, shadows: [-0.002, 0.0, 0.016], lights: [0.016, 0.004, -0.012], corner: 0.24, glow: 0.22 },
    cover: c('#8fa468'),
    air: 'embers',
    shots: [
      [[0.2, 15, -38.6], [0.3, 8.6, -12], 54],
      [[-12, 8.5, 6], [-20, 5, -3], 52],
      [[-20, 13, 20], [0, 9, -22], 46],
      [[-37, 4, 18], [-46, 0.5, 4], 56],
      [[18, -3, 54], [28, -8, 38], 54],
    ],
  },
  terrace: {
    zenith: c('#4f86c4', 0.95),
    horizon: c('#f0dcc4', 1.0),
    toward: c('#ffdc9c', 1.35),
    cloud: 0.4,
    fogNear: c('#cfdbe2', 0.95),
    fogSun: c('#ffe3b8', 1.05),
    fog: new Vector3(0.0062, -4, 0.10),
    grade: { exposure: 1.08, contrast: 1.08, vivid: 1.16, shadows: [-0.003, 0.0, 0.014], lights: [0.014, 0.005, -0.010], corner: 0.18, glow: 0.10 },
    cover: c('#9db566'),
    air: 'none',
    ride: 'above',
    shots: [
      [[-22, 14, 58], [-6, 3, 28], 48],
      [[-29, 14, -4], [-38, 9.5, -16], 56],
      [[38, 10, 40], [27, 4.5, 28], 50],
      [[56, 9, 20], [42, 6, 12], 52],
      [[-50, 12, 14], [-10, 9, -20], 44],
    ],
  },
  pirate: {
    zenith: c('#2a78d2', 0.95),
    horizon: c('#bfe4f4', 1.0),
    toward: c('#fff2d0', 1.15),
    cloud: 0.44,
    fogNear: c('#a9d6e8', 0.95),
    fogSun: c('#fdeccb', 1.0),
    fog: new Vector3(0.0022, 0, 0.05),
    grade: { exposure: 1.02, contrast: 1.08, vivid: 1.16, shadows: [-0.004, 0.0, 0.012], lights: [0.010, 0.004, -0.008], corner: 0.16, glow: 0.06 },
    cover: new Color(0.80, 1.02, 0.42),
    air: 'none',
    ride: 'above',
    sea: 0,
    shots: [
      [[2, 9, 62], [26, 7.4, 34], 46],
      [[9, 5.5, -13], [-1, 2.4, 1], 54],
      [[38, 5, -20], [24, 1.6, -32], 54],
      [[-23, 11.5, -38], [-30, 6.4, -34], 56],
      [[34, 7, 52], [52, 3, 30], 46],
    ],
  },
  volcano: {
    zenith: c('#35407e', 0.85),
    horizon: c('#f08a5a', 1.0),
    toward: c('#ffae4e', 1.55),
    cloud: 0.60,
    fogNear: c('#a9707c', 0.78),
    fogSun: c('#ff9a58', 1.0),
    fog: new Vector3(0.0021, 0, 0.05),
    grade: { exposure: 1.14, contrast: 1.1, vivid: 1.18, shadows: [-0.002, -0.002, 0.016], lights: [0.018, 0.004, -0.012], corner: 0.24, glow: 0.26 },
    cover: new Color(0.66, 0.86, 0.36),
    air: 'embers',
    ride: 'above',
    pool: { name: '岩漿', drop: new Color(2.4, 0.75, 0.12), mist: new Color(0.34, 0.27, 0.25) },
    sea: 0,
    shots: [
      [[-30, 9, 58], [-24, 6, 30], 52],
      [[34, 12, 38], [18, 6, 14], 52],
      [[-52, 10, 14], [-38, 6, -4], 54],
      [[-34, 16, -52], [-14, 11, -36], 54],
      [[6, 26, -36], [2, 14, -18], 58],
    ],
  },
  toys: {
    zenith: c('#5f9fdc', 1.0),
    horizon: c('#e3eef0', 1.15),
    toward: c('#fff0cf', 1.3),
    cloud: 0.5,
    fogNear: c('#e8d9bf', 0.9),
    fogSun: c('#ffe6bd', 1.0),
    fog: new Vector3(0.0009, 0, 0.0),
    grade: { exposure: 1.18, contrast: 1.1, vivid: 1.12, shadows: [0.004, 0.0, -0.002], lights: [0.012, 0.005, -0.010], corner: 0.2, glow: 0.12 },
    cover: c('#ffffff'),
    air: 'dust',
    shots: [
      [[-22, 15, 19], [9, 4.6, -8], 50],
      [[-20, 18, 24], [-32, 12, 12], 54],
      [[20, 6.5, -13], [14, 0.5, -28], 54],
      [[13, 8, 19], [22, 1, 32], 54],
      [[24, 14, 24], [-6, 3, -10], 55],
    ],
  },
  kitchen: {
    zenith: c('#5f9fe0', 1.0),
    horizon: c('#dbe9f2', 1.05),
    toward: c('#fff0cf', 1.35),
    cloud: 0.42,
    fogNear: c('#e6d9c0', 0.85),
    fogSun: c('#ffe9c0', 1.0),
    fog: new Vector3(0.0009, 0, 0),
    grade: { exposure: 1.16, contrast: 1.08, vivid: 1.14, shadows: [0.0, 0.0, 0.010], lights: [0.014, 0.006, -0.010], corner: 0.18, glow: 0.10 },
    cover: c('#ffffff'),
    air: 'dust',
    shots: [
      [[16, 15, 24], [-6, 3, -8], 50],
      [[-20, 7, 4], [-29, 1.6, -14], 54],
      [[-12, 9, 27], [-24, 3, 18], 54],
      [[24, 8, 6], [12, 2, 12], 54],
      [[24, 9, -4], [33, 3, -13], 54],
    ],
  },
  park: {
    zenith: c('#2f7fe0', 0.95),
    horizon: c('#cfe8f6', 1.0),
    toward: c('#fff0c8', 1.15),
    cloud: 0.50,
    fogNear: c('#b4d8ee', 0.95),
    fogSun: c('#fdeccb', 1.0),
    fog: new Vector3(0.0022, 0, 0.05),
    grade: { exposure: 1.02, contrast: 1.08, vivid: 1.14, shadows: [-0.004, 0.0, 0.012], lights: [0.010, 0.004, -0.008], corner: 0.16, glow: 0.08 },
    cover: new Color(0.56, 0.92, 0.34),
    air: 'none',
    shots: [
      [[1.4, 2.6, 47], [0.6, 4.6, 0], 52],
      [[14, 7, 30], [-7, 3.6, 24], 50],
      [[17, 8, 4], [0, 8, -13.4], 54],
      [[40, 9, 6], [28, 3, -12], 54],
      [[-35, 7, 22], [-20, 3, 2], 52],
    ],
  },
  manor: {
    zenith: c('#1a1f4e', 0.42),
    horizon: c('#5a4a86', 0.46),
    toward: c('#8f8fce', 0.55),
    cloud: 0.42,
    night: 0.8,
    moon: 0.085,
    fogNear: c('#4b4478', 0.42),
    fogSun: c('#8a8fd0', 0.5),
    fog: new Vector3(0.0075, 0.5, 0.11),
    grade: { exposure: 2.0, contrast: 1.1, vivid: 1.14, shadows: [0.002, -0.002, 0.016], lights: [0.014, 0.004, -0.010], corner: 0.26, glow: 0.3 },
    cover: new Color(0.34, 0.50, 0.30),
    air: 'embers',
    shots: [
      [[0, 6.5, 24], [-10, 2.4, -2], 54],
      [[-24.6, 2.8, 40.5], [-29.5, 1, 20], 56],
      [[10, 3.6, 21], [14, 1.7, 30], 60],
      [[27, 4.2, 20], [34, 2.6, -2], 58],
      [[22, 6.2, -10], [10, 1.6, -25], 52],
    ],
  },
  moon: {
    zenith: c('#000000'),
    horizon: c('#000000'),
    toward: c('#000000'),
    cloud: 0,
    night: 1,
    orb: { kind: 'earth', way: [-0.55, 0.30, -0.78] },
    fogNear: c('#000000'),
    fogSun: c('#000000'),
    fog: new Vector3(0, 0, 0.05),
    grade: { exposure: 1.08, contrast: 1.12, vivid: 1.12, shadows: [-0.002, 0.0, 0.012], lights: [0.008, 0.004, -0.004], corner: 0.22, glow: 0.12 },
    cover: new Color(0.62, 0.62, 0.64),
    air: 'none',
    shots: [
      [[26, 6, 20], [10, 1.6, -2], 56],
      [[-44, 5, 50], [-34, 1, 24], 54],
      [[-41, 4.4, -8], [-21, 7, -28], 56],
      [[30, 3.4, 17], [13, 1.2, 9], 50],
      [[-4, 3, 48], [2, -1, 20], 58],
    ],
  },
  abyss: {
    zenith: c('#000000'),
    horizon: c('#000000'),
    toward: c('#000000'),
    cloud: 0,
    night: 1,
    orb: { kind: 'hole', way: [0.30, 0.20, -0.93] },
    warp: [c('#7fd4ff', 1.9), c('#b48cff', 1.8), c('#ffffff', 1.6)],
    beyond: '太空',
    fogNear: c('#000000'),
    fogSun: c('#000000'),
    fog: new Vector3(0, 0, 0.05),
    grade: { exposure: 1.12, contrast: 1.12, vivid: 1.16, shadows: [0.002, -0.002, 0.014], lights: [0.014, 0.004, -0.010], corner: 0.26, glow: 0.22 },
    cover: new Color(0.42, 0.38, 0.46),
    air: 'none',
    shots: [
      [[-42, 5, 46], [-26, 0, 24], 58],
      [[-16, 6, 48], [2, 0, 28], 58],
      [[14, 6, 20], [23, 2.6, -8], 54],
      [[-22, 8, 0], [-4, 2, -16], 54],
      [[0, 14, 60], [0, 2, 0], 58],
    ],
  },
  taiwan: {
    zenith: c('#2f7fdc', 0.95),
    horizon: c('#cfe6f2', 1.0),
    toward: c('#fff0cc', 1.15),
    cloud: 0.52,
    fogNear: c('#b2d6ea', 0.95),
    fogSun: c('#fdeccb', 1.0),
    fog: new Vector3(0.0016, 0, 0.04),
    grade: { exposure: 1.04, contrast: 1.08, vivid: 1.14, shadows: [-0.004, 0.0, 0.012], lights: [0.012, 0.004, -0.008], corner: 0.16, glow: 0.07 },
    cover: new Color(0.62, 0.86, 0.34),
    air: 'none',
    ride: 'above',
    sea: 0,
    shots: [
      [[62.4, 4.3, -127.1], [49, 2.5, -123], 56],
      [[10.8, 8.7, -110.6], [3.2, 3, -89.3], 56],
      [[-51.6, 4.8, 22.4], [-50.9, 2.5, 35.5], 60],
      [[-11.4, 11.3, 6.2], [-29.4, 7.7, 4.2], 58],
      [[-37.6, 4.9, 66.4], [-37.4, 0.7, 85.6], 58],
      [[8.6, 4.3, 73.1], [20.2, 1.4, 51.7], 58],
      [[-29.6, 9.1, -25.9], [-4, 2.6, -20.2], 58],
      [[72.5, 6.1, -82], [59.3, 3.9, -95], 56],
    ],
  },
  islets: {
    zenith: c('#101f58', 0.7),
    horizon: c('#a57aa6', 0.6),
    toward: c('#ff8a4a', 1.2),
    cloud: 0.5,
    night: 0.45,
    fogNear: c('#4f62a0', 0.55),
    fogSun: c('#f09a72', 0.8),
    fog: new Vector3(0.0022, 0, 0.05),
    grade: { exposure: 1.25, contrast: 1.1, vivid: 1.18, shadows: [-0.002, 0.0, 0.018], lights: [0.016, 0.004, -0.012], corner: 0.24, glow: 0.24 },
    cover: new Color(0.50, 0.72, 0.36),
    air: 'none',
    sea: 0,
    shots: [
      [[-62.6, 3.6, 38.8], [-50, 1.4, 42], 60],
      [[6.4, 6.2, 61.2], [23.7, -1.3, 64.2], 58],
      [[72.7, 6, 27.4], [65.2, 3.6, 12.2], 58],
      [[60.5, 3.6, -64.4], [50, 2.8, -66.6], 58],
      [[-41.8, 6.3, -64.1], [-34.3, 2.7, -32.3], 60],
    ],
  },
}

export const moodOf = (map: string): Mood => MOODS[map] ?? MOODS.frost
