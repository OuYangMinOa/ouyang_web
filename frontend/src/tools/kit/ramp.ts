import { parseHex, rgbText, type RGB } from '../color-picker/color'

/** 幾個色碼（#rrggbb）連成一條漸層，回傳用 0–1 取色的函式；先算成一張表，一個畫面取幾千次也不會慢 */
export function colorRamp(colors: readonly string[], steps = 128): (t: number) => string {
  const stops = colors.map((c): RGB => parseHex(c) ?? [128, 128, 128])
  const table = Array.from({ length: steps }, (_, i) => {
    const at = (i / (steps - 1)) * (stops.length - 1)
    const from = stops[Math.floor(at)]
    const to = stops[Math.min(stops.length - 1, Math.floor(at) + 1)]
    return rgbText(from.map((v, k) => Math.round(v + (to[k] - v) * (at % 1))) as RGB)
  })
  return (t) => table[Math.max(0, Math.min(steps - 1, Math.round(t * (steps - 1))))]
}
