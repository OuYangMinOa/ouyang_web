import { useEffect, useState } from 'react'
import { cssColor, loadFont, newCanvas } from '../kit/canvas'
import { drawColumn } from '../kit/draw'
import { createRng, freshSeed } from '../kit/random'
import { Chips, CopyButton, ImageButtons, Tabs } from '../kit/ui'
import { candidates, compose, type Line } from './lines'
import './acrostic.css'

const IDEAS = ['生日快樂', '我喜歡你', '老闆加薪', '想吃火鍋', '新年大吉', '天天開心', '下班萬歲', '不要遲到']
const LENGTHS = [
  { value: '5', label: '五言（一句五個字）' },
  { value: '7', label: '七言（一句七個字）' },
] as const

export default function Acrostic() {
  const [text, setText] = useState(IDEAS[0])
  const [length, setLength] = useState<'5' | '7'>('7')
  const [seed, setSeed] = useState(1)
  const [poem, setPoem] = useState<{ key: string; lines: Line[]; options: Line[][] } | null>(null)
  const [error, setError] = useState('')
  const chars = [...text.replace(/[^\u4e00-\u9fff]/g, '')].slice(0, 12)
  const key = chars.join('')

  useEffect(() => {
    if (!key) return
    let gone = false
    candidates([...key], length === '5' ? 5 : 7)
      .then(async (options) => ({ options, lines: await compose(options, createRng(seed), []) }))
      .then(
        ({ options, lines }) => !gone && (setPoem({ key, options, lines }), setError('')),
        (e: Error) => !gone && setError(e.message),
      )
    return () => {
      gone = true
    }
  }, [key, length, seed])

  const lines = key && poem ? poem.lines : []
  /** 只換其中一句 */
  const change = (i: number) => {
    if (!poem) return
    const list = poem.options[i]
    const next = list[(list.indexOf(poem.lines[i]) + 1) % list.length]
    setPoem({ ...poem, lines: poem.lines.map((l, k) => (k === i ? next : l)) })
  }

  return (
    <div className="kit">
      <label>
        藏什麼字（最多 12 個字）
        <input value={text} maxLength={14} onChange={(e) => setText(e.target.value)} />
      </label>
      <Chips label="例子" value={text} options={IDEAS.map((v) => ({ value: v, label: v }))} onPick={setText} />
      <Tabs label="一句幾個字" value={length} options={LENGTHS} onChange={setLength} />
      {error && <p className="error">{error}</p>}
      {lines.length > 0 && (
        <>
          <div className="acro-paper">
            <div className="acro-poem">
              {lines.map((l, i) => (
                <p key={i}>
                  <b>{l.text[0]}</b>
                  {l.text.slice(1)}
                </p>
              ))}
              <p className="acro-sign">集唐詩句</p>
            </div>
          </div>
          <div className="kit-actions">
            <button type="button" onClick={() => setSeed(freshSeed())}>
              再寫一首
            </button>
            <CopyButton text={lines.map((l, i) => l.text + (i % 2 ? '。' : '，')).join('\n')} label="複製詩" />
          </div>
          <ImageButtons render={() => paint(lines)} name={`藏頭詩-${poem!.key}`} />
          <section>
            <h2>每一句的出處</h2>
            <ol className="acro-sources">
              {lines.map((l, i) => (
                <li key={i}>
                  <span>
                    <strong>
                      <b>{l.text[0]}</b>
                      {l.text.slice(1)}
                    </strong>
                    <small className="muted">{l.made ? `本站補的：${l.title}` : `${l.author}〈${l.title}〉`}</small>
                  </span>
                  {poem!.options[i].length > 1 && (
                    <button type="button" className="secondary" onClick={() => change(i)}>
                      換一句
                    </button>
                  )}
                </li>
              ))}
            </ol>
          </section>
        </>
      )}
      <p className="muted kit-notes">
        每一句都是真的唐詩，從《全唐詩》五萬七千多首裡挑出來拼在一起，這種寫法叫「集句」。會盡量讓雙數句押韻，但意思連不連貫就看緣分了。詩句資料來自 chinese-poetry。
      </p>
    </div>
  )
}

/** 成品圖：米色的紙、墨色的字，跟網站主題無關 */
async function paint(lines: Line[]): Promise<HTMLCanvasElement> {
  const words = lines.map((l) => l.text).join('') + '集唐詩句'
  await loadFont("700 72px 'LXGW WenKai TC'", words, 'LXGW+WenKai+TC:wght@700')
  const size = lines.length > 8 ? 58 : 72
  const gap = size * 1.75
  const tall = lines[0].text.length * size * 1.16
  const width = Math.max(620, lines.length * gap + 260)
  const { canvas, ctx } = newCanvas(width, tall + 300)
  ctx.fillStyle = '#f6efdf'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.strokeStyle = '#b98b52'
  ctx.lineWidth = 3
  ctx.strokeRect(26, 26, canvas.width - 52, canvas.height - 52)
  ctx.lineWidth = 1
  ctx.strokeRect(36, 36, canvas.width - 72, canvas.height - 72)
  const font = `700 ${size}px 'LXGW WenKai TC', ${cssColor('--serif')}`
  const total = (lines.length - 1) * gap + 90
  let x = canvas.width / 2 + total / 2
  for (const l of lines) {
    ctx.font = font
    ctx.fillStyle = '#b3261e'
    const y = drawColumn(ctx, l.text[0], x, 130, size, 0.16)
    ctx.fillStyle = '#2b2118'
    drawColumn(ctx, l.text.slice(1), x, y, size, 0.16)
    x -= gap
  }
  ctx.font = `700 26px 'LXGW WenKai TC', ${cssColor('--serif')}`
  ctx.fillStyle = '#7a6248'
  drawColumn(ctx, '集唐詩句', x + gap - 90, 130 + tall - 130, 26, 0.2)
  return canvas
}
