import { newCanvas } from '../kit/canvas'

/**
 * 一張半透明的圖，疊在白色上是 light、疊在黑色上是 dark。
 * 顏色 P（已乘上透明度）和透明度 a 要滿足：黑底看到 P、白底看到 P + (1 − a)，
 * 所以 1 − a = light − dark，也就是每一點 light 都要比 dark 亮。先把 light 壓到亮的那一半、dark 壓到暗的那一半。
 * 三個顏色共用一個透明度，彩色時取誤差最小的解。
 */
export function blend(light: ImageData, dark: ImageData, { split, color }: { split: number; color: boolean }): HTMLCanvasElement {
  const { width, height } = light
  const { canvas, ctx } = newCanvas(width, height, true)
  const out = ctx.createImageData(width, height)
  const L = light.data
  const D = dark.data
  const O = out.data
  for (let i = 0; i < L.length; i += 4) {
    let l0 = L[i], l1 = L[i + 1], l2 = L[i + 2]
    let d0 = D[i], d1 = D[i + 1], d2 = D[i + 2]
    if (!color) {
      l0 = l1 = l2 = 0.299 * l0 + 0.587 * l1 + 0.114 * l2
      d0 = d1 = d2 = 0.299 * d0 + 0.587 * d1 + 0.114 * d2
    }
    // 0～1；light 落在 split～1，dark 落在 0～split
    l0 = split + (l0 / 255) * (1 - split)
    l1 = split + (l1 / 255) * (1 - split)
    l2 = split + (l2 / 255) * (1 - split)
    d0 = (d0 / 255) * split
    d1 = (d1 / 255) * split
    d2 = (d2 / 255) * split
    const clear = (l0 + l1 + l2 - d0 - d1 - d2) / 3
    const a = Math.max(1 / 255, 1 - clear)
    const p = (l: number, d: number) => Math.max(0, Math.min(1, (l + d - clear) / 2 / a)) * 255
    O[i] = p(l0, d0)
    O[i + 1] = p(l1, d1)
    O[i + 2] = p(l2, d2)
    O[i + 3] = a * 255
  }
  ctx.putImageData(out, 0, 0)
  return canvas
}
