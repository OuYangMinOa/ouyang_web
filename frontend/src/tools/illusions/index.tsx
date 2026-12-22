import { useEffect, useRef, useState } from 'react'
import { newCanvas, useFrame } from '../kit/canvas'
import { drawSample } from '../kit/samples'
import { Chips } from '../kit/ui'
import { EXHIBITS, H, W, type Exhibit } from './exhibits'
import './illusions.css'

/** 壓軸：盯著顏色相反的照片，再看黑白照片，會自己長出顏色 */
const COLOR: Exhibit = {
  id: 'colour',
  name: '大腦自動上色',
  ask: '盯著中間的黑點，二十秒內眼睛不要動。時間到會換成黑白照片。',
  truth: '時間到之後的那張是黑白的，顏色是你的眼睛自己補上去的。一移開視線就消失了。',
  why: '看久了相反的顏色，眼睛對它疲勞，再看灰色就會偏向原本的顏色。',
  stare: 20,
  draw: (ctx, _t, truth, after) => {
    ctx.drawImage(photo(truth || after ? 'grey' : 'negative'), 0, 0)
    ctx.fillStyle = '#000000'
    ctx.beginPath()
    ctx.arc(W / 2, H / 2, 6, 0, 7)
    ctx.fill()
  },
}
const LIST = [...EXHIBITS, COLOR]

const photos = new Map<string, HTMLCanvasElement>()
function photo(kind: 'grey' | 'negative'): HTMLCanvasElement {
  const have = photos.get(kind)
  if (have) return have
  const { canvas, ctx } = newCanvas(W, H, true)
  const source = drawSample('garden')
  ctx.drawImage(source, 0, 60, source.width, (source.width * H) / W, 0, 0, W, H)
  const image = ctx.getImageData(0, 0, W, H)
  const d = image.data
  for (let i = 0; i < d.length; i += 4) {
    const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
    for (let k = 0; k < 3; k++) {
      // 負片：亮度壓平、顏色反過來而且加強；黑白片只留亮度
      d[i + k] = kind === 'grey' ? 60 + l * 0.6 : 150 - (d[i + k] - l) * 1.25 + (l - 128) * 0.12
    }
  }
  ctx.putImageData(image, 0, 0)
  photos.set(kind, canvas)
  return canvas
}

export default function Illusions() {
  const [index, setIndex] = useState(0)
  const [truth, setTruth] = useState(false)
  /** 盯著看的倒數：null 是還沒開始，0 是看完了 */
  const [left, setLeft] = useState<number | null>(null)
  const ref = useRef<HTMLCanvasElement>(null)
  const time = useRef(0)
  const item = LIST[index]
  const staring = left !== null && left > 0
  const after = left === 0

  const render = () => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    ctx.save()
    item.draw(ctx, time.current, truth, after)
    ctx.restore()
  }
  useEffect(render)
  useFrame((dt) => {
    time.current += dt
    render()
  }, !!item.moving && !after && (!item.stare || staring))

  useEffect(() => {
    if (!staring) return
    const t = setTimeout(() => setLeft((s) => (s === null ? s : s - 1)), 1000)
    return () => clearTimeout(t)
  }, [staring, left])

  const go = (i: number) => {
    setIndex((i + LIST.length) % LIST.length)
    setTruth(false)
    setLeft(null)
  }

  return (
    <div className="kit">
      <Chips label="作品" value={item.id} options={LIST.map((e) => ({ value: e.id, label: e.name }))} onPick={(id) => go(LIST.findIndex((e) => e.id === id))} />
      <figure className="illu">
        <div className="illu-frame">
          <canvas ref={ref} width={W} height={H} role="img" aria-label={`${item.name}：${item.ask}`} />
          {staring && <span className="illu-count">{left}</span>}
        </div>
        <figcaption>
          <strong>{item.name}</strong>
          <span>
            {index + 1}／{LIST.length}
          </span>
        </figcaption>
      </figure>
      <p className="illu-ask">{after ? '時間到！快看。' : item.ask}</p>
      <div className="kit-actions">
        {item.stare && (
          <button type="button" disabled={staring} onClick={() => (setTruth(false), setLeft(item.stare!))}>
            {staring ? `盯著看，還有 ${left} 秒` : after ? '再看一次' : `開始（${item.stare} 秒）`}
          </button>
        )}
        {(!item.stare || after) && (
          <button type="button" className={item.stare ? 'secondary' : ''} aria-pressed={truth} onClick={() => setTruth(!truth)}>
            {truth ? '再騙我一次' : '揭曉'}
          </button>
        )}
        <button type="button" className="secondary" onClick={() => go(index - 1)}>
          ← 上一幅
        </button>
        <button type="button" className="secondary" onClick={() => go(index + 1)}>
          下一幅 →
        </button>
      </div>
      {truth && (
        <section className="card illu-truth">
          <p>
            <strong>{item.truth}</strong>
          </p>
          <p>{item.why}</p>
        </section>
      )}
      <p className="muted kit-notes">會動的和要盯著看的作品，看了不舒服就先休息一下。每個人的感覺強弱不同，手機拿近一點通常比較明顯。</p>
    </div>
  )
}
