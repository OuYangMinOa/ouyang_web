import { useState } from 'react'
import { cssColor, newCanvas } from '../kit/canvas'
import { useStored } from '../kit/store'
import { ImageButtons } from '../kit/ui'
import { Aim, Digits, Grid, Reaction, Stroop, Taps, TimeSense, type GameProps } from './games'
import { better, isScores, overall, points, remark, show, TESTS, type Scores, type Test, type TestId } from './tests'
import './human-bench.css'

const GAMES: Record<TestId, (p: GameProps) => React.ReactNode> = { reaction: Reaction, digits: Digits, grid: Grid, aim: Aim, taps: Taps, time: TimeSense, stroop: Stroop }

/** 七邊形的雷達圖：第 i 個頂點，r 是 0～1 */
const corner = (i: number, r: number, c = 100, size = 78) => {
  const a = (i / TESTS.length) * 2 * Math.PI - Math.PI / 2
  return [c + Math.cos(a) * r * size, c + Math.sin(a) * r * size]
}
const shape = (scores: Scores) => TESTS.map((t, i) => corner(i, Math.max(0.03, scores[t.id] === undefined ? 0 : points(t, scores[t.id]!) / 100)).join(',')).join(' ')

export default function HumanBench() {
  const [best, setBest] = useStored<Scores>('tools:human-bench:best', {}, isScores)
  const [open, setOpen] = useState<TestId | null>(null)
  const [round, setRound] = useState(0)
  const [result, setResult] = useState<{ value: number; record: boolean } | null>(null)
  const test = TESTS.find((t) => t.id === open)
  const total = overall(best)
  const done = TESTS.filter((t) => best[t.id] !== undefined).length

  const start = (id: TestId | null) => {
    setOpen(id)
    setResult(null)
    setRound((n) => n + 1)
  }
  const finish = (t: Test) => (value: number) => {
    const record = better(t, value, best[t.id])
    setResult({ value, record })
    if (record) setBest({ ...best, [t.id]: value })
  }

  if (test) {
    const Game = GAMES[test.id]
    const next = TESTS.find((t) => t.id !== test.id && best[t.id] === undefined)
    return (
      <div className="kit">
        <div className="hb-head">
          <button type="button" className="secondary" onClick={() => start(null)}>
            ← 全部項目
          </button>
          <h2>
            {test.icon} {test.name}
          </h2>
        </div>
        <p>{test.how}</p>
        {result ? (
          <div className="hb-pad result">
            <span>{result.record ? '🎉 個人最佳' : `最佳是 ${show(test, best[test.id]!)} ${test.unit}`}</span>
            <strong>
              {show(test, result.value)} <small>{test.unit}</small>
            </strong>
            <span>
              {points(test, result.value)} 分：{remark(test, points(test, result.value))}
            </span>
            <div className="kit-actions">
              <button type="button" onClick={() => start(test.id)}>
                再測一次
              </button>
              <button type="button" className="secondary" onClick={() => start(next?.id ?? null)}>
                {next ? `下一項：${next.name}` : '看我的規格表'}
              </button>
            </div>
          </div>
        ) : (
          <Game key={round} onDone={finish(test)} />
        )}
      </div>
    )
  }

  return (
    <div className="kit">
      <ul className="hb-list">
        {TESTS.map((t) => {
          const value = best[t.id]
          return (
            <li key={t.id}>
              <button type="button" className="hb-item" onClick={() => start(t.id)}>
                <span className="hb-icon" aria-hidden="true">
                  {t.icon}
                </span>
                <span>
                  <strong>{t.name}</strong>
                  <small>{value === undefined ? t.how : `${show(t, value)} ${t.unit}，${points(t, value)} 分`}</small>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      <section className="card hb-report">
        <svg viewBox="-34 -8 268 216" role="img" aria-label="七項能力的雷達圖">
          {[0.25, 0.5, 0.75, 1].map((r) => (
            <polygon key={r} className="hb-web" points={TESTS.map((_, i) => corner(i, r).join(',')).join(' ')} />
          ))}
          <polygon className="hb-shape" points={shape(best)} />
          {TESTS.map((t, i) => {
            const [x, y] = corner(i, 1.2)
            return (
              <text key={t.id} x={x} y={y} textAnchor="middle" dominantBaseline="middle">
                {t.name}
              </text>
            )
          })}
        </svg>
        <div className="kit-col">
          <h2>人體規格表</h2>
          {total ? (
            <>
              <p className="kit-hero">
                {total.score} 分 <small>{total.name}</small>
              </p>
              <p>{total.note}</p>
            </>
          ) : (
            <p>
              七項都做完就會算出總分和等級，現在做了 {done} 項。全部大約 5 分鐘。
            </p>
          )}
          <dl className="hb-specs">
            {TESTS.map((t) => (
              <div key={t.id}>
                <dt>{t.spec}</dt>
                <dd>{best[t.id] === undefined ? '未測' : `${show(t, best[t.id]!)} ${t.unit}`}</dd>
              </div>
            ))}
          </dl>
          <ImageButtons render={() => drawReport(best)} name="我的人體規格表" disabled={!done}>
            {done > 0 && (
              <button type="button" className="secondary" onClick={() => setBest({})}>
                清除成績
              </button>
            )}
          </ImageButtons>
        </div>
      </section>
      <p className="muted kit-notes">分數是拿一般成年人的大概範圍來換算，不是正式的檢查。螢幕、滑鼠、藍牙延遲都會讓反應速度慢個幾十毫秒，輸給朋友可以怪設備。</p>
    </div>
  )
}

function drawReport(scores: Scores): HTMLCanvasElement {
  const { canvas, ctx } = newCanvas(1080, 1350)
  const sans = cssColor('--sans')
  const color = { back: cssColor('--bg'), card: cssColor('--surface'), text: cssColor('--text-h'), soft: cssColor('--text'), line: cssColor('--border'), main: cssColor('--accent') }
  ctx.fillStyle = color.back
  ctx.fillRect(0, 0, 1080, 1350)
  ctx.fillStyle = color.text
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `700 60px ${sans}`
  ctx.fillText('人體規格表', 540, 90)
  const total = overall(scores)
  ctx.font = `500 34px ${sans}`
  ctx.fillStyle = color.main
  ctx.fillText(total ? `總分 ${total.score}・${total.name}` : '測試進行中', 540, 158)
  const at = (i: number, r: number) => corner(i, r, 0, 235).map((v, k) => v + (k ? 465 : 540))
  const path = (r: (i: number) => number) => {
    ctx.beginPath()
    TESTS.forEach((_, i) => ctx.lineTo(...(at(i, r(i)) as [number, number])))
    ctx.closePath()
  }
  ctx.strokeStyle = color.line
  ctx.lineWidth = 2
  for (const r of [0.25, 0.5, 0.75, 1]) {
    path(() => r)
    ctx.stroke()
  }
  path((i) => {
    const t = TESTS[i]
    return Math.max(0.03, scores[t.id] === undefined ? 0 : points(t, scores[t.id]!) / 100)
  })
  ctx.fillStyle = color.main
  ctx.globalAlpha = 0.3
  ctx.fill()
  ctx.globalAlpha = 1
  ctx.strokeStyle = color.main
  ctx.lineWidth = 6
  ctx.stroke()
  ctx.fillStyle = color.text
  ctx.font = `500 30px ${sans}`
  TESTS.forEach((t, i) => ctx.fillText(`${t.icon} ${t.name}`, ...(at(i, 1.2) as [number, number])))
  TESTS.forEach((t, i) => {
    const y = 800 + i * 68
    ctx.textAlign = 'left'
    ctx.fillStyle = color.soft
    ctx.font = `400 32px ${sans}`
    ctx.fillText(t.spec, 110, y)
    ctx.textAlign = 'right'
    ctx.fillStyle = color.text
    ctx.font = `700 34px ${sans}`
    const value = scores[t.id]
    ctx.fillText(value === undefined ? '未測' : `${show(t, value)} ${t.unit}`, 970, y)
    ctx.strokeStyle = color.line
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(110, y + 34)
    ctx.lineTo(970, y + 34)
    ctx.stroke()
  })
  ctx.textAlign = 'center'
  ctx.fillStyle = color.soft
  ctx.font = `400 26px ${sans}`
  ctx.fillText('ouyang.app/tools/human-bench', 540, 1305)
  return canvas
}
