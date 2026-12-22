import { useEffect, useMemo, useRef, useState } from 'react'
import { Range } from '../image-kit/controls'
import { PhotoPicker } from '../kit/PhotoPicker'
import { usePhoto } from '../kit/usePhoto'
import { Check, ImageButtons, Stats, Tabs } from '../kit/ui'
import { BEADS, drawPattern, drawSheet, makePattern } from './beads'
import './bead-pattern.css'

const LOOKS = [
  { value: 'beads', label: '成品的樣子' },
  { value: 'chart', label: '編號圖紙' },
] as const

export default function BeadPattern() {
  const source = usePhoto('boba', { maxSide: 1000 })
  const [cols, setCols] = useState(40)
  const [colors, setColors] = useState(14)
  const [dither, setDither] = useState(false)
  const [cutout, setCutout] = useState(true)
  const [look, setLook] = useState<'beads' | 'chart'>('beads')
  const [only, setOnly] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const canvas = source.photo.canvas
  const pattern = useMemo(() => makePattern(canvas, { cols, colors, dither, cutout }), [canvas, cols, colors, dither, cutout])
  const total = pattern.counts.reduce((n, c) => n + c.count, 0)
  // 一顆大約 4 秒；豆子的直徑是 5 公釐
  const minutes = Math.round((total * 4) / 60)
  const lit = only !== null && pattern.counts.some((c) => c.bead === only) ? only : null

  useEffect(() => {
    const picture = drawPattern(pattern, { look, cell: look === 'chart' ? 26 : 20, only: lit })
    picture.setAttribute('role', 'img')
    picture.setAttribute('aria-label', `拼豆圖，寬 ${pattern.cols} 顆、高 ${pattern.rows} 顆`)
    box.current?.replaceChildren(picture)
  }, [pattern, look, lit])

  return (
    <div className="kit" {...source.handlers}>
      <PhotoPicker source={source} />
      <div className="kit-split">
        <div className="kit-col">
          <Tabs label="怎麼看" value={look} options={LOOKS} onChange={setLook} />
          <div ref={box} className="bead-view" />
          <ImageButtons render={() => drawSheet(pattern)} name={`${source.photo.name}-拼豆圖紙`} />
        </div>
        <div className="kit-col">
          <Range label="寬度" value={cols} min={12} max={87} onChange={setCols} display={`${cols} 顆（${(cols * 0.5).toFixed(1)} 公分）`} />
          <Range label="最多幾種顏色" value={colors} min={2} max={BEADS.length} onChange={setColors} display={`${colors} 種`} />
          <Check checked={cutout} onChange={setCutout} hint="四周顏色單純的圖最準">
            去掉背景
          </Check>
          <Check checked={dither} onChange={setDither} hint="照片比較自然，圖案類不建議">
            用混色做漸層
          </Check>
          <Stats
            items={[
              { label: '豆子', value: `${total.toLocaleString()} 顆` },
              { label: '高度', value: `${pattern.rows} 顆` },
              { label: '大約要排', value: minutes < 60 ? `${minutes} 分鐘` : `${(minutes / 60).toFixed(1)} 小時`, hint: '不含打翻重來' },
            ]}
          />
        </div>
      </div>
      <section>
        <h2>要準備的豆子</h2>
        <ul className="bead-list">
          {pattern.counts.map(({ bead, count }) => (
            <li key={bead}>
              <button type="button" className={lit === bead ? 'bead-color on' : 'bead-color'} aria-pressed={lit === bead} onClick={() => setOnly(lit === bead ? null : bead)}>
                <i style={{ background: BEADS[bead].hex }} />
                <span>
                  {BEADS[bead].code} {BEADS[bead].name}
                </span>
                <strong>{count}</strong>
              </button>
            </li>
          ))}
        </ul>
        <p className="muted kit-notes">點一種顏色，上面就只亮那一種，一次排一色最不會眼花。編號是這裡自己排的，不是任何廠牌的色號，買的時候挑接近的顏色就好。也可以拿來當十字繡或積木拼圖的底稿。</p>
      </section>
    </div>
  )
}
