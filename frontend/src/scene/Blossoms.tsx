import { useMemo, type CSSProperties } from 'react'

// 花季：從畫面上緣兩邊伸進來的櫻花枝，和飄下來的花瓣。枝條照固定的亂數長，每次都一樣

type Point = { x: number; y: number }
type Flower = Point & { r: number; turn: number; tone: number }

function random(seed: number) {
  let s = seed
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

/** 頁首有多高：花開在它下面，不要跟站名和按鈕疊在一起 */
const HEADER = 72

/** 一根枝條：一節一節往前長，越來越細，沿路分岔、開花 */
function grow(from: Point, heading: number, length: number, seed: number) {
  const next = random(seed)
  const twigs: { d: string; w: number }[] = []
  const flowers: Flower[] = []
  const bloom = (at: Point, spread: number, count: number) => {
    for (let i = 0; i < count; i++) {
      const r = 7 + next() * 7
      flowers.push({
        x: at.x + (next() - 0.5) * spread,
        y: Math.max(HEADER + r, at.y + (next() - 0.35) * spread),
        r,
        turn: next() * 72,
        tone: next(),
      })
    }
  }
  const branch = (start: Point, angle: number, left: number, width: number, depth: number) => {
    let at = start
    let direction = angle
    const steps = Math.max(2, Math.round(left / 34))
    for (let i = 0; i < steps; i++) {
      direction += (next() - 0.47) * 0.5
      // 快碰到頁首就往下彎
      if (at.y < HEADER + 26 && Math.sin(direction) < 0) direction = -direction
      const step = (left / steps) * (0.8 + next() * 0.4)
      const to = { x: at.x + Math.cos(direction) * step, y: at.y + Math.sin(direction) * step }
      const bend = { x: (at.x + to.x) / 2 + (next() - 0.5) * 9, y: (at.y + to.y) / 2 + (next() - 0.5) * 9 }
      twigs.push({
        d: `M${at.x.toFixed(1)} ${at.y.toFixed(1)}Q${bend.x.toFixed(1)} ${bend.y.toFixed(1)} ${to.x.toFixed(1)} ${to.y.toFixed(1)}`,
        w: width * (1 - (i / steps) * 0.55),
      })
      at = to
      if (depth < 2 && i > 0 && next() < 0.72)
        branch(at, direction + (next() < 0.5 ? -1 : 1) * (0.5 + next() * 0.5), left * (0.3 + next() * 0.22), width * 0.5, depth + 1)
      if (depth > 0 || i > steps * 0.35) bloom(at, 26, 1 + Math.floor(next() * 2.6))
    }
    bloom(at, 34, 4)
  }
  branch(from, heading, length, 6.5, 0)
  return { twigs, flowers }
}

/** 五瓣，每一瓣的尖端有個小缺口 */
const PETAL = 'M0 0C-.52-.3-.58-.82-.2-1L0-.86L.2-1C.58-.82.52-.3 0 0Z'
const PETALS = 16

export default function Blossoms({ width, height }: { width: number; height: number }) {
  const branches = useMemo(() => {
    const reach = Math.min(width * 0.36, 430)
    return [
      grow({ x: width + 12, y: HEADER + 22 }, Math.PI * 0.96, reach, 11),
      grow({ x: -12, y: HEADER + 14 }, Math.PI * 0.09, reach * 0.72, 29),
    ]
  }, [width])

  return (
    <>
      <svg className="blossoms" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        <defs>
          <g id="vista-blossom">
            {[0, 72, 144, 216, 288].map((turn) => (
              <path key={turn} d={PETAL} transform={`rotate(${turn})`} />
            ))}
          </g>
        </defs>
        {branches.map(({ twigs, flowers }, i) => (
          <g key={i}>
            <g className="blossom-twigs">
              {twigs.map((twig) => (
                <path key={twig.d} d={twig.d} strokeWidth={twig.w} />
              ))}
            </g>
            {flowers.map((f, k) => (
              <g key={k} transform={`translate(${f.x.toFixed(1)} ${f.y.toFixed(1)}) rotate(${f.turn.toFixed(0)})`}>
                <use href="#vista-blossom" transform={`scale(${f.r.toFixed(1)})`} className={`blossom-tone-${Math.floor(f.tone * 3)}`} />
                <circle r={f.r * 0.17} className="blossom-heart" />
              </g>
            ))}
          </g>
        ))}
      </svg>
      <div className="petals" aria-hidden="true">
        {Array.from({ length: PETALS }, (_, i) => (
          // 每一片的起點、快慢、大小都錯開
          <i key={i} style={{ '--i': i, '--x': `${(i * 37) % 100}%`, '--wait': `${-((i * 53) % 19)}s` } as CSSProperties} />
        ))}
      </div>
    </>
  )
}
