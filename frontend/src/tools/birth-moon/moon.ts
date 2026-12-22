import { newCanvas } from '../kit/canvas'

const RAD = Math.PI / 180
const sin = (deg: number) => Math.sin(deg * RAD)
const cos = (deg: number) => Math.cos(deg * RAD)
const mod = (n: number, m: number) => ((n % m) + m) % m

/** 朔望月的平均長度（天） */
export const MONTH = 29.530588861

/**
 * 月亮和太陽的黃經差（0 = 新月、90 = 上弦、180 = 滿月、270 = 下弦）。
 * Meeus《Astronomical Algorithms》第 47 章取最大的幾項，誤差約 0.3 度（半小時多）。
 */
export function elongation(time: Date): number {
  const d = time.getTime() / 86_400_000 + 2440587.5 - 2451545 + 69 / 86_400
  const D = 297.8502 + 12.19074912 * d
  const M = 357.5291 + 0.98560028 * d
  const N = 134.9634 + 13.06499295 * d
  const F = 93.2721 + 13.22935024 * d
  const moon =
    6.2888 * sin(N) + 1.274 * sin(2 * D - N) + 0.6583 * sin(2 * D) + 0.2136 * sin(2 * N) - 0.1851 * sin(M) - 0.1143 * sin(2 * F) +
    0.0588 * sin(2 * D - 2 * N) + 0.0571 * sin(2 * D - M - N) + 0.0533 * sin(2 * D + N) + 0.0458 * sin(2 * D - M) - 0.0409 * sin(M - N) - 0.0347 * sin(D) - 0.0304 * sin(M + N)
  const sun = 1.9146 * sin(M) + 0.02 * sin(2 * M)
  return mod(D + moon - sun, 360)
}

/** 被照亮的比例 0～1 */
export const litOf = (angle: number) => (1 - cos(angle)) / 2

export function phaseName(angle: number): { name: string; icon: string; text: string } {
  const names = [
    { name: '新月', icon: '🌑', text: '那天晚上看不到月亮。你把光留給自己了。' },
    { name: '眉月', icon: '🌒', text: '細細彎彎的一道，黃昏時掛在西邊，很快就下山。' },
    { name: '上弦月', icon: '🌓', text: '右半邊亮著，傍晚就在頭頂上，半夜下山。' },
    { name: '盈凸月', icon: '🌔', text: '快要滿了，還差一點點。這種月亮最亮、也最有期待。' },
    { name: '滿月', icon: '🌕', text: '整晚都在天上，連影子都很清楚。' },
    { name: '虧凸月', icon: '🌖', text: '剛剛滿過，晚一點才升起來，陪晚睡的人。' },
    { name: '下弦月', icon: '🌗', text: '左半邊亮著，半夜升起，早上出門還看得到。' },
    { name: '殘月', icon: '🌘', text: '清晨天亮前的一道細光，只有早起的人看得到。' },
  ]
  // 四個主要月相只算前後一天多，其他時間是中間的四種
  const near = (target: number) => Math.abs(mod(angle - target + 180, 360) - 180) < 7
  const main = [0, 90, 180, 270].findIndex(near)
  return names[main >= 0 ? main * 2 : Math.floor(angle / 90) * 2 + 1]
}

/** from 之後第一次到達黃經差 target 的時刻 */
export function nextPhase(from: Date, target: number): Date {
  let t = from.getTime() + (mod(target - elongation(from), 360) / 360) * MONTH * 86_400_000
  for (let i = 0; i < 6; i++) {
    const diff = mod(target - elongation(new Date(t)) + 180, 360) - 180
    t += (diff / 360) * MONTH * 86_400_000
  }
  return new Date(t)
}

/** 月海：[經度, 緯度, 橫半徑, 直半徑]（度），畫出認得出來的月亮 */
const SEAS: [number, number, number, number, number][] = [
  [-16, 33, 19, 17, 1], [18, 28, 12, 10, 1], [31, 8, 15, 11, 1], [59, 17, 8, 7, 1], [51, -8, 10, 14, 0.9], [35, -15, 6, 6, 0.9],
  [-17, -21, 12, 11, 0.85], [-39, -24, 7, 7, 0.95], [-57, 18, 18, 30, 0.8], [-45, -4, 16, 14, 0.7], [0, 57, 34, 4, 0.6], [4, 13, 5, 5, 0.7], [-23, -10, 9, 7, 0.75], [-31, 7, 10, 8, 0.6],
]
/** 亮的隕石坑和它的輻射紋：[經度, 緯度, 輻射紋長度] */
const RAYS: [number, number, number][] = [[-11, -43, 60], [-20, 10, 16], [-38, 8, 12], [-47, 24, 10], [61, -9, 14], [38, -33, 8]]

function hash(x: number, y: number, z: number) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647 ^ 0x5bd1e995)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
const smooth = (t: number) => t * t * (3 - 2 * t)
function noise(x: number, y: number, z: number) {
  const [xi, yi, zi] = [Math.floor(x), Math.floor(y), Math.floor(z)]
  const [u, v, w] = [smooth(x - xi), smooth(y - yi), smooth(z - zi)]
  const mix = (a: number, b: number, t: number) => a + (b - a) * t
  const at = (i: number, j: number, k: number) => hash(xi + i, yi + j, zi + k)
  return mix(
    mix(mix(at(0, 0, 0), at(1, 0, 0), u), mix(at(0, 1, 0), at(1, 1, 0), u), v),
    mix(mix(at(0, 0, 1), at(1, 0, 1), u), mix(at(0, 1, 1), at(1, 1, 1), u), v),
    w,
  )
}

let albedo: { size: number; values: Float32Array } | null = null

/** 月面每一點有多亮（0～1），只算一次 */
function surface(size: number): Float32Array {
  if (albedo?.size === size) return albedo.values
  const values = new Float32Array(size * size)
  const r = size / 2 - 1
  for (let py = 0; py < size; py++)
    for (let px = 0; px < size; px++) {
      const x = (px + 0.5 - size / 2) / r
      const y = -(py + 0.5 - size / 2) / r
      const d = x * x + y * y
      if (d > 1) continue
      const z = Math.sqrt(1 - d)
      const wobble = (noise(x * 5 + 7, y * 5, z * 5) - 0.5) * 9 + (noise(x * 14, y * 14 + 3, z * 14) - 0.5) * 4
      const lat = Math.asin(y) / RAD
      const lon = Math.atan2(x, z) / RAD
      let sea = 0
      for (const [slon, slat, rx, ry, depth] of SEAS) {
        const q = Math.hypot(((lon - slon) * cos(slat)) / rx, (lat - slat) / ry) + wobble / 28
        sea = Math.max(sea, depth * Math.max(0, Math.min(1, (1.12 - q) / 0.34)))
      }
      let light = 0.8 + (noise(x * 9, y * 9, z * 9) - 0.5) * 0.16 + (noise(x * 34, y * 34, z * 34) - 0.5) * 0.14
      light -= sea * 0.4
      for (const [clon, clat, reach] of RAYS) {
        const dx = (lon - clon) * cos(clat)
        const dy = lat - clat
        const dist = Math.hypot(dx, dy)
        if (dist > reach) continue
        const angle = Math.atan2(dy, dx)
        const ray = Math.max(0, noise(angle * 3.2 + clon, clat, dist * 0.04) - 0.42) * 1.5
        light += (dist < 1.9 ? 0.2 : ray * 0.3) * (1 - dist / reach)
      }
      values[py * size + px] = Math.max(0.12, Math.min(1, light))
    }
  albedo = { size, values }
  return values
}

/**
 * 畫一個月亮（透明背景）。angles 給兩個就是兩個月亮疊在一起：亮的部分都算亮，用兩種色調區分。
 * 方向是在台灣看的樣子：上弦月亮右邊。
 */
export function drawMoon(size: number, angles: number[]): HTMLCanvasElement {
  const { canvas, ctx } = newCanvas(size, size)
  const image = ctx.createImageData(size, size)
  const values = surface(size)
  const r = size / 2 - 1
  const suns = angles.map((a) => [sin(a), -cos(a)])
  const tints = angles.length > 1 ? [[255, 226, 178], [190, 214, 255]] : [[255, 246, 226]]
  for (let py = 0; py < size; py++)
    for (let px = 0; px < size; px++) {
      const x = (px + 0.5 - size / 2) / r
      const y = (py + 0.5 - size / 2) / r
      const d = x * x + y * y
      if (d > 1.02) continue
      const z = Math.sqrt(Math.max(0, 1 - d))
      const i = py * size + px
      let red = 0
      let green = 0
      let blue = 0
      suns.forEach(([sx, sz], k) => {
        const light = Math.max(0, Math.min(1, (x * sx + z * sz) * 3.2)) ** 0.8
        red += light * tints[k][0]
        green += light * tints[k][1]
        blue += light * tints[k][2]
      })
      const over = Math.max(1, Math.max(red, green, blue) / 255)
      // 暗的那一面留一點地球反照的微光
      const v = values[i]
      image.data[i * 4] = Math.max(16, (red / over) * v)
      image.data[i * 4 + 1] = Math.max(18, (green / over) * v)
      image.data[i * 4 + 2] = Math.max(28, (blue / over) * v)
      image.data[i * 4 + 3] = 255 * Math.max(0, Math.min(1, (1 - Math.sqrt(d)) * r + 0.5))
    }
  ctx.putImageData(image, 0, 0)
  return canvas
}

/** 兩個月亮疊起來亮了多少（0～1）：亮面的聯集 */
export function litTogether(a: number, b: number): number {
  // 明暗界線在赤道上的位置決定每條緯線亮哪一段，比例跟緯度無關，算赤道那條就好
  const span = (angle: number): [number, number] => {
    const edge = cos(angle)
    // 前半個月亮右邊（從界線到右緣），後半個月亮左邊
    return angle < 180 ? [edge, 1] : [-1, -edge]
  }
  const [a1, a2] = span(a)
  const [b1, b2] = span(b)
  const overlap = Math.max(0, Math.min(a2, b2) - Math.max(a1, b1))
  return Math.min(1, (a2 - a1 + (b2 - b1) - overlap) / 2)
}
