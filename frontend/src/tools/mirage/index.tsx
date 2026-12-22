import { useEffect, useRef, useState } from 'react'
import { Range } from '../image-kit/controls'
import { cssColor, newCanvas } from '../kit/canvas'
import { fitText } from '../kit/draw'
import { PhotoPicker } from '../kit/PhotoPicker'
import { usePhoto, type PhotoSource } from '../kit/usePhoto'
import { Check, ImageButtons, Tabs } from '../kit/ui'
import { blend } from './blend'
import './mirage.css'

const KINDS = [
  { value: 'text', label: '文字', icon: '✍️' },
  { value: 'photo', label: '圖片', icon: '🖼️' },
] as const
type Kind = (typeof KINDS)[number]['value']
type Side = { kind: Kind; text: string }

export default function Mirage() {
  const lightPhoto = usePhoto('cat', { maxSide: 1000, paste: false })
  const darkPhoto = usePhoto('city', { maxSide: 1000, paste: false })
  const [light, setLight] = useState<Side>({ kind: 'photo', text: '今天準時交件' })
  const [dark, setDark] = useState<Side>({ kind: 'text', text: '其實\n我還沒開始做' })
  const [split, setSplit] = useState(50)
  const [color, setColor] = useState(false)
  const [night, setNight] = useState(50)
  const box = useRef<HTMLDivElement>(null)

  /** 白底那張決定尺寸，另一張縮放到放得進去 */
  function render(): HTMLCanvasElement {
    const main = light.kind === 'photo' ? lightPhoto.photo.canvas : dark.kind === 'photo' ? darkPhoto.photo.canvas : { width: 960, height: 720 }
    const { width, height } = main
    const paint = (side: Side, photo: HTMLCanvasElement, back: string, ink: string) => {
      const { ctx } = newCanvas(width, height, true)
      ctx.fillStyle = back
      ctx.fillRect(0, 0, width, height)
      if (side.kind === 'photo') {
        const k = Math.min(width / photo.width, height / photo.height)
        ctx.drawImage(photo, (width - photo.width * k) / 2, (height - photo.height * k) / 2, photo.width * k, photo.height * k)
      } else {
        ctx.fillStyle = ink
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        const { size, lines } = fitText(ctx, side.text || ' ', { maxWidth: width * 0.86, maxHeight: height * 0.8, max: height * 0.4, lineHeight: 1.3, font: (s) => `900 ${s}px ${cssColor('--sans')}` })
        lines.forEach((l, i) => ctx.fillText(l, width / 2, height / 2 + (i - (lines.length - 1) / 2) * size * 1.3))
      }
      return ctx.getImageData(0, 0, width, height)
    }
    // 白底那張的背景用白色，黑底那張的背景用黑色，換到另一邊時才會完全看不見
    return blend(paint(light, lightPhoto.photo.canvas, '#ffffff', '#000000'), paint(dark, darkPhoto.photo.canvas, '#000000', '#ffffff'), { split: split / 100, color })
  }

  useEffect(() => {
    const canvas = render()
    canvas.setAttribute('role', 'img')
    canvas.setAttribute('aria-label', '合成的圖，左邊是白色背景、右邊是黑色背景')
    box.current?.replaceChildren(canvas)
  })

  return (
    <div className="kit">
      <div className="kit-split even">
        <SideEditor title="☀️ 白色背景會看到" side={light} onChange={setLight} source={lightPhoto} />
        <SideEditor title="🌙 黑色背景會看到" side={dark} onChange={setDark} source={darkPhoto} />
      </div>
      {/* 要看出效果，背景一定要是純白和純黑，不跟著主題變 */}
      <div ref={box} className="mirage-view" style={{ background: `linear-gradient(90deg, #ffffff ${100 - night}%, #000000 ${100 - night}%)` }} />
      <Range label="拉拉看：白天 ↔ 晚上" value={night} min={0} max={100} onChange={setNight} display={night < 5 ? '白天' : night > 95 ? '晚上' : '一半一半'} />
      <Range label="哪一張比較清楚" value={split} min={25} max={75} onChange={setSplit} display={split < 45 ? '白底的清楚' : split > 55 ? '黑底的清楚' : '平均'} />
      <Check checked={color} onChange={setColor} hint="兩張的顏色會有點混在一起；灰階最乾淨">
        保留顏色
      </Check>
      <ImageButtons render={render} name="幻影圖" />
      <p className="muted kit-notes">
        傳給朋友，叫對方切換深色模式，或是點開圖片（通常是黑底）。一定要用 PNG 原檔：被轉成 JPG 之後透明就沒了，LINE 請用「檔案」傳，不要用「照片」傳。圖片都只在你的瀏覽器裡處理。
      </p>
    </div>
  )
}

function SideEditor({ title, side, onChange, source }: { title: string; side: Side; onChange: (s: Side) => void; source: PhotoSource }) {
  return (
    <section className="card mirage-side" {...source.handlers}>
      <h2>{title}</h2>
      <Tabs label={title} value={side.kind} options={KINDS} onChange={(kind) => onChange({ ...side, kind })} />
      {side.kind === 'text' ? (
        <textarea rows={2} maxLength={60} aria-label={`${title}的文字`} value={side.text} onChange={(e) => onChange({ ...side, text: e.target.value })} />
      ) : (
        <PhotoPicker source={source} label="選圖片" hint={false} />
      )}
    </section>
  )
}
