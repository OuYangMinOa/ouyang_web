import { useEffect, useRef, useState } from 'react'
import { Range } from '../image-kit/controls'
import { newCanvas, useFrame } from '../kit/canvas'
import { PhotoPicker } from '../kit/PhotoPicker'
import { usePhoto } from '../kit/usePhoto'
import { Check, Chips, CopyButton, ImageButtons } from '../kit/ui'
import { convert, paint, STYLES, toText } from './render'
import './image-ascii.css'

export default function ImageAscii() {
  const source = usePhoto('cat', { maxSide: 1200 })
  const [styleId, setStyleId] = useState(STYLES[0].id)
  const [cols, setCols] = useState(90)
  const [contrast, setContrast] = useState(1.2)
  const [invert, setInvert] = useState(true)
  const [color, setColor] = useState(true)
  const [words, setWords] = useState('喵嗚罐罐')
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [message, setMessage] = useState('')
  const viewRef = useRef<HTMLCanvasElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const wait = useRef(0)
  const style = STYLES.find((s) => s.id === styleId)!
  // 國字和 emoji 是方的，同樣的寬度格數減半才看得清楚
  const count = style.ratio === 1 ? Math.round(cols * 0.6) : cols

  const current = () => {
    const video = videoRef.current
    const live = stream && video && video.videoWidth > 0
    const [s, w, h] = live ? ([video, video.videoWidth, video.videoHeight] as const) : ([source.photo.canvas, source.photo.canvas.width, source.photo.canvas.height] as const)
    return convert(s, w, h, style, { cols: count, invert, contrast, words, flip: !!live })
  }
  const draw = (canvas: HTMLCanvasElement, cell: number) => paint(current(), style, { invert, color, cell }, canvas)

  useEffect(() => {
    if (!stream && viewRef.current) draw(viewRef.current, 14)
  })
  // 鏡頭一秒畫 12 次就夠了
  useFrame((dt) => {
    wait.current += dt
    if (wait.current < 1 / 12 || !viewRef.current) return
    wait.current = 0
    draw(viewRef.current, 14)
  }, !!stream)

  useEffect(() => {
    if (!stream) return
    const video = videoRef.current
    if (video) {
      video.srcObject = stream
      void video.play().catch(() => {})
    }
    return () => stream.getTracks().forEach((t) => t.stop())
  }, [stream])

  async function camera() {
    setMessage('')
    try {
      setStream(await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 } } }))
    } catch {
      setMessage('打不開鏡頭：沒有鏡頭，或是沒有允許使用。')
    }
  }

  return (
    <div className="kit" {...source.handlers}>
      <PhotoPicker source={source} />
      <div className="kit-split">
        <div className="kit-col">
          <div className="ascii-view">
            <canvas ref={viewRef} role="img" aria-label="用文字拼成的圖" />
          </div>
          <video ref={videoRef} className="ascii-video" playsInline muted />
          <ImageButtons
            render={() => {
              const { canvas } = newCanvas(1, 1)
              draw(canvas, Math.min(28, 4000 / count))
              return canvas
            }}
            name={`${source.photo.name}-文字畫`}
          >
            <CopyButton text={() => toText(current())} label="複製文字" disabled={style.custom} />
          </ImageButtons>
        </div>
        <div className="kit-col">
          <Chips label="用什麼字" value={styleId} options={STYLES.map((s) => ({ value: s.id, label: s.name }))} onPick={setStyleId} />
          {style.custom && (
            <label>
              要用的字
              <input value={words} maxLength={40} onChange={(e) => setWords(e.target.value)} />
            </label>
          )}
          <Range label="細緻程度" value={cols} min={30} max={200} step={2} onChange={setCols} display={`一行 ${count} 個字`} />
          <Range label="對比" value={contrast} min={0.6} max={2.4} step={0.1} onChange={setContrast} display={contrast.toFixed(1)} />
          <Check checked={invert} onChange={setInvert}>
            深色背景
          </Check>
          <Check checked={color} onChange={setColor}>
            用原圖的顏色
          </Check>
          {stream ? (
            <button type="button" className="danger" onClick={() => setStream(null)}>
              關掉鏡頭
            </button>
          ) : (
            <button type="button" className="secondary" onClick={() => void camera()}>
              📷 用鏡頭即時變成文字
            </button>
          )}
          {message && <p className="error">{message}</p>}
          <p className="muted kit-notes">複製的文字要用等寬字型看才不會歪掉（記事本、程式編輯器）。「用我的字填滿」的濃淡是靠顏色，所以只能存成圖片。</p>
        </div>
      </div>
    </div>
  )
}
