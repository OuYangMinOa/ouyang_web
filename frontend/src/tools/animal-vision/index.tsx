import { useEffect, useRef, useState } from 'react'
import { Range } from '../image-kit/controls'
import { newCanvas } from '../kit/canvas'
import { PhotoPicker } from '../kit/PhotoPicker'
import { usePhoto } from '../kit/usePhoto'
import { Chips, ImageButtons } from '../kit/ui'
import { VISIONS, type Vision } from './visions'
import './animal-vision.css'

const GROUPS = ['動物', '人'] as const

export default function AnimalVision() {
  const source = usePhoto('garden', { maxSide: 1200 })
  const [id, setId] = useState(VISIONS[0].id)
  const [split, setSplit] = useState(50)
  const [seen, setSeen] = useState<{ canvas: HTMLCanvasElement; vision: Vision; from: HTMLCanvasElement } | null>(null)
  const before = useRef<HTMLDivElement>(null)
  const after = useRef<HTMLDivElement>(null)
  const vision = VISIONS.find((v) => v.id === id)!
  const photo = source.photo.canvas

  useEffect(() => {
    const timer = setTimeout(() => setSeen({ canvas: vision.run(photo), vision, from: photo }), 30)
    return () => clearTimeout(timer)
  }, [photo, vision])

  useEffect(() => {
    // 範例圖的畫布是共用的，複製一份再放進頁面
    const { canvas, ctx } = newCanvas(photo.width, photo.height)
    ctx.drawImage(photo, 0, 0)
    before.current?.replaceChildren(canvas)
  }, [photo])
  useEffect(() => {
    if (seen && seen.from === photo) after.current?.replaceChildren(seen.canvas)
  }, [seen, photo])

  return (
    <div className="kit" {...source.handlers}>
      <PhotoPicker source={source} />
      <div className="kit-split">
        <div className="kit-col">
          <div className="vision-view" role="img" aria-label={`左邊是一般人看到的，右邊是${vision.name}看到的`}>
            <div ref={before} />
            <div ref={after} className="vision-after" style={{ clipPath: `inset(0 0 0 ${split}%)` }} />
            <span className="vision-line" style={{ left: `${split}%` }} />
            <span className="vision-tag left">一般人</span>
            <span className="vision-tag right">
              {vision.icon} {vision.name}
            </span>
          </div>
          <Range label="左右拉來比較" value={split} min={0} max={100} onChange={setSplit} display="" />
          <ImageButtons render={() => vision.run(photo)} name={`${vision.name}看到的${source.photo.name}`} />
        </div>
        <div className="kit-col">
          {GROUPS.map((g) => (
            <div key={g} className="vision-group">
              <h2>{g === '動物' ? '換成動物的眼睛' : '換成別人的眼睛'}</h2>
              <Chips label={g} value={id} options={VISIONS.filter((v) => v.group === g).map((v) => ({ value: v.id, label: `${v.icon} ${v.name}` }))} onPick={setId} />
            </div>
          ))}
          <article className="card vision-card">
            <h2>{vision.title}</h2>
            <ul>
              {vision.facts.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </article>
        </div>
      </div>
      <p className="muted kit-notes">照研究資料模擬的大概樣子，沒有人真的當過狗。眼睛有問題請看醫生，不要用這一頁判斷。</p>
    </div>
  )
}
