import { useEffect, useRef } from 'react'
import { useAppearance } from '../../theme'
import { cssColor, fitCanvas } from './canvas'
import './kit.css'

/** 聲音的波形 */
export function Wave({ data, label }: { data: Float32Array; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const look = useAppearance()
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const draw = () => {
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      if (!w) return
      const ctx = fitCanvas(canvas, w, h)
      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = cssColor('--accent')
      const bars = Math.floor(w / 4)
      const step = data.length / bars
      let top = 0.05
      for (let i = 0; i < data.length; i += 16) top = Math.max(top, Math.abs(data[i]))
      for (let b = 0; b < bars; b++) {
        let peak = 0
        for (let i = Math.floor(b * step); i < (b + 1) * step; i += 8) peak = Math.max(peak, Math.abs(data[i] ?? 0))
        const size = Math.max(2, (peak / top) * (h - 14))
        ctx.fillRect(b * 4 + 0.5, (h - size) / 2, 2.5, size)
      }
    }
    draw()
    const watch = new ResizeObserver(draw)
    watch.observe(canvas)
    return () => watch.disconnect()
  }, [data, look])
  return <canvas ref={ref} className="kit-wave" role="img" aria-label={label} />
}
