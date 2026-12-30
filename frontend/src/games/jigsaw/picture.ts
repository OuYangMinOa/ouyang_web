/**
 * 上傳前的圖片處理：解開、轉正、縮小、重新壓縮。
 * 每個進來拼的人都要下載整張圖、整張放進顯示卡，太大手機會受不了；重新壓縮也順便拿掉照片裡的拍攝地點。
 */

import { decodeHeic, decodeWithImg, isHeic } from '../../tools/image-convert/decode'

/** 跟後端的限制一樣（`backend/src/jigsaw.rs`），檔案大小留一點餘裕 */
const MAX_SIDE = 4096
const MIN_SIDE = 64
const MAX_BYTES = 7.5 * 1024 * 1024
/** 再多像素拼的時候也看不出來 */
const MAX_PIXELS = 12_000_000

export type Picture = {
  canvas: HTMLCanvasElement
  width: number
  height: number
}

/** 讀不了的檔案丟出說得清楚的錯誤 */
export async function openPicture(file: File): Promise<Picture> {
  const bitmap = await decode(file).catch(() => {
    throw new Error('這張圖打不開，換成 JPEG 或 PNG 試試')
  })
  const { width: w, height: h } = bitmap
  if (Math.min(w, h) < MIN_SIDE) {
    bitmap.close()
    throw new Error('這張圖太小了，換一張大一點的')
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h), Math.sqrt(MAX_PIXELS / (w * h)))
  const canvas = draw(bitmap, w * scale, h * scale)
  bitmap.close()
  return { canvas, width: canvas.width, height: canvas.height }
}

async function decode(file: File): Promise<ImageBitmap> {
  if (await isHeic(file)) return decodeHeic(file)
  try {
    return await createImageBitmap(file)
  } catch {
    // SVG 之類 createImageBitmap 不吃的
    return decodeWithImg(file)
  }
}

function draw(source: CanvasImageSource, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(height))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('瀏覽器的記憶體不夠，關掉幾個分頁再試一次')
  // 透明的地方墊成白色，拼片不會有洞
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}

const encode = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality))

/** 壓成 WebP（Safari 不會壓，改用 JPEG）；太大就先降品質，再縮小 */
export async function pack({ canvas }: Picture): Promise<Blob> {
  let source = canvas
  for (const [quality, scale] of [[0.86, 1], [0.72, 1], [0.72, 0.75], [0.6, 0.5]]) {
    if (scale < 1) source = draw(canvas, canvas.width * scale, canvas.height * scale)
    let blob = await encode(source, 'image/webp', quality)
    if (blob?.type !== 'image/webp') blob = await encode(source, 'image/jpeg', quality + 0.02)
    if (blob && blob.size <= MAX_BYTES) return blob
  }
  throw new Error('這張圖壓不小，換一張試試')
}
