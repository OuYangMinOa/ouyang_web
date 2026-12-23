import { useRef, useState } from 'react'
import { Range, Seg } from '../image-kit/controls'
import { decodeImage } from '../image-kit/files'
import { useFileDrop, useFilePicker } from '../image-kit/hooks'
import { cssColor, fitCanvas, newCanvas, useFrame } from '../kit/canvas'
import { encodeGif } from '../kit/gif'
import { Check, Chips, ImageButtons } from '../kit/ui'
import { MOTIONS } from './motions'
import './pet-gif.css'

const EMOJI = ['🐶', '🐱', '🐹', '🥟', '🧋', '💩', '🫠', '🥔', '🐸', '🗿', '🍞', '🐧']

export default function PetGif() {
  const [emoji, setEmoji] = useState('🐶')
  const [photo, setPhoto] = useState<ImageBitmap | null>(null)
  const [round, setRound] = useState(true)
  const [motion, setMotion] = useState(MOTIONS[0].value)
  const [speed, setSpeed] = useState(100)
  const [size, setSize] = useState('240')
  const [message, setMessage] = useState('')
  const viewRef = useRef<HTMLCanvasElement>(null)
  const move = MOTIONS.find((m) => m.value === motion)!
  const ms = (move.ms * 100) / speed

  const load = (files: File[]) => {
    if (!files[0]) return
    decodeImage(files[0]).then(
      (bitmap) => {
        setPhoto(bitmap)
        setMessage('')
      },
      (e: Error) => setMessage(e.message),
    )
  }
  const picker = useFilePicker(load)
  const { dragging, handlers } = useFileDrop(load, () => setMessage('請選圖片檔'))

  /** 圖片裁成正方形；選圓形就再切成圓的 */
  function picture(ctx: CanvasRenderingContext2D) {
    return (x: number, y: number, w: number, h: number) => {
      if (!photo) {
        ctx.save()
        ctx.translate(x + w / 2, y + h / 2)
        ctx.scale(w / 100, h / 100)
        ctx.font = `92px ${cssColor('--sans')}`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillStyle = '#1c1a17'
        ctx.fillText(emoji, 0, 6)
        ctx.restore()
        return
      }
      const side = Math.min(photo.width, photo.height)
      ctx.save()
      if (round) {
        ctx.beginPath()
        ctx.ellipse(x + w / 2, y + h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, 7)
        ctx.clip()
      }
      ctx.drawImage(photo, (photo.width - side) / 2, (photo.height - side) / 2, side, side, x, y, w, h)
      ctx.restore()
    }
  }

  function paint(ctx: CanvasRenderingContext2D, width: number, t: number) {
    ctx.save()
    ctx.clearRect(0, 0, width, width)
    ctx.scale(width / 100, width / 100)
    move.draw(ctx, t, picture(ctx))
    ctx.restore()
  }

  const count = move.frames ?? Math.max(8, Math.min(36, Math.round(ms / 50)))
  useFrame((_, t) => {
    const canvas = viewRef.current
    if (!canvas) return
    const w = canvas.clientWidth
    // 照輸出的格數跳，預覽看到的就是成品的樣子
    paint(fitCanvas(canvas, w, w), w, Math.floor((((t * 1000) / ms) % 1) * count) / count)
  })

  function render() {
    const s = Number(size)
    const { ctx } = newCanvas(s, s, true)
    return encodeGif(
      Array.from({ length: count }, (_, i) => {
        paint(ctx, s, i / count)
        return { image: ctx.getImageData(0, 0, s, s), delay: ms / count }
      }),
      { transparent: true },
    )
  }

  return (
    <div className="kit" {...handlers}>
      <div className="kit-split">
        <canvas ref={viewRef} className={`pet-view ${dragging ? 'over' : ''}`} role="img" aria-label={`動畫預覽：${move.label}`} />
        <div className="kit-col">
          <div className="kit-actions">
            <button type="button" onClick={picker.open}>
              {photo ? '換一張圖' : '選一張圖'}
            </button>
            {photo && (
              <button type="button" className="secondary" onClick={() => setPhoto(null)}>
                改用表情
              </button>
            )}
          </div>
          {picker.input}
          {message && <p className="error">{message}</p>}
          {photo ? (
            <Check checked={round} onChange={setRound}>
              切成圓形
            </Check>
          ) : (
            <>
              <Chips label="或先用表情試試" value={emoji} options={EMOJI.map((e) => ({ value: e, label: e }))} onPick={setEmoji} />
              <label>
                自己貼一個 emoji
                <input value={emoji} maxLength={12} onChange={(e) => setEmoji(e.target.value)} />
              </label>
            </>
          )}
          <Chips label="動作" value={motion} options={MOTIONS} onPick={setMotion} />
          <Range label="速度" value={speed} min={40} max={250} step={10} display={`${speed}%`} onChange={setSpeed} />
          <Seg label="輸出大小" value={size} options={['128', '240', '360'].map((v) => ({ value: v, label: v }))} onChange={setSize} />
        </div>
      </div>
      <ImageButtons render={render} name={`${move.label.replace(/^\S+\s/, '')}`} copy={false} />
      <p className="muted kit-notes">圖片只在你的瀏覽器裡處理，不會上傳。去背過的圖（可以先用「圖片去背」）效果最好，128 的大小剛好當 Discord 表情。</p>
    </div>
  )
}
