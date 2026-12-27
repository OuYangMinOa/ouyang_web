// 抓場景要用的檔案：照片貼圖、模型、錄音。失敗會再試兩次，離開頁面就全部取消。
import type { Kit, Tex } from './gl'

/** 小螢幕用小一號的圖（檔名多一個 -s）：1 MB 左右就夠，手機的記憶體也比較吃緊 */
export function smallScreen(): boolean {
  if (typeof window === 'undefined') return false
  const px = Math.min(window.screen.width, window.screen.height) * Math.min(window.devicePixelRatio || 1, 2)
  return window.matchMedia('(pointer: coarse)').matches ? px < 1500 : px < 800
}

export class Loader {
  private kit: Kit
  private files: Record<string, string>
  private small: boolean
  private signal: AbortSignal
  private report: (part: number) => void
  private asked = 0
  private done = 0

  constructor(kit: Kit, files: Record<string, string>, signal: AbortSignal, report: (part: number) => void, small = smallScreen()) {
    this.kit = kit
    this.files = files
    this.signal = signal
    this.report = report
    this.small = small
  }

  private async get(path: string): Promise<Response> {
    const url = this.files[path]
    if (!url) throw new Error(`沒有這個檔案：${path}`)
    this.asked++
    for (let i = 0; ; i++) {
      try {
        const res = await fetch(url, { signal: this.signal })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return res
      } catch (e) {
        if (this.signal.aborted || i >= 2) throw e
        await new Promise((r) => setTimeout(r, 400 * 3 ** i))
      }
    }
  }

  private tick() {
    this.done++
    this.report(this.done / this.asked)
  }

  async bytes(path: string): Promise<ArrayBuffer> {
    const data = await (await this.get(path)).arrayBuffer()
    this.tick()
    return data
  }

  /** `./plates/a.webp`；小螢幕而且有小張的就用 `./plates/a-s.webp` */
  async picture(path: string, options: { color?: boolean; repeat?: boolean; mips?: boolean; linear?: boolean } = {}): Promise<Tex> {
    const less = path.replace(/\.(\w+)$/, '-s.$1')
    const blob = await (await this.get(this.small && this.files[less] ? less : path)).blob()
    const image = await decode(blob)
    this.signal.throwIfAborted()
    const tex = this.kit.picture(image, options)
    if ('close' in image) image.close()
    this.tick()
    return tex
  }
}

/** 在背景解開圖片，主畫面不會卡住；不支援的瀏覽器用 <img> */
async function decode(blob: Blob): Promise<ImageBitmap | HTMLImageElement> {
  try {
    return await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
  } catch {
    const url = URL.createObjectURL(blob)
    try {
      const image = new Image()
      image.src = url
      await image.decode()
      return image
    } finally {
      // 解好的圖還握在手上，網址可以先收掉
      setTimeout(() => URL.revokeObjectURL(url), 5000)
    }
  }
}
