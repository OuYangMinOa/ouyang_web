// 巨像的臉：一張石雕的面具。整張臉是一片彎曲的面，五官照高低一塊一塊疊上去；
// 眼睛的光、臉上的線畫在花紋圖上（`ornament.ts`），兩邊用同一個對應，線才會剛好落在眼窩裡。
// 座標：原點在兩眼中間往下一點，x 往它的左手邊、y 往上、z 往前，單位是公尺。
import { MathUtils, type Vector3 } from 'three'

const { smoothstep, clamp } = MathUtils

/** 下巴、額頭的高度 */
const CHIN = -1.72
const TOP = 1.72
/** 臉往兩側包過去的角度 */
const WRAP = 1.3
export const FACE_W = 3.1
export const FACE_H = TOP - CHIN
/** 眼睛的位置 */
export const EYE = { x: 0.52, y: 0.2 }

/** 由下往上，臉有多寬（一半）：下巴尖尖的、顴骨那裡最寬 */
const WIDTH: readonly (readonly [number, number])[] = [[0, 0.3], [0.05, 0.47], [0.14, 0.72], [0.28, 0.98], [0.45, 1.17], [0.6, 1.24], [0.8, 1.2], [1, 1.02]]

function halfWidth(v: number): number {
  let i = 1
  while (i < WIDTH.length - 1 && WIDTH[i][0] < v) i++
  const [a, wa] = WIDTH[i - 1]
  const [b, wb] = WIDTH[i]
  const t = clamp((v - a) / (b - a), 0, 1)
  return wa + (wb - wa) * t * t * (3 - 2 * t) * 0.35 + (wb - wa) * t * 0.65
}

/** 臉上的一點 → 花紋圖上的位置（0～1） */
export function faceUv(x: number, y: number): [number, number] {
  const v = (y - CHIN) / FACE_H
  return [0.5 + Math.asin(clamp((x / halfWidth(v)) * Math.sin(WRAP), -1, 1)) / WRAP / 2, v]
}

const bump = (x: number, y: number, cx: number, cy: number, rx: number, ry: number) => Math.exp(-(((x - cx) / rx) ** 2) - ((y - cy) / ry) ** 2)
/** 一條橫的稜：上緩下陡（`below` 比 `above` 小就是往裡切的眉骨、唇） */
const ledge = (d: number, above: number, below: number) => (d > 0 ? Math.exp(-((d / above) ** 2)) : Math.exp(-((d / below) ** 2)))

/** 五官往前凸多少 */
function relief(x: number, y: number): number {
  const s = Math.abs(x)
  let z = 0
  // 眉骨：從鼻樑往外、往上挑，下面切進眼窩
  const brow = 0.4 + (s - 0.1) * 0.24 - Math.max(0, s - 0.78) * 0.55
  z += 0.2 * ledge(y - brow, 0.24, 0.07) * smoothstep(1.12 - s, 0, 0.3) * (0.62 + 0.38 * smoothstep(s, 0.05, 0.3))
  // 眉心往下壓：不高興的樣子
  z -= 0.07 * bump(x, y, 0, 0.62, 0.1, 0.16)
  // 眼窩、眼皮
  z -= 0.2 * bump(s, y, EYE.x, EYE.y - 0.01, 0.33, 0.17)
  z += 0.11 * bump(s, y, EYE.x + 0.01, EYE.y - 0.02, 0.27, 0.1)
  // 鼻子：一個由窄變寬的楔子，鼻頭往前頂、底下切平
  const along = clamp((0.42 - y) / 0.92, 0, 1)
  const wide = 0.12 + 0.1 * along * along
  const wedge = clamp(1.12 - s / wide, 0, 1)
  z += (0.15 + 0.33 * along ** 1.25) * wedge ** 0.8 * smoothstep(y, -0.6, -0.49) * (1 - smoothstep(y, 0.4, 0.62))
  z += 0.11 * bump(s, y, 0.2, -0.44, 0.08, 0.085)
  // 顴骨、法令紋、兩頰凹進去
  z += 0.14 * bump(s, y, 0.8, -0.08, 0.3, 0.2)
  z -= 0.1 * bump(s, y, 0.78, -0.72, 0.24, 0.36)
  z -= 0.05 * bump(s, y - (s - 0.3) * -0.9, 0.34, -0.62, 0.07, 0.24)
  // 嘴：上唇、唇縫、下唇
  const lips = smoothstep(0.44 - s, 0, 0.16)
  const line = -0.9 - 0.05 * smoothstep(s, 0.12, 0.42) + 0.018 * Math.exp(-((s / 0.06) ** 2))
  z += 0.13 * ledge(y - line - 0.055, 0.075, 0.05) * lips
  z += 0.14 * ledge(y - line + 0.085, 0.06, 0.07) * smoothstep(0.36 - s, 0, 0.16)
  z -= 0.07 * Math.exp(-(((y - line) / 0.024) ** 2)) * smoothstep(0.5 - s, 0, 0.14)
  z += 0.05 * bump(x, y, 0, -0.76, 0.2, 0.12) - 0.035 * bump(x, y, 0, -0.72, 0.045, 0.1)
  z -= 0.06 * bump(x, y, 0, -1.13, 0.3, 0.07)
  // 下巴：方的、往前
  z += 0.2 * bump(x, y, 0, -1.42, 0.36, 0.2)
  return z
}

/** 臉的面：u 從它的右臉到左臉、v 從下巴到額頭 */
export function facePoint(u: number, v: number, out: Vector3) {
  // 五官的地方格子密一點
  const a = (u - 0.5) * 2
  const half = halfWidth(v)
  const x = (Math.sin(a * WRAP) / Math.sin(WRAP)) * half
  const y = CHIN + v * FACE_H
  // 整張臉的底：側面往後彎、額頭和下巴往後收
  const deep = 0.98 + 0.12 * smoothstep(v, 0.1, 0.45) - 0.34 * smoothstep(v, 0.72, 1) ** 1.6 - 0.2 * (1 - smoothstep(v, 0, 0.14))
  const z = Math.cos(a * WRAP) ** 0.86 * deep
  out.set(x, y - 0.1 * (1 - smoothstep(v, 0, 0.12)) * Math.cos(a * 1.5), z + relief(x, y))
}
