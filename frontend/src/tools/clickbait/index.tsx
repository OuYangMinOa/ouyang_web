import { useEffect, useRef, useState } from 'react'
import { cssColor, newCanvas, paintWithFonts } from '../kit/canvas'
import { fitText } from '../kit/draw'
import { createRng, freshSeed, pickOther } from '../kit/random'
import { CopyButton, ImageButtons } from '../kit/ui'
import { IDEAS, STYLES } from './templates'
import './clickbait.css'

type Picks = Record<string, { template: string; n: number; k: number }>

const draw = (list: readonly string[], last?: string) => ({ template: pickOther(list, last), n: [3, 5, 7, 9, 12, 87, 300, 999][Math.floor(Math.random() * 8)], k: 2 + Math.floor(Math.random() * 7) })
const drawAll = (old?: Picks): Picks => Object.fromEntries(STYLES.map((s) => [s.id, draw(s.list, old?.[s.id].template)]))

export default function Clickbait() {
  const [who, setWho] = useState(IDEAS[0][0])
  const [what, setWhat] = useState(IDEAS[0][1])
  const [picks, setPicks] = useState(drawAll)
  const [chosen, setChosen] = useState('farm')
  const [seed, setSeed] = useState(5)
  const viewRef = useRef<HTMLCanvasElement>(null)

  const titleOf = (id: string) => {
    const p = picks[id]
    return p.template
      .replaceAll('{A}', who.trim() || '某人')
      .replaceAll('{B}', what.trim() || '發呆')
      .replaceAll('{n}', String(p.n))
      .replaceAll('{k}', String(p.k))
  }
  const title = titleOf(chosen)

  useEffect(
    () =>
      paintWithFonts([["900 100px 'Noto Sans TC'", title]], () => {
        viewRef.current?.getContext('2d')?.drawImage(thumbnail(title, seed), 0, 0)
      }),
    [title, seed],
  )

  return (
    <div className="kit">
      <div className="bait-inputs">
        <label>
          主角
          <input value={who} maxLength={14} placeholder="我家的貓" onChange={(e) => setWho(e.target.value)} />
        </label>
        <label>
          做了什麼
          <input value={what} maxLength={14} placeholder="打翻水杯" onChange={(e) => setWhat(e.target.value)} />
        </label>
      </div>
      <div className="kit-actions">
        <button type="button" onClick={() => setPicks(drawAll(picks))}>
          全部換一批
        </button>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            const next = pickOther(IDEAS, IDEAS.find(([a]) => a === who))
            setWho(next[0])
            setWhat(next[1])
          }}
        >
          🎲 換個題材
        </button>
      </div>

      <ul className="bait-list">
        {STYLES.map((s) => (
          <li key={s.id} className="card">
            <span className="bait-style">
              {s.icon} {s.name}
            </span>
            <strong>{titleOf(s.id)}</strong>
            <div className="kit-actions">
              <button type="button" className="secondary" onClick={() => setPicks({ ...picks, [s.id]: draw(s.list, picks[s.id].template) })}>
                換一個
              </button>
              <CopyButton text={titleOf(s.id)} />
              <button type="button" className="secondary" aria-pressed={chosen === s.id} onClick={() => (setChosen(s.id), setSeed(freshSeed()))}>
                做成縮圖
              </button>
            </div>
          </li>
        ))}
      </ul>

      <section>
        <h2>縮圖</h2>
        <canvas ref={viewRef} width={1280} height={720} className="bait-thumb" role="img" aria-label={`縮圖：${title}`} />
        <ImageButtons render={() => thumbnail(title, seed)} name="縮圖">
          <button type="button" className="secondary" onClick={() => setSeed(freshSeed())}>
            換個浮誇的方式
          </button>
        </ImageButtons>
      </section>
      <p className="muted kit-notes">笑笑就好。看到真的長這樣的標題，建議先深呼吸，不要點。</p>
    </div>
  )
}

/** 影片縮圖三要素：放射線、誇張的臉、紅色圈圈和箭頭。顏色是成品的一部分，跟網站主題無關 */
function thumbnail(title: string, seed: number): HTMLCanvasElement {
  const W = 1280
  const H = 720
  const { canvas, ctx } = newCanvas(W, H)
  const rng = createRng(seed)
  const [a, b] = rng.pick([['#ffd400', '#ff9500'], ['#ff5470', '#c9184a'], ['#38b6ff', '#1d4ed8'], ['#7c3aed', '#db2777'], ['#3ddc84', '#047857']] as const)
  const right = rng.chance(0.5)
  const fx = right ? W - 250 : 250
  ctx.fillStyle = a
  ctx.fillRect(0, 0, W, H)
  ctx.save()
  ctx.translate(fx, 330)
  ctx.fillStyle = b
  for (let i = 0; i < 16; i++) {
    ctx.rotate(Math.PI / 8)
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(1600, -150)
    ctx.lineTo(1600, 150)
    ctx.fill()
  }
  ctx.restore()

  const sans = cssColor('--sans')
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const tx = right ? 40 : 480
  const tw = 760
  const { size, lines } = fitText(ctx, title, { maxWidth: tw - 30, maxHeight: 600, max: 150, lineHeight: 1.18, font: (s) => `900 ${s}px ${sans}` })
  const inks = rng.sample(['#ffffff', '#fff35c', '#ffffff', '#b8f7ff'], 2)

  // 臉、圈圈和箭頭
  ctx.font = `390px ${sans}`
  ctx.fillText(rng.pick(['😱', '🤯', '😭', '🫢', '😳', '🫨', '🤡', '😲']), fx, 400)
  const cx = fx + rng.range(-70, 70)
  const cy = rng.range(150, 210)
  ctx.strokeStyle = '#e60000'
  ctx.lineWidth = 16
  ctx.beginPath()
  ctx.ellipse(cx, cy, 96, 72, rng.range(-0.3, 0.3), 0.2, 6.2)
  ctx.stroke()
  ctx.font = `90px ${sans}`
  ctx.fillText(rng.pick(['❓', '👀', '🐈', '💸', '🍮', '👣']), cx, cy + 6)
  ctx.save()
  ctx.translate(cx + (right ? -165 : 165), cy + 120)
  ctx.rotate(Math.atan2(-90, right ? 130 : -130))
  ctx.fillStyle = '#e60000'
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = 8
  ctx.beginPath()
  for (const [x, y] of [[-110, -20], [10, -20], [10, -54], [82, 0], [10, 54], [10, 20], [-110, 20]]) ctx.lineTo(x, y)
  ctx.closePath()
  ctx.stroke()
  ctx.fill()
  ctx.restore()

  ctx.save()
  ctx.translate(tx + tw / 2, H / 2)
  ctx.rotate(rng.range(-0.035, 0.035))
  ctx.lineJoin = 'round'
  ctx.font = `900 ${size}px ${sans}`
  lines.forEach((l, i) => {
    const y = (i - (lines.length - 1) / 2) * size * 1.18
    ctx.strokeStyle = '#111111'
    ctx.lineWidth = size * 0.24
    ctx.strokeText(l, 0, y)
    ctx.fillStyle = inks[i % 2]
    ctx.fillText(l, 0, y)
  })
  ctx.restore()
  return canvas
}
