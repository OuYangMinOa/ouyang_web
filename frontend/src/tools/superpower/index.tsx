import { useMemo, useState } from 'react'
import { newCanvas } from '../kit/canvas'
import { fitText, roundRect } from '../kit/draw'
import { createRng, freshSeed, hashText } from '../kit/random'
import { isText, useStored } from '../kit/store'
import { CopyButton, ImageButtons } from '../kit/ui'
import { COSTS, HEAD, NAMES, POWERS, RATES } from './powers'
import './superpower.css'

const STATS = ['帥氣', '實用', '丟臉', '省電'] as const

function roll(seed: number) {
  const rng = createRng(seed)
  const [icon, power] = rng.pick(POWERS)
  const stats = STATS.map((name) => ({ name, value: 3 + rng.int(98) }))
  const use = stats[1].value
  return {
    icon,
    power,
    cost: rng.pick(COSTS),
    title: rng.pick(HEAD) + rng.pick(NAMES),
    stats,
    no: String(seed % 1_000_000).padStart(6, '0'),
    rate: RATES.find(([min]) => use >= min)![1],
  }
}
type Card = ReturnType<typeof roll>

export default function Superpower() {
  const [name, setName] = useStored('tools:superpower:name', '', isText)
  const [extra, setExtra] = useState(0)
  /** 沒有名字就隨機一組；有名字，同一個人每次都是同一個能力 */
  const [random, setRandom] = useState(freshSeed)
  const who = name.trim()
  const card = useMemo(() => roll(who ? (hashText(who) + extra * 7919) >>> 0 : random), [who, extra, random])

  return (
    <div className="kit">
      <label>
        你的名字
        <input
          value={name}
          maxLength={12}
          placeholder="不填就是路過的陌生人"
          onChange={(e) => {
            setName(e.target.value)
            setExtra(0)
          }}
        />
      </label>
      <article className="card sp-card" key={card.no}>
        <span className="sp-icon" aria-hidden="true">
          {card.icon}
        </span>
        <span className="muted">
          {who || '路人'}，代號「{card.title}」
        </span>
        <h2>{card.power}</h2>
        <p>
          <strong>代價</strong> {card.cost}
        </p>
        <dl>
          {card.stats.map((s) => (
            <div key={s.name}>
              <dt>{s.name}</dt>
              <dd>
                <i style={{ width: `${s.value}%` }} />
              </dd>
              <span>{s.value}</span>
            </div>
          ))}
        </dl>
        <p className="muted">專家評語：{card.rate}。</p>
      </article>
      <div className="kit-actions">
        <button type="button" onClick={() => (who ? setExtra(extra + 1) : setRandom(freshSeed()))}>
          {who ? '我不要這個，換一個' : '覺醒'}
        </button>
        <CopyButton label="複製文字" text={`${card.icon} ${who || '路人'}的超能力：${card.power}。\n代價：${card.cost}。`} />
      </div>
      <ImageButtons render={() => paint(card, who || '路人')} name={`${who || '路人'}的超能力`} />
      <p className="muted kit-notes">同一個名字第一次覺醒的能力永遠一樣，這叫命運。後面換到的叫不認命。</p>
    </div>
  )
}

/** 成品圖的顏色是卡片設計的一部分，跟網站主題無關 */
function paint(card: Card, who: string): HTMLCanvasElement {
  const [w, h] = [900, 1200]
  const { canvas, ctx } = newCanvas(w, h)
  const hue = Number(card.no) % 360
  const bg = ctx.createLinearGradient(0, 0, w, h)
  bg.addColorStop(0, `hsl(${hue} 62% 30%)`)
  bg.addColorStop(1, `hsl(${(hue + 50) % 360} 66% 14%)`)
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, w, h)
  // 漫畫的放射線
  ctx.save()
  ctx.translate(w / 2, 330)
  ctx.fillStyle = 'rgba(255,255,255,0.06)'
  for (let i = 0; i < 18; i++) {
    ctx.rotate((Math.PI * 2) / 18)
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(-90, -1300)
    ctx.lineTo(90, -1300)
    ctx.fill()
  }
  ctx.restore()
  ctx.fillStyle = 'rgba(255,255,255,0.94)'
  roundRect(ctx, 50, 560, w - 100, h - 610, 34)
  ctx.fill()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = '260px sans-serif'
  ctx.fillText(card.icon, w / 2, 330)
  ctx.fillStyle = '#ffffff'
  ctx.font = "700 40px 'Noto Sans TC', sans-serif"
  ctx.fillText(`${who}・${card.title}`, w / 2, 92)
  ctx.font = '26px monospace'
  ctx.globalAlpha = 0.75
  ctx.fillText(`No. ${card.no}`, w / 2, 142)
  ctx.globalAlpha = 1
  ctx.fillStyle = '#17181c'
  const main = fitText(ctx, card.power, { maxWidth: w - 190, maxHeight: 190, max: 62, lineHeight: 1.35, font: (s) => `900 ${s}px 'Noto Sans TC', sans-serif` })
  main.lines.forEach((l, i) => ctx.fillText(l, w / 2, 690 + (i - (main.lines.length - 1) / 2) * main.size * 1.35))
  const cost = fitText(ctx, `代價：${card.cost}`, { maxWidth: w - 190, maxHeight: 90, max: 34, lineHeight: 1.4, font: (s) => `500 ${s}px 'Noto Sans TC', sans-serif` })
  ctx.fillStyle = '#6a3030'
  cost.lines.forEach((l, i) => ctx.fillText(l, w / 2, 836 + (i - (cost.lines.length - 1) / 2) * cost.size * 1.4))
  card.stats.forEach((s, i) => {
    const y = 926 + i * 48
    ctx.textAlign = 'left'
    ctx.fillStyle = '#17181c'
    ctx.font = "600 28px 'Noto Sans TC', sans-serif"
    ctx.fillText(s.name, 110, y)
    ctx.fillStyle = '#dfe2e8'
    roundRect(ctx, 200, y - 11, 510, 22, 11)
    ctx.fill()
    ctx.fillStyle = `hsl(${hue} 60% 42%)`
    roundRect(ctx, 200, y - 11, Math.max(22, 5.1 * s.value), 22, 11)
    ctx.fill()
    ctx.textAlign = 'right'
    ctx.fillStyle = '#17181c'
    ctx.fillText(String(s.value), w - 110, y)
  })
  return canvas
}
