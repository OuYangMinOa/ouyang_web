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
  fogNear: Color
  fogSun: Color
  /** 濃度、從哪個高度開始變薄、變薄多快 */
  fog: Vector3
  grade: Grade
  /** 地上的草、沙 */
  cover: Color
  /** 飄的東西：雪、螢火蟲、灰塵 */
  air: 'snow' | 'embers' | 'dust' | 'none'
  /** 球被載著走的時候在地底下、肚子裡：鏡頭留在外面跟 */
  above?: boolean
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
    above: true,
    shots: [
      [[2, 9, 62], [26, 7.4, 34], 46],
      [[9, 5.5, -13], [-1, 2.4, 1], 54],
      [[38, 5, -20], [24, 1.6, -32], 54],
      [[-23, 11.5, -38], [-30, 6.4, -34], 56],
      [[34, 7, 52], [52, 3, 30], 46],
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
}

export const moodOf = (map: string): Mood => MOODS[map] ?? MOODS.frost
