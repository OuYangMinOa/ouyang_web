/**
 * 桌面的顏色：從網站現在的風格（和深淺）算出來，寫在 jigsaw.css 的 `--jg-*`，這裡只是讀出來給 WebGL 用。
 */

import type { Look, Rgb } from './painter'

/** `color-mix()` 算出來的可能是 `color(srgb …)`、`oklab(…)`，畫到畫布上再讀回來最省事 */
function reader() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  return (color: string): [...Rgb, number] => {
    if (!ctx) return [0.5, 0.5, 0.5, 1]
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = color
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
    return [r / 255, g / 255, b / 255, a / 255]
  }
}

/** `host` 是套了 jigsaw.css 的元素 */
export function readLook(host: HTMLElement): Look {
  const read = reader()
  const probe = document.createElement('span')
  probe.hidden = true
  host.append(probe)
  const measure = (name: string) => {
    probe.style.color = `var(--jg-${name})`
    return read(getComputedStyle(probe).color)
  }
  const color = (name: string) => measure(name).slice(0, 3) as Rgb
  const look: Look = {
    mat: color('mat'),
    tray: color('tray'),
    stitch: color('stitch'),
    shade: color('shade'),
    paper: color('paper'),
    frame: color('frame'),
    glow: color('glow'),
    tip: color('tip'),
    pick: color('pick'),
    dark: measure('shade')[3],
  }
  probe.remove()
  return look
}

/** 每個人的顏色（`--lot-1` 到 `--lot-9`）變成 0xrrggbb，給拼片外面那一圈用 */
export function readInks(host: HTMLElement): number[] {
  const read = reader()
  const css = getComputedStyle(host)
  return Array.from({ length: 9 }, (_, i) => {
    const [r, g, b] = read(css.getPropertyValue(`--lot-${i + 1}`).trim())
    return Math.round(r * 255) * 65536 + Math.round(g * 255) * 256 + Math.round(b * 255)
  })
}
