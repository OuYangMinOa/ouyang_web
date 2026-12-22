import { useState } from 'react'
import { decodeImage, stem } from '../image-kit/files'
import { useFileDrop, useFilePicker, usePasteImages } from '../image-kit/hooks'
import { newCanvas } from './canvas'
import { drawSample, sampleName, type SampleId } from './samples'

export type Photo = {
  canvas: HTMLCanvasElement
  name: string
  /** 範例圖的代號；自己的圖片是空字串 */
  sample: SampleId | ''
}

/** 圖片來源：一開始是範例圖，可以選檔、拖曳、貼上。長邊超過 maxSide 會先縮小 */
export function usePhoto(first: SampleId, { maxSide = 1600, paste = true } = {}) {
  const [photo, setPhoto] = useState<Photo>(() => ({ canvas: drawSample(first), name: sampleName(first), sample: first }))
  const [error, setError] = useState('')

  const take = (files: File[]) => {
    const file = files[0]
    if (!file) return
    decodeImage(file).then(
      (bitmap) => {
        const k = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
        const { canvas, ctx } = newCanvas(bitmap.width * k, bitmap.height * k, true)
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        bitmap.close()
        setPhoto({ canvas, name: stem(file.name), sample: '' })
        setError('')
      },
      (e: Error) => setError(e.message),
    )
  }
  const { input, open } = useFilePicker(take)
  const { dragging, handlers } = useFileDrop(take, () => setError('請選圖片檔。'))
  usePasteImages((files) => paste && take(files))

  return { photo, error, input, open, dragging, handlers, take, pick: (id: SampleId) => setPhoto({ canvas: drawSample(id), name: sampleName(id), sample: id }) }
}
export type PhotoSource = ReturnType<typeof usePhoto>
