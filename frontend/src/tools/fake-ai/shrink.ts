/** 附的圖片縮到長邊 1000 以內再轉成 data URL：對話才存得進瀏覽器，存成圖片時也要用這種網址 */
export async function shrink(file: File, max = 1000): Promise<string> {
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const k = Math.min(1, max / Math.max(image.width, image.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.width * k))
  canvas.height = Math.max(1, Math.round(image.height * k))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('瀏覽器無法建立畫布')
  // JPEG 沒有透明，先鋪白底
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  image.close()
  return canvas.toDataURL('image/jpeg', 0.86)
}
