import { useEffect, useRef, useState } from 'react'
import { pullsFor } from './odds'

const HEIGHT = 230
const PAD = { left: 44, right: 14, top: 40, bottom: 34 }

const niceStep = (span: number, count: number) => {
  const raw = span / count
  const base = 10 ** Math.floor(Math.log10(raw))
  return [1, 2, 5, 10].map((k) => k * base).find((s) => s >= raw)!
}
const percent = (v: number) => (v >= 0.1 ? `${Math.round(v * 100)}%` : v >= 0.001 ? `${(v * 100).toFixed(1)}%` : '不到 0.1%')

/** 大家分別在第幾抽達成；比你晚的人用強調色 */
export function SpreadChart({ pdf, used }: { pdf: number[]; used: number }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState<number | null>(null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const watch = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  const inner = Math.max(0, width - PAD.left - PAD.right)
  const last = Math.max(pullsFor(pdf, 0.995), Math.min(used, pdf.length - 1), 6)
  // 每條至少 6px 寬，太多抽就好幾抽併成一條
  const size = Math.max(1, Math.ceil(last / Math.max(8, Math.floor(inner / 9))))
  const count = Math.ceil(last / size)
  const bars = Array.from({ length: count }, (_, i) => {
    const from = i * size + 1
    return { from, to: from + size - 1, share: pdf.slice(from, from + size).reduce((a, b) => a + b, 0) }
  })
  const top = Math.max(...bars.map((b) => b.share), 0.001)
  const band = inner / count
  const thick = Math.min(24, Math.max(1, band - 2))
  const plot = HEIGHT - PAD.top - PAD.bottom
  const x = (n: number) => PAD.left + ((n - 0.5) / (count * size)) * inner
  const y = (v: number) => PAD.top + plot * (1 - v / top)
  const step = niceStep(count * size, Math.max(3, Math.floor(inner / 90)))
  const ticks = Array.from({ length: Math.floor((count * size) / step) + 1 }, (_, i) => i * step).filter((n) => n > 0)
  const yStep = niceStep(top, 3)
  const yTicks = Array.from({ length: Math.floor(top / yStep) + 1 }, (_, i) => i * yStep)
  const middle = pullsFor(pdf, 0.5)
  const me = Math.min(used, count * size)
  const near = Math.abs(x(me) - x(middle)) < 120
  const shown = hover === null ? null : bars[hover]
  const side = (px: number) => (px > width - 90 ? 'end' : px < 90 ? 'start' : 'middle')
  /** 兩條線靠太近時，標籤一個往左、一個往右長，才不會被另一條線穿過去 */
  const tag = (px: number, other: number) => {
    const anchor = !near ? side(px) : px <= other ? (px > 104 ? 'end' : 'start') : px < width - 104 ? 'start' : 'end'
    return { x: px + (near ? (anchor === 'end' ? 5 : -5) : 0), textAnchor: anchor } as const
  }
  let sum = 0
  const total = bars.map((b) => (sum += b.share))

  return (
    <div className="gacha-chart" ref={box}>
      {width > 0 && (
        <svg width={width} height={HEIGHT} role="img" aria-label={`一半的人在 ${middle} 抽以內達成，你用了 ${used} 抽`} onPointerLeave={() => setHover(null)}>
          {yTicks.map((v) => (
            <g key={v}>
              <line className="gacha-line" x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} />
              <text x={PAD.left - 8} y={y(v)} textAnchor="end" dominantBaseline="middle">
                {Number((v * 100).toPrecision(2))}%
              </text>
            </g>
          ))}
          {bars.map((b, i) => {
            const h = Math.max(b.share > 0 ? 1 : 0, plot * (b.share / top))
            const r = Math.min(4, thick / 2, h)
            const left = PAD.left + i * band + (band - thick) / 2
            const base = PAD.top + plot
            return <path key={b.from} className={`gacha-bar${b.to > used ? ' later' : ''}${hover === i ? ' hover' : ''}`} d={`M${left} ${base} V${base - h + r} q0 ${-r} ${r} ${-r} H${left + thick - r} q${r} 0 ${r} ${r} V${base} Z`} />
          })}
          <line className="gacha-axis" x1={PAD.left} x2={width - PAD.right} y1={PAD.top + plot} y2={PAD.top + plot} />
          {ticks.map((n) => (
            <text key={n} x={x(n)} y={HEIGHT - 12} textAnchor={side(x(n)) === 'end' ? 'end' : 'middle'}>
              {n.toLocaleString()} 抽
            </text>
          ))}
          <line className="gacha-ref" x1={x(middle)} x2={x(middle)} y1={PAD.top - (near ? 18 : 2)} y2={PAD.top + plot} />
          <text className="strong" {...tag(x(middle), x(me))} y={near ? 14 : 28}>
            一半的人 {middle.toLocaleString()} 抽
          </text>
          <line className="gacha-me" x1={x(me)} x2={x(me)} y1={PAD.top - 2} y2={PAD.top + plot} />
          <circle className="gacha-dot" cx={x(me)} cy={PAD.top + plot} r="5" />
          <text className="strong" {...tag(x(me), x(middle))} y={31}>
            你 {used.toLocaleString()} 抽
          </text>
          {bars.map((b, i) => (
            <rect
              key={b.from}
              className="gacha-hit"
              x={PAD.left + i * band}
              y={PAD.top}
              width={band}
              height={plot + 6}
              onPointerEnter={() => setHover(i)}
              onPointerDown={() => setHover(i)}
            />
          ))}
        </svg>
      )}
      {shown && hover !== null && (
        <p className="gacha-tip" style={{ left: Math.max(4, Math.min(width - 212, PAD.left + (hover + 0.5) * band - 104)) }}>
          <strong>{percent(shown.share)}</strong> 的人在第 {shown.from === shown.to ? shown.from.toLocaleString() : `${shown.from.toLocaleString()}～${shown.to.toLocaleString()}`} 抽達成
          <br />
          到這裡累計 <strong>{percent(total[hover])}</strong>
        </p>
      )}
    </div>
  )
}
