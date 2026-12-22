import { useEffect, useRef, useState } from 'react'
import { Range, Swatches } from '../image-kit/controls'
import { hiss, tone } from '../kit/audio'
import { paintWithFonts } from '../kit/canvas'
import { freshSeed } from '../kit/random'
import { Chips, ImageButtons } from '../kit/ui'
import { drawStamp, INKS, isOfficial, PRESETS, SHAPES, SIZE, type Shape } from './stamp'
import './seal.css'

/** 蓋在公文上的位置 */
type Mark = { id: number; x: number; y: number; url: string }

export default function Seal() {
  const [text, setText] = useState(PRESETS[0].text)
  const [note, setNote] = useState('')
  const [shape, setShape] = useState<Shape>(PRESETS[0].shape)
  const [ink, setInk] = useState(INKS[0].value)
  const [wear, setWear] = useState(35)
  const [seed, setSeed] = useState(7)
  const [marks, setMarks] = useState<Mark[]>([])
  const viewRef = useRef<HTMLCanvasElement>(null)
  const blocked = isOfficial(text) || isOfficial(note)
  const empty = !text.trim()
  const hasNote = shape === 'rubber' || shape === 'date' || shape === 'teacher'

  useEffect(() => {
    const fonts = [["900 200px 'Noto Serif TC'", text], ["900 200px 'Noto Sans TC'", text + note]] as [string, string][]
    return paintWithFonts(fonts, () => {
      const ctx = viewRef.current?.getContext('2d')
      if (!ctx) return
      ctx.clearRect(0, 0, SIZE, SIZE)
      if (!blocked && !empty) ctx.drawImage(drawStamp({ text: text.trim(), note, shape, ink, wear, seed }), 0, 0)
    })
  }, [text, note, shape, ink, wear, seed, blocked, empty])

  return (
    <div className="kit">
      <Chips
        label="現成的"
        value={text}
        options={PRESETS.map((p) => ({ value: p.text, label: p.text }))}
        onPick={(v) => {
          const p = PRESETS.find((x) => x.text === v)!
          setText(p.text)
          setShape(p.shape)
          setNote(p.note ?? '')
        }}
      />
      <div className="kit-split even">
        <div className="kit-col">
          <canvas ref={viewRef} width={SIZE} height={SIZE} className="seal-view" role="img" aria-label={`印章：${text}`} />
          <ImageButtons render={() => drawStamp({ text: text.trim(), note, shape, ink, wear, seed })} name={`印章-${text}`} disabled={blocked || empty}>
            <button type="button" className="secondary" onClick={() => setSeed(freshSeed())}>
              重蓋一次
            </button>
          </ImageButtons>
        </div>
        <div className="kit-col">
          <label>
            刻什麼字（最多 9 個）
            <input value={text} maxLength={9} onChange={(e) => setText(e.target.value)} />
          </label>
          {blocked && <p className="error">這種章不能亂刻喔。機關、公司、銀行、學校和醫院的章，請找本人。</p>}
          <Chips label="形狀" value={shape} options={SHAPES} onPick={(v: Shape) => setShape(v)} />
          {hasNote && (
            <label>
              下面的小字
              <input value={note} maxLength={12} onChange={(e) => setNote(e.target.value)} />
            </label>
          )}
          <Swatches label="印泥" value={ink} options={INKS} onChange={setInk} />
          <Range label="斑駁" value={wear} min={0} max={100} onChange={setWear} />
        </div>
      </div>
      <section>
        <h2>蓋蓋看</h2>
        <div
          className="seal-desk"
          role="button"
          tabIndex={0}
          aria-label="奏摺，點一下蓋章"
          onClick={(e) => {
            if (blocked || empty) return
            const box = e.currentTarget.getBoundingClientRect()
            const next = freshSeed()
            setSeed(next)
            const url = drawStamp({ text: text.trim(), note, shape, ink, wear, seed: next }).toDataURL()
            const keyboard = e.detail === 0
            setMarks([...marks.slice(-19), { id: next, url, x: keyboard ? 50 : ((e.clientX - box.left) / box.width) * 100, y: keyboard ? 50 : ((e.clientY - box.top) / box.height) * 100 }])
            tone({ freq: 130, to: 70, attack: 0.002, release: 0.12, volume: 0.5 })
            hiss({ filter: 'lowpass', freq: 600, attack: 0.002, release: 0.07, volume: 0.35 })
            navigator.vibrate?.(25)
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return
            e.preventDefault()
            e.currentTarget.click()
          }}
        >
          <p>
            臣跪奏：今有同事某某，未經許可食用冰箱第二層左邊之布丁一枚。查該布丁貼有姓名，字跡清楚。臣徹夜難眠，懇請聖裁。
          </p>
          {marks.map((m) => (
            <img key={m.id} src={m.url} alt="" style={{ left: `${m.x}%`, top: `${m.y}%` }} />
          ))}
        </div>
        {marks.length > 0 && (
          <button type="button" className="link" onClick={() => setMarks([])}>
            換一份奏摺
          </button>
        )}
      </section>
      <p className="muted kit-notes">下載的是去背圖片，可以疊在照片或文件上。只做好玩的章，沒有法律效力，也請不要拿去假裝有。</p>
    </div>
  )
}
