// 風景怎麼放進畫面：手機看得窄一點、桌機看得寬一點。太陽、名字、山都照這裡的數字對齊
import data from './skyline.json'

export type Frame = {
  width: number
  height: number
  /** 畫面左緣在方位範圍（skyline.json 的 az）的哪裡，和畫面看得到多寬，都是 0～1 */
  from: number
  span: number
  /** 地平線離上緣幾 px */
  horizon: number
  /** 山的高度一個單位（大約是仰角一度）是幾 px */
  scale: number
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** 台北 101 在方位範圍裡的位置，窄螢幕時讓它留在畫面裡 */
const TOWER = data.tower.x

export function frameOf(width: number, height: number): Frame {
  const wide = clamp((width - 360) / (1440 - 360), 0, 1.35)
  const span = clamp(0.33 + 0.4 * wide, 0.33, 0.86)
  const from = clamp(TOWER - span * (0.2 + 0.12 * wide), 0, 1 - span)
  const horizon = height * 0.55
  return { width, height, from, span, horizon, scale: (height - horizon) / 5.1 }
}

const decode = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))

export const BANDS = data.bands.map((band) => ({ min: band.min, max: band.max, values: decode(band.data) }))
export const LIGHTS = decode(data.lights)
export const TOWER_AT = data.tower
export const RELIEF_RANGE = data.relief

/** 第 i 層（0 最近）的稜線在畫面 x（px）的高度，回傳離上緣幾 px */
export function ridgeY(frame: Frame, i: number, x: number) {
  const band = BANDS[i]
  const at = clamp(frame.from + (x / frame.width) * frame.span, 0, 1) * (band.values.length - 1)
  const k = Math.min(band.values.length - 2, Math.floor(at))
  const v = band.values[k] + (band.values[k + 1] - band.values[k]) * (at - k)
  return frame.horizon - (band.min + ((band.max - band.min) * v) / 255) * frame.scale
}

/** 畫面中間那一段（名字站的地方）最高的山頭，離上緣幾 px */
export function peakY(frame: Frame) {
  let top = frame.horizon
  for (let i = 2; i < BANDS.length; i++)
    for (let x = frame.width * 0.12; x < frame.width * 0.88; x += 6) top = Math.min(top, ridgeY(frame, i, x))
  return top
}

/** 太陽或月亮在畫面上的位置：左邊升起、右邊落下，越高越靠近頂端 */
export function skyPoint(frame: Frame, body: { altitude: number; progress: number }) {
  // 從一千一百公尺高的山上看，海平面比水平線低一度，太陽是落到那裡
  const sea = frame.horizon + frame.scale
  const room = sea - Math.min(78, frame.height * 0.14)
  const up = body.altitude >= 0 ? 1 - Math.exp(-body.altitude / 24) : body.altitude / 14
  return { x: frame.width * (0.5 + 0.43 * body.progress), y: sea - up * room }
}
