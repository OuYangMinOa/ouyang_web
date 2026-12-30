// 風景的顏色：每個風格幾個時刻，中間的照太陽的高度調出來。
// 這些是「畫」的顏料，不是介面的顏色，要逐格混色，所以寫在這裡、不在 index.css；
// 風景底下接到頁面的山坡和芒草用的是頁面自己的 --bg，換主題會跟著變。
import type { StylePreference } from '../theme'

/** 0～1 的紅綠藍 */
export type Rgb = readonly [number, number, number]

export type Mood = {
  /** 天空：頂端、中間、靠近地平線 */
  top: Rgb
  mid: Rgb
  low: Rgb
  /** 最遠的山 */
  haze: Rgb
  /** 最近的山 */
  rock: Rgb
  /** 照在山上的光，也是太陽旁邊的光暈 */
  light: Rgb
  /** 山腳的雲霧 */
  mist: Rgb
  /** 星星、城市的燈有多亮，0～1 */
  stars: number
  city: number
}

/** 太陽高度（度）、天頂、中間、地平線、遠山、近山、光、霧、星星、燈 */
type Key = [number, string, string, string, string, string, string, string, number, number]

// 由夜到日：-16 度以下是全黑的夜，-6 度是天還沒全暗的藍調時刻，0 度前後是日出日落，25 度以上是白天
const KEYS: Record<StylePreference, Key[]> = {
  // 墨與陽：夜是墨藍、日出日落是朱紅，白天的山是帶青的墨色
  ink: [
    [-16, '#050a1c', '#0e1a40', '#233768', '#2b3f6e', '#060913', '#8ea6dc', '#22335e', 1, 1],
    [-6, '#152250', '#3f4a90', '#a86f95', '#5b5f92', '#0d1126', '#d498a8', '#5a5a8a', 0.5, 1],
    [-1, '#2f4a86', '#8f7fae', '#f79a68', '#a97f93', '#1a1c36', '#ff9a5e', '#d09a94', 0.05, 0.7],
    [5, '#6d9ccb', '#bdd0dd', '#ffdfae', '#a3a6ae', '#1f2e3b', '#ffd08a', '#f0dfc6', 0, 0.12],
    [25, '#74abd4', '#b5d4e3', '#eff3ec', '#86a9bb', '#1b343d', '#fff3d2', '#e6eff0', 0, 0],
  ],
  // 暮山紫：白天是煙光裡的淡紫，日落是滿天的落霞，夜裡是凝夜紫
  dusk: [
    [-16, '#0c061c', '#1e1040', '#54296f', '#3a2164', '#0c0619', '#c9a8f5', '#4b2c78', 1, 1],
    [-6, '#231550', '#5c3187', '#cf6791', '#6b3f94', '#170c33', '#f7a5ac', '#8a4f9c', 0.5, 1],
    [-1, '#4c3c96', '#a469b8', '#ffb088', '#9465b4', '#25154f', '#ffb78c', '#c283b8', 0.06, 0.6],
    [5, '#8583cc', '#c6addf', '#ffd6c4', '#b9a2d2', '#43307a', '#ffd0b0', '#e9c8da', 0, 0.08],
    [25, '#989edb', '#c8c2ec', '#f0e6f8', '#b3a7da', '#4b3b88', '#fff0ea', '#e3d8f2', 0, 0],
  ],
  // 山嵐：一整天都在霧裡，只有濃淡的差別
  mist: [
    [-16, '#14181b', '#1f2629', '#2d3639', '#364043', '#12171a', '#a9b8bb', '#333d40', 0.35, 0.35],
    [-6, '#2a3338', '#465156', '#6d777a', '#6a7579', '#20282c', '#c4cfd1', '#6f7a7d', 0.12, 0.3],
    [-1, '#6b787e', '#98a3a6', '#c8c9c5', '#a5afb1', '#46545a', '#e6e0d4', '#bcc3c3', 0, 0.12],
    [5, '#a3b0b5', '#c5cdcf', '#e2e3df', '#bfc8ca', '#5c6b71', '#f2efe6', '#d9dddc', 0, 0],
    [25, '#b2bfc4', '#cfd7d9', '#e8ebea', '#c6d0d2', '#5f7077', '#f7f6f1', '#e3e7e6', 0, 0],
  ],
  // 塗鴉：蠟筆盒裡的顏色，夜裡是黑板
  doodle: [
    [-16, '#1c2b26', '#22332d', '#2c4038', '#3f564c', '#16231e', '#fff3c4', '#35493f', 1, 1],
    [-6, '#2d3a5c', '#5a5a8a', '#c985a0', '#7a78a0', '#2b3350', '#ffd2a8', '#8d84a8', 0.4, 1],
    [-1, '#6f8fd0', '#f0a9b8', '#ffb87a', '#d99ab0', '#4c5a86', '#ffd98a', '#f2b8a8', 0, 0.5],
    [2, '#7fb2e8', '#f6c9b4', '#ffcf7c', '#f0b691', '#a0705c', '#ffe3a0', '#f7d3b2', 0, 0.12],
    [6, '#8cc8f0', '#c9e6f2', '#ffe9a8', '#a9d3c4', '#4f9a78', '#fff0b0', '#d9efdc', 0, 0],
    [25, '#7cc4f2', '#b5e0f7', '#e6f6fa', '#a4d8c8', '#3f9a6c', '#fff6cc', '#d3f0e0', 0, 0],
  ],
  // 貼紙：平塗、對比強
  sticker: [
    [-16, '#101b45', '#1a2a63', '#2b3f86', '#3f539b', '#121b3f', '#ffe08a', '#33478d', 1, 1],
    [-6, '#2b2f78', '#6b4aa0', '#f0718f', '#7c5cab', '#241f56', '#ffc06b', '#8d63a8', 0.4, 1],
    [-1, '#5a6fd6', '#ff9aa8', '#ffb45c', '#d77fa8', '#4a3f86', '#ffd36b', '#ff9f8f', 0, 0.5],
    [2, '#5c9cf0', '#ffc0b0', '#ffcb62', '#f59a8e', '#8a4a92', '#ffe08a', '#ffc4a0', 0, 0.1],
    [6, '#6cc0f5', '#a9dcf7', '#ffe08f', '#8fd0c8', '#2f8f7a', '#fff0a8', '#c9ece0', 0, 0],
    [25, '#55b4f3', '#8fd0f8', '#cdecfb', '#84cfc4', '#23896f', '#fff6c2', '#bfe9df', 0, 0],
  ],
  // 花季：陽明山的櫻花，春天的霞和夜櫻
  bloom: [
    [-16, '#120918', '#2a1433', '#512a50', '#5b335a', '#150a1a', '#e8b0cf', '#4a2849', 0.9, 1],
    [-6, '#2a1a4a', '#6b3f7c', '#d57fa0', '#8d5f8f', '#241533', '#f3b0c4', '#9a6a92', 0.4, 1],
    [-1, '#6a5aa6', '#d98fb4', '#ffb39a', '#cf93ac', '#4a3158', '#ffc0a8', '#eab0b6', 0, 0.5],
    [5, '#9fb4e0', '#efc6da', '#ffe0cf', '#e3bccb', '#6a4a68', '#ffe0cc', '#f8dcdf', 0, 0.05],
    [25, '#8fb8e8', '#d8d4ee', '#fbe3ea', '#e0c3d4', '#5f4a6b', '#fff0ea', '#fae8ee', 0, 0],
  ],
  // 青花：白釉上的鈷藍，夜裡整片罩上藍釉
  porcelain: [
    [-16, '#040d2e', '#0a1c57', '#1a3a8c', '#25469a', '#050d2b', '#f0d08a', '#1c3a86', 0.9, 1],
    [-6, '#0e2263', '#2c4fa8', '#8fa6dc', '#4e6fc0', '#0b1a4e', '#f3d8a0', '#5f7fca', 0.35, 1],
    [-1, '#3a62b8', '#8facdf', '#efe0c8', '#8ea9dc', '#173a86', '#f7dcae', '#b9c9e8', 0, 0.4],
    [5, '#8fb0e2', '#c9d9f2', '#f7f2e6', '#adc3ea', '#1f4a9c', '#fbeccb', '#dfe8f6', 0, 0],
    [25, '#a5c2ec', '#d3e1f6', '#f4f8fd', '#afc6ec', '#1c4aa2', '#ffffff', '#e6eefa', 0, 0],
  ],
}

const parse = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as unknown as Rgb

export const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
]

export const css = (c: Rgb, alpha = 1) =>
  `rgb(${c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255)).join(' ')} / ${alpha})`

/** 看起來多亮（WCAG 的相對亮度），決定天空上的字用深色還是淺色 */
export function luminance(c: Rgb) {
  const [r, g, b] = c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** 兩個顏色的對比（WCAG），1～21 */
export function contrast(a: Rgb, b: Rgb) {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** 天空在某個高度的顏色，跟 vista.css 的 .vista-sky 同一條漸層；at 從最上面 0 到地平線 1 */
export function skyAt(mood: Mood, at: number): Rgb {
  if (at < 0.56) return mix(mood.top, mood.mid, Math.max(0, at) / 0.56)
  return mix(mood.mid, mood.low, Math.min(1, (at - 0.56) / 0.44))
}

/** 瀏覽器算出來的 rgb(…) 轉成 0～1 */
export function readRgb(value: string): Rgb {
  const parts = value.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0]
  const scale = value.startsWith('color(') ? 1 : 255
  return [parts[0] / scale, parts[1] / scale, parts[2] / scale]
}

export function moodAt(style: StylePreference, sunAltitude: number): Mood {
  const keys = KEYS[style]
  let i = 0
  while (i < keys.length - 2 && sunAltitude > keys[i + 1][0]) i++
  const a = keys[i]
  const b = keys[i + 1]
  const raw = Math.min(1, Math.max(0, (sunAltitude - a[0]) / (b[0] - a[0])))
  const t = raw * raw * (3 - 2 * raw)
  const color = (k: 1 | 2 | 3 | 4 | 5 | 6 | 7) => mix(parse(a[k]), parse(b[k]), t)
  return {
    top: color(1),
    mid: color(2),
    low: color(3),
    haze: color(4),
    rock: color(5),
    light: color(6),
    mist: color(7),
    stars: a[8] + (b[8] - a[8]) * t,
    city: a[9] + (b[9] - a[9]) * t,
  }
}

/** 深色主題的天空：整頁都是暗的，白天照原樣畫會刺眼。往那個風格的夜色壓三成，再補一點彩度才不會灰 */
export function darkMoodAt(style: StylePreference, sunAltitude: number): Mood {
  const day = moodAt(style, sunAltitude)
  const night = moodAt(style, -16)
  const t = 0.3 * Math.min(1, Math.max(0, (sunAltitude + 4) / 12))
  const dim = (key: 'top' | 'mid' | 'low' | 'haze' | 'rock' | 'mist') => {
    const color = mix(day[key], night[key], t)
    const gray = (color[0] + color[1] + color[2]) / 3
    return mix([gray, gray, gray], color, 1 + t * 0.8)
  }
  return { ...day, top: dim('top'), mid: dim('mid'), low: dim('low'), haze: dim('haze'), rock: dim('rock'), mist: dim('mist') }
}
