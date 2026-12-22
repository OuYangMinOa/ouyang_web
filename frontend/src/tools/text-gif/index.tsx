import { useEffect, useRef, useState } from 'react'
import { Range, Seg, Swatches } from '../image-kit/controls'
import { fitCanvas, newCanvas, paintWithFonts, useFrame } from '../kit/canvas'
import { encodeGif } from '../kit/gif'
import { Check, Chips, ImageButtons } from '../kit/ui'
import { EFFECTS, layoutText, type Colors, type Layout } from './effects'
import './text-gif.css'

const IDEAS = ['收到', '辛苦了', '傻眼', '真的假的', '下班！', '不要瞎掰\n好嗎', '哈哈哈哈', '我要睡了', '已讀', '+1', '謝謝大家', '救命']
// 貼圖的顏色是成品的一部分，跟網站主題無關
const INKS = ['#ffd400', '#ff4d6d', '#ffffff', '#3ddc84', '#38b6ff', '#1c1a17'].map((value) => ({ value, label: value }))
const EDGES = ['#1c1a17', '#ffffff', '#c1121f', '#1d3fbb'].map((value) => ({ value, label: value }))
const BACKS = ['#1c1a17', '#ffffff', '#ffe066', '#ff8fab', '#a0e7e5'].map((value) => ({ value, label: value }))
const FONTS = [
  { value: "'Noto Sans TC'", label: '黑體', sheet: undefined },
  { value: "'Noto Serif TC'", label: '明體', sheet: undefined },
  { value: "'Huninn'", label: '圓體', sheet: 'Huninn' },
  { value: "'Iansui'", label: '手寫', sheet: 'Iansui' },
] as const
const SIZES = [
  { value: '240', label: '小 240' },
  { value: '320', label: '中 320' },
  { value: '480', label: '大 480' },
]

export default function TextGif() {
  const [text, setText] = useState('收到')
  const [effect, setEffect] = useState(EFFECTS[0].value)
  const [font, setFont] = useState<(typeof FONTS)[number]['value']>(FONTS[0].value)
  const [colors, setColors] = useState<Colors>({ ink: INKS[0].value, edge: EDGES[0].value, back: null })
  const [speed, setSpeed] = useState(100)
  const [size, setSize] = useState('320')
  const [ready, setReady] = useState(0)
  const viewRef = useRef<HTMLCanvasElement>(null)
  const layout = useRef<{ key: string; value: Layout } | null>(null)
  const fx = EFFECTS.find((e) => e.value === effect)!
  const ms = (fx.ms * 100) / speed

  useEffect(() => paintWithFonts([[`900 60px ${font}`, text, FONTS.find((f) => f.value === font)?.sheet]], () => setReady((n) => n + 1)), [font, text])

  useFrame((_, t) => {
    const canvas = viewRef.current
    if (!canvas) return
    const w = canvas.clientWidth
    const ctx = fitCanvas(canvas, w, w)
    const key = `${text}|${font}|${w}|${ready}`
    if (layout.current?.key !== key) layout.current = { key, value: layoutText(ctx, text, w, w, font) }
    paint(ctx, ((t * 1000) / ms) % 1, layout.current.value)
  })

  function paint(ctx: CanvasRenderingContext2D, t: number, l: Layout) {
    ctx.clearRect(0, 0, l.width, l.height)
    if (colors.back) {
      ctx.fillStyle = colors.back
      ctx.fillRect(0, 0, l.width, l.height)
    }
    ctx.font = l.font
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    fx.draw(ctx, t, l, colors)
  }

  function render() {
    const s = Number(size)
    const { ctx } = newCanvas(s, s, true)
    const l = layoutText(ctx, text, s, s, font)
    // 瀏覽器大多不理會太短的間隔，每格 50 毫秒左右最順
    const n = Math.max(8, Math.min(40, Math.round(ms / 50)))
    const transparent = colors.back === null && fx.value !== 'party'
    return encodeGif(
      Array.from({ length: n }, (_, i) => {
        paint(ctx, i / n, l)
        return { image: ctx.getImageData(0, 0, s, s), delay: ms / n }
      }),
      { transparent },
    )
  }

  return (
    <div className="kit">
      <div className="kit-split">
        <canvas ref={viewRef} className={`tgif-view ${colors.back ? '' : 'see-through'}`} role="img" aria-label={`動畫文字：${text}`} />
        <div className="kit-col">
          <label>
            文字（可以換行）
            <textarea rows={2} maxLength={24} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <Chips label="例子" value={text} options={IDEAS.map((v) => ({ value: v, label: v.replace('\n', ' ') }))} onPick={setText} />
          <Chips label="效果" value={effect} options={EFFECTS} onPick={setEffect} />
        </div>
      </div>
      <div className="tgif-options">
        <Swatches label="字的顏色" value={colors.ink} options={INKS} onChange={(ink) => setColors({ ...colors, ink })} />
        <Swatches label="外框" value={colors.edge} options={EDGES} onChange={(edge) => setColors({ ...colors, edge })} />
        <div>
          <Check checked={colors.back === null} onChange={(on) => setColors({ ...colors, back: on ? null : BACKS[0].value })}>
            背景透明
          </Check>
          {colors.back !== null && <Swatches label="背景" value={colors.back} options={BACKS} onChange={(back) => setColors({ ...colors, back })} />}
        </div>
        <Range label="速度" value={speed} min={40} max={250} step={10} display={`${speed}%`} onChange={setSpeed} />
        <Seg label="字型" value={font} options={FONTS.map(({ value, label }) => ({ value, label }))} onChange={setFont} />
        <Seg label="輸出大小" value={size} options={SIZES} onChange={setSize} />
      </div>
      <ImageButtons render={render} name={`文字-${text.replace(/\s/g, '')}`} copy={false} disabled={!text.trim()} />
      <p className="muted kit-notes">輸出是會動的 GIF，可以直接丟進 LINE、Discord、簡報裡。霓虹燈選深色背景比較好看。</p>
    </div>
  )
}
