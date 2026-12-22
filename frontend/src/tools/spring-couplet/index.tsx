import { useEffect, useRef, useState } from 'react'
import { canvasToBlob, downloadBlob } from '../image-kit/files'
import { makeZip } from '../image-convert/zip'
import { cssColor, newCanvas, paintWithFonts } from '../kit/canvas'
import { createRng, pickOther } from '../kit/random'
import { Check, Chips, CopyButton, ImageButtons } from '../kit/ui'
import { THEMES, type Couplet } from './couplets'
import './spring-couplet.css'

// 春聯紙的顏色是成品的一部分，跟網站主題無關
const PAPER = ['#d3151b', '#b30d13'] as const
const INKS = [
  { value: '#1a0f0a', label: '墨色' },
  { value: '#f3c64a', label: '金色' },
]
const FONT = "700 100px 'LXGW WenKai TC'"
const STRIP = { w: 250, h: 1500 }
const TOP = { w: 900, h: 230 }
const HEART = 420

export default function SpringCouplet() {
  const [theme, setTheme] = useState(THEMES[0].value)
  const [index, setIndex] = useState(0)
  const [text, setText] = useState<Couplet>(THEMES[0].list[0])
  const [heart, setHeart] = useState('福')
  const [upside, setUpside] = useState(true)
  const [ink, setInk] = useState(INKS[0].value)
  const [busy, setBusy] = useState(false)
  const viewRef = useRef<HTMLCanvasElement>(null)
  const list = THEMES.find((t) => t.value === theme)!

  function choose(value: string) {
    const t = THEMES.find((x) => x.value === value)!
    const next = Math.floor(Math.random() * t.list.length)
    setTheme(value)
    setIndex(next)
    setText(t.list[next])
    setHeart(t.hearts[0])
  }
  function another() {
    const next = (index + 1) % list.list.length
    setIndex(next)
    setText(list.list[next])
    setHeart((h) => pickOther(list.hearts, h))
  }
  const edit = (i: number, v: string) => setText((t) => t.map((x, k) => (k === i ? v : x)) as Couplet)

  useEffect(
    () =>
      paintWithFonts([[FONT, text.join('') + heart, 'LXGW+WenKai+TC:wght@700']], () => {
        viewRef.current?.getContext('2d')?.drawImage(door(text, heart, upside, ink), 0, 0)
      }),
    [text, heart, upside, ink],
  )

  const lengths = [[...text[0]].length, [...text[1]].length]

  return (
    <div className="kit">
      <Chips label="主題" value={theme} options={THEMES} onPick={choose} />
      <div className="kit-split even">
        <canvas ref={viewRef} width={DOOR.w} height={DOOR.h} className="couplet-view" role="img" aria-label={`上聯 ${text[0]}，下聯 ${text[1]}，橫批 ${text[2]}`} />
        <div className="kit-col">
          <button type="button" onClick={another}>
            🎲 換一副
          </button>
          <label>
            上聯（貼右邊）
            <input value={text[0]} maxLength={13} onChange={(e) => edit(0, e.target.value)} />
          </label>
          <label>
            下聯（貼左邊）
            <input value={text[1]} maxLength={13} onChange={(e) => edit(1, e.target.value)} />
          </label>
          <label>
            橫批（由右往左讀）
            <input value={text[2]} maxLength={6} onChange={(e) => edit(2, e.target.value)} />
          </label>
          {lengths[0] !== lengths[1] && (
            <p className="muted">
              上聯 {lengths[0]} 字、下聯 {lengths[1]} 字，字數一樣比較像春聯。
            </p>
          )}
          <label>
            中間的斗方
            <input value={heart} maxLength={1} onChange={(e) => setHeart(e.target.value)} />
          </label>
          <Chips label="斗方" value={heart} options={[...new Set([...list.hearts, '福', '春', '滿'])].map((h) => ({ value: h, label: h }))} onPick={setHeart} />
          <Check checked={upside} onChange={setUpside} hint="「到」了">
            斗方倒著貼
          </Check>
          <Chips label="墨色" value={ink} options={INKS} onPick={setInk} />
        </div>
      </div>
      <ImageButtons render={() => door(text, heart, upside, ink)} name="春聯">
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              const parts: [string, HTMLCanvasElement][] = [
                ['上聯', strip(text[0], ink, 1)],
                ['下聯', strip(text[1], ink, 2)],
                ['橫批', banner(text[2], ink)],
                ['斗方', diamond(heart, false, ink)],
              ]
              downloadBlob(await makeZip(await Promise.all(parts.map(async ([name, c]) => ({ name: `${name}.png`, blob: await canvasToBlob(c, 'image/png') })))), '春聯-可列印.zip')
            } finally {
              setBusy(false)
            }
          }}
        >
          {busy ? '打包中…' : '分開下載（列印用）'}
        </button>
        <CopyButton text={`上聯：${text[0]}\n下聯：${text[1]}\n橫批：${text[2]}`} label="複製文字" />
      </ImageButtons>
      <p className="muted kit-notes">2027 年的春節是 2 月 6 日，歲次丁未，肖羊。站在門外面向大門，上聯在右手邊；最後一個字是三、四聲的那一句就是上聯。</p>
    </div>
  )
}

/* ---------- 畫春聯 ---------- */

const DOOR = { w: 1300, h: 1780 }

/** 灑金的紅紙 */
function paper(w: number, h: number, seed: number) {
  const made = newCanvas(w, h)
  const { ctx } = made
  const rng = createRng(seed)
  const g = ctx.createLinearGradient(0, 0, w, h)
  g.addColorStop(0, PAPER[0])
  g.addColorStop(1, PAPER[1])
  ctx.fillStyle = g
  ctx.fillRect(0, 0, w, h)
  for (let i = 0; i < (w * h) / 900; i++) {
    ctx.fillStyle = `rgb(255 ${190 + rng.int(40)} 80 / ${rng.range(0.15, 0.75)})`
    const s = rng.range(1, 6) * rng.range(0.4, 1)
    ctx.save()
    ctx.translate(rng.range(0, w), rng.range(0, h))
    ctx.rotate(rng.range(0, 3))
    ctx.fillRect(0, 0, s, s * rng.range(0.4, 1))
    ctx.restore()
  }
  return made
}

function frame(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.strokeStyle = '#f0bd45'
  ctx.lineWidth = 5
  ctx.strokeRect(14, 14, w - 28, h - 28)
  ctx.lineWidth = 2
  ctx.strokeRect(24, 24, w - 48, h - 48)
  // 四個角的回字紋
  for (const [x, y, sx, sy] of [[24, 24, 1, 1], [w - 24, 24, -1, 1], [24, h - 24, 1, -1], [w - 24, h - 24, -1, -1]]) {
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(sx, sy)
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.moveTo(0, 40)
    ctx.lineTo(40, 40)
    ctx.lineTo(40, 0)
    ctx.moveTo(10, 28)
    ctx.lineTo(28, 28)
    ctx.lineTo(28, 10)
    ctx.stroke()
    ctx.restore()
  }
}

function write(ctx: CanvasRenderingContext2D, ch: string, x: number, y: number, size: number, ink: string) {
  ctx.font = `700 ${size}px 'LXGW WenKai TC', ${cssColor('--serif')}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = ink
  // 毛筆字比字型再粗一點
  ctx.strokeStyle = ink
  ctx.lineJoin = 'round'
  ctx.lineWidth = size * 0.045
  ctx.strokeText(ch, x, y)
  ctx.fillText(ch, x, y)
}

function strip(text: string, ink: string, seed: number) {
  const { canvas, ctx } = paper(STRIP.w, STRIP.h, seed)
  frame(ctx, STRIP.w, STRIP.h)
  const chars = [...text]
  const pitch = Math.min(214, (STRIP.h - 100) / Math.max(1, chars.length))
  const top = (STRIP.h - pitch * chars.length) / 2
  chars.forEach((ch, i) => write(ctx, ch, STRIP.w / 2, top + pitch * (i + 0.5), Math.min(182, pitch * 0.92), ink))
  return canvas
}

function banner(text: string, ink: string) {
  const { canvas, ctx } = paper(TOP.w, TOP.h, 3)
  frame(ctx, TOP.w, TOP.h)
  const chars = [...text].reverse()
  const pitch = (TOP.w - 100) / Math.max(1, chars.length)
  chars.forEach((ch, i) => write(ctx, ch, 50 + pitch * (i + 0.5), TOP.h / 2, Math.min(165, pitch * 0.9), ink))
  return canvas
}

/** 斗方是轉 45 度的正方形；turned 時整張倒過來貼 */
function diamond(ch: string, turned: boolean, ink: string) {
  const side = Math.ceil(HEART * Math.SQRT2)
  const { canvas, ctx } = newCanvas(side, side)
  ctx.translate(side / 2, side / 2)
  if (turned) ctx.rotate(Math.PI)
  ctx.save()
  ctx.rotate(Math.PI / 4)
  const sheet = paper(HEART, HEART, 4)
  frame(sheet.ctx, HEART, HEART)
  ctx.drawImage(sheet.canvas, -HEART / 2, -HEART / 2)
  ctx.restore()
  write(ctx, ch, 0, 0, 290, ink)
  return canvas
}

/** 貼好的樣子：木門、橫批、上下聯、斗方 */
function door(text: Couplet, heart: string, upside: boolean, ink: string) {
  const { canvas, ctx } = newCanvas(DOOR.w, DOOR.h)
  ctx.fillStyle = '#e9e2d4'
  ctx.fillRect(0, 0, DOOR.w, DOOR.h)
  ctx.fillStyle = '#d8cfbd'
  for (let y = 0; y < DOOR.h; y += 74) for (let x = (y / 74) % 2 ? -80 : 0; x < DOOR.w; x += 160) ctx.fillRect(x + 3, y + 3, 154, 68)
  const inner = { x: 325, y: 330, w: 650, h: DOOR.h - 330 }
  ctx.fillStyle = '#3b2415'
  ctx.fillRect(inner.x - 24, inner.y - 24, inner.w + 48, inner.h + 24)
  for (const side of [0, 1]) {
    const x = inner.x + side * (inner.w / 2 + 3)
    const w = inner.w / 2 - 3
    const g = ctx.createLinearGradient(x, 0, x + w, 0)
    g.addColorStop(0, '#7d4a26')
    g.addColorStop(0.5, '#93592f')
    g.addColorStop(1, '#74431f')
    ctx.fillStyle = g
    ctx.fillRect(x, inner.y, w, inner.h)
    ctx.strokeStyle = 'rgb(40 20 8 / .45)'
    ctx.lineWidth = 6
    ctx.strokeRect(x + 34, inner.y + 40, w - 68, 420)
    ctx.strokeRect(x + 34, inner.y + 940, w - 68, 420)
    ctx.fillStyle = '#d9a63f'
    ctx.beginPath()
    ctx.arc(inner.x + inner.w / 2 + (side ? 46 : -46), inner.y + 720, 17, 0, 7)
    ctx.fill()
  }
  const stick = (image: HTMLCanvasElement, x: number, y: number, w: number, h: number) => {
    ctx.save()
    ctx.shadowColor = 'rgb(0 0 0 / .35)'
    ctx.shadowBlur = 16
    ctx.shadowOffsetY = 5
    ctx.drawImage(image, x, y, w, h)
    ctx.restore()
  }
  stick(strip(text[0], ink, 1), DOOR.w - 262, 250, 226, 1356)
  stick(strip(text[1], ink, 2), 36, 250, 226, 1356)
  stick(banner(text[2], ink), (DOOR.w - 820) / 2, 60, 820, 210)
  if (heart) stick(diamond(heart, upside, ink), (DOOR.w - 460) / 2, 520, 460, 460)
  return canvas
}
