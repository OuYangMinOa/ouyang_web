import { useEffect, useRef, useState } from 'react'
import { Range, Swatches } from '../image-kit/controls'
import { newCanvas, useFrame } from '../kit/canvas'
import { Check, ImageButtons } from '../kit/ui'
import './kaleidoscope.css'

const SIZE = 1200
/** 畫出來的圖的底色，跟網站主題無關 */
const BACKDROPS = [
  { value: '#0b0e1a', label: '夜空' },
  { value: '#fffdf7', label: '白紙' },
  { value: '#2a1a3a', label: '深紫' },
  { value: '#10302b', label: '墨綠' },
]
const INKS = [
  { value: 'rainbow', label: '彩虹' },
  { value: '#f2b84b', label: '金' },
  { value: '#ff7b9c', label: '粉紅' },
  { value: '#79c0ff', label: '天藍' },
  { value: '#7ee787', label: '嫩綠' },
  { value: '#ffffff', label: '白' },
  { value: '#1c1a17', label: '黑' },
]

type Point = { x: number; y: number }

export default function Kaleidoscope() {
  const [slices, setSlices] = useState(8)
  const [mirror, setMirror] = useState(true)
  const [ink, setInk] = useState('rainbow')
  const [width, setWidth] = useState(7)
  const [back, setBack] = useState(BACKDROPS[0].value)
  const [auto, setAuto] = useState(true)
  const [history, setHistory] = useState(0)
  const viewRef = useRef<HTMLCanvasElement>(null)
  const layer = useRef<ReturnType<typeof newCanvas>>(null)
  const undo = useRef<ImageBitmap[]>([])
  const last = useRef(new Map<number, Point>())
  const hue = useRef(200)
  const robot = useRef({ t: 0, a: 0.7, b: 1.1, c: 0.4, prev: null as Point | null })

  const getLayer = () => (layer.current ??= newCanvas(SIZE, SIZE))

  /** 畫一小段，然後照著份數轉一圈（開鏡像就多畫一份對稱的） */
  function stroke(from: Point, to: Point, size: number) {
    const { ctx } = getLayer()
    const speed = Math.hypot(to.x - from.x, to.y - from.y)
    hue.current = (hue.current + 0.5 + speed * 0.12) % 360
    ctx.strokeStyle = ink === 'rainbow' ? `hsl(${hue.current} 90% ${back === '#fffdf7' ? 48 : 64}%)` : ink
    ctx.lineWidth = size
    ctx.lineCap = 'round'
    for (let i = 0; i < slices; i++)
      for (const flip of mirror ? [1, -1] : [1]) {
        ctx.save()
        ctx.translate(SIZE / 2, SIZE / 2)
        ctx.rotate((i * 2 * Math.PI) / slices)
        ctx.scale(1, flip)
        ctx.beginPath()
        ctx.moveTo(from.x, from.y)
        ctx.lineTo(to.x + 0.01, to.y)
        ctx.stroke()
        ctx.restore()
      }
  }

  function show() {
    const ctx = viewRef.current?.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = back
    ctx.fillRect(0, 0, SIZE, SIZE)
    ctx.drawImage(getLayer().canvas, 0, 0)
  }
  useEffect(show, [back])

  // 沒人畫的時候自己畫：幾個不同週期的圓疊在一起，偶爾換一組
  useFrame((dt) => {
    const r = robot.current
    for (let k = 0; k < 3; k++) {
      r.t += dt / 3
      if (Math.floor(r.t / 14) !== Math.floor((r.t - dt / 3) / 14)) {
        r.a = 0.3 + Math.random() * 1.2
        r.b = 0.5 + Math.random() * 1.7
        r.c = 0.15 + Math.random() * 0.6
        r.prev = null
      }
      const d = SIZE * (0.24 + 0.2 * Math.sin(r.t * r.c))
      const p = { x: Math.cos(r.t * r.a) * d + Math.cos(r.t * r.b * 2.3) * SIZE * 0.06, y: Math.sin(r.t * r.b) * d }
      if (r.prev) stroke(r.prev, p, 1.5 + width * (0.4 + 0.4 * Math.sin(r.t * 1.7)))
      r.prev = p
    }
    show()
  }, auto)

  const locate = (e: React.PointerEvent<HTMLCanvasElement>): Point => {
    const box = e.currentTarget.getBoundingClientRect()
    return { x: ((e.clientX - box.left) / box.width - 0.5) * SIZE, y: ((e.clientY - box.top) / box.height - 0.5) * SIZE }
  }

  function clear() {
    getLayer().ctx.clearRect(0, 0, SIZE, SIZE)
    for (const b of undo.current) b.close()
    undo.current = []
    setHistory(0)
    show()
  }

  return (
    <div className="kit">
      <div className="kit-split">
        <canvas
          ref={viewRef}
          width={SIZE}
          height={SIZE}
          className="kaleido"
          role="img"
          aria-label="萬花筒畫布，用手指或滑鼠畫"
          onPointerDown={(e) => {
            if (auto) {
              setAuto(false)
              robot.current.prev = null
            }
            e.currentTarget.setPointerCapture(e.pointerId)
            const p = locate(e)
            last.current.set(e.pointerId, p)
            void createImageBitmap(getLayer().canvas).then((b) => {
              undo.current = [...undo.current.slice(-11), b]
              setHistory(undo.current.length)
              stroke(p, p, width)
              show()
            })
          }}
          onPointerMove={(e) => {
            const from = last.current.get(e.pointerId)
            if (!from) return
            const p = locate(e)
            // 觸控筆有壓力感應就用，一般滑鼠和手指是固定的粗細
            stroke(from, p, width * (e.pointerType === 'pen' ? 0.3 + e.pressure * 1.4 : 1))
            last.current.set(e.pointerId, p)
            show()
          }}
          onPointerUp={(e) => last.current.delete(e.pointerId)}
          onPointerCancel={(e) => last.current.delete(e.pointerId)}
        />
        <div className="kit-col">
          <Check checked={auto} onChange={setAuto} hint="看它畫也很療癒。自己下筆就會停">
            自己畫給你看
          </Check>
          <Range label="分成幾份" value={slices} min={2} max={24} onChange={setSlices} />
          <Range label="筆粗" value={width} min={1} max={40} onChange={setWidth} />
          <Check checked={mirror} onChange={setMirror}>
            鏡像對稱
          </Check>
          <div className="kaleido-inks" role="group" aria-label="顏色">
            {INKS.map((i) => (
              <button key={i.value} type="button" className={`${i.value} ${ink === i.value ? 'active' : ''}`} aria-label={i.label} aria-pressed={ink === i.value} style={i.value === 'rainbow' ? undefined : { background: i.value }} onClick={() => setInk(i.value)} />
            ))}
          </div>
          <Swatches label="底色" value={back} options={BACKDROPS} onChange={setBack} />
          <div className="kit-actions">
            <button
              type="button"
              className="secondary"
              disabled={history === 0}
              onClick={() => {
                const b = undo.current.pop()
                setHistory(undo.current.length)
                if (!b) return
                const { ctx } = getLayer()
                ctx.clearRect(0, 0, SIZE, SIZE)
                ctx.drawImage(b, 0, 0)
                b.close()
                show()
              }}
            >
              復原
            </button>
            <button type="button" className="secondary" onClick={clear}>
              清空
            </button>
          </div>
        </div>
      </div>
      <ImageButtons render={() => viewRef.current!} name="萬花筒" />
    </div>
  )
}
