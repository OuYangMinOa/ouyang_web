import { useEffect, useRef, useState } from 'react'
import { hiss, tone } from '../kit/audio'
import { useFrame } from '../kit/canvas'
import { ImageButtons } from '../kit/ui'
import { Range } from '../image-kit/controls'
import { useAppearance } from '../../theme'
import { ELEMENTS, World } from './world'
import './sandbox.css'

export default function Sandbox() {
  const ref = useRef<HTMLCanvasElement>(null)
  const world = useRef<World>(null)
  const image = useRef<ImageData>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const [element, setElement] = useState(1)
  const [size, setSize] = useState(3)
  const [paused, setPaused] = useState(false)
  const appearance = useAppearance()

  // 畫面多寬就開多大的世界，手機直的、電腦橫的
  useEffect(() => {
    const canvas = ref.current!
    const width = canvas.clientWidth
    const w = Math.max(90, Math.min(240, Math.round(width / 3.4)))
    const h = Math.round(w * (width < 520 ? 1.05 : 0.6))
    canvas.width = w
    canvas.height = h
    world.current = new World(w, h)
    world.current.scene()
    image.current = new ImageData(w, h)
  }, [])
  useEffect(() => world.current?.recolor(), [appearance])

  useFrame(() => {
    const w = world.current
    if (!w || !image.current) return
    for (const p of pointers.current.values()) w.paint(p.x, p.y, size, element)
    if (!paused && w.step()) {
      hiss({ filter: 'lowpass', freq: 700, to: 80, attack: 0.002, release: 0.5, volume: 0.35 })
      tone({ freq: 90, to: 35, attack: 0.002, release: 0.35, volume: 0.35 })
    }
    w.draw(image.current)
    ref.current?.getContext('2d')?.putImageData(image.current, 0, 0)
  })

  const locate = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const w = world.current!
    return { x: Math.floor(((e.clientX - box.left) / box.width) * w.w), y: Math.floor(((e.clientY - box.top) / box.height) * w.h) }
  }

  return (
    <div className="kit">
      <div className="sand-elements" role="group" aria-label="材料">
        {ELEMENTS.map((e) => (
          <button key={e.id} type="button" className={e.id === element ? 'active' : ''} aria-pressed={e.id === element} onClick={() => setElement(e.id)}>
            <span className="sand-swatch" style={{ background: `var(${e.color})` }} aria-hidden="true" />
            {e.name}
          </button>
        ))}
      </div>
      <canvas
        ref={ref}
        className="sand-world"
        role="img"
        aria-label="落沙的世界，按住撒材料"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          pointers.current.set(e.pointerId, locate(e))
        }}
        onPointerMove={(e) => {
          const from = pointers.current.get(e.pointerId)
          if (!from) return
          const to = locate(e)
          // 滑很快時中間要補滿，不然會斷成一點一點
          const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / Math.max(1, size))
          for (let i = 1; i < steps; i++) world.current?.paint(Math.round(from.x + ((to.x - from.x) * i) / steps), Math.round(from.y + ((to.y - from.y) * i) / steps), size, element)
          pointers.current.set(e.pointerId, to)
        }}
        onPointerUp={(e) => pointers.current.delete(e.pointerId)}
        onPointerCancel={(e) => pointers.current.delete(e.pointerId)}
      />
      <Range label="一次撒多少" value={size} min={1} max={12} onChange={setSize} />
      <ImageButtons render={() => enlarge(ref.current!)} name="落沙">
        <button type="button" className="secondary" onClick={() => setPaused(!paused)}>
          {paused ? '繼續' : '暫停'}
        </button>
        <button type="button" className="secondary" onClick={() => world.current?.clear()}>
          清空
        </button>
        <button type="button" className="secondary" onClick={() => world.current?.scene()}>
          小風景
        </button>
      </ImageButtons>
      <p className="muted kit-notes">
        試試看：用火點火藥、把水倒進岩漿、在植物旁邊澆水、用酸溶掉房子、把油倒在水上再點火。這裡沒有任何目標，弄髒了不用收。
      </p>
    </div>
  )
}

/** 存檔時放大成看得清楚的尺寸，保持一格一格的樣子 */
function enlarge(source: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = source.width * 6
  canvas.height = source.height * 6
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}
