import { useEffect, useRef, useState } from 'react'
import { decodeImage } from '../image-kit/files'
import { useFilePicker } from '../image-kit/hooks'
import { paintWithFonts } from '../kit/canvas'
import { freshSeed, pickOther } from '../kit/random'
import { Check, Chips, ImageButtons } from '../kit/ui'
import { LAYOUTS, paintCard, SCENES, SIZE, STYLES, type Card, type Layout, type Scene, type Style } from './paint'
import { BLESSINGS, dateLine, GREETINGS, greetingNow, moodOf, SENTENCES, todayGreetings } from './words'
import './elder-image.css'

const LAYOUT_NAMES: Record<Layout, string> = { top: '問候在上', side: '直排', bottom: '問候在下' }
const pick = <T,>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)]
/** 配得上這個問候的句子：有自己時段的一半機率用時段的 */
function sentenceFor(greeting: string, last?: string) {
  const mood = moodOf(greeting)
  return pickOther(mood !== 'any' && Math.random() < 0.7 ? SENTENCES[mood] : SENTENCES.any, last)
}

function draw(): Omit<Card, 'photo'> {
  const greeting = greetingNow()
  return {
    greeting,
    sentence: sentenceFor(greeting),
    blessing: pick(BLESSINGS),
    date: '',
    scene: greeting === '晚安' ? 'night' : pick(SCENES.slice(0, 7)).value,
    style: pick(STYLES).value,
    layout: pick(LAYOUTS),
    seed: freshSeed(),
  }
}

export default function ElderImage() {
  const [card, setCard] = useState(draw)
  const [photo, setPhoto] = useState<ImageBitmap | null>(null)
  const [message, setMessage] = useState('')
  const [specials] = useState(todayGreetings)
  const viewRef = useRef<HTMLCanvasElement>(null)
  const set = (patch: Partial<Card>) => setCard((c) => ({ ...c, ...patch }))
  const picker = useFilePicker((files) => {
    decodeImage(files[0]).then(
      (bitmap) => {
        setPhoto(bitmap)
        setMessage('')
        set({ scene: 'photo' })
      },
      (e: Error) => setMessage(e.message),
    )
  })
  const full: Card = { ...card, photo: photo ?? undefined }

  useEffect(
    () =>
      paintWithFonts([["900 100px 'Noto Serif TC'", card.greeting + card.sentence]], () => {
        viewRef.current?.getContext('2d')?.drawImage(paintCard({ ...card, photo: photo ?? undefined }), 0, 0)
      }),
    [card, photo],
  )

  return (
    <div className="kit">
      <div className="kit-split even">
        <div className="kit-col">
          <canvas ref={viewRef} width={SIZE} height={SIZE} className="elder-view" role="img" aria-label={`長輩圖：${card.greeting}，${card.sentence}`} />
          <ImageButtons render={() => paintCard(full)} name={`長輩圖-${card.greeting}`}>
            <button type="button" className="secondary" onClick={() => setCard((c) => ({ ...draw(), date: c.date, scene: photo && c.scene === 'photo' ? 'photo' : draw().scene }))}>
              🎲 再來一張
            </button>
          </ImageButtons>
        </div>
        <div className="kit-col">
          <label>
            問候
            <input value={card.greeting} maxLength={8} onChange={(e) => set({ greeting: e.target.value })} />
          </label>
          <Chips label="常用問候" value={card.greeting} options={[...specials, ...GREETINGS.map((g) => g.value)].map((v) => ({ value: v, label: v }))} onPick={(v) => set({ greeting: v, sentence: sentenceFor(v, card.sentence) })} />
          <label>
            內文（最多五行）
            <textarea rows={3} value={card.sentence} maxLength={90} onChange={(e) => set({ sentence: e.target.value })} />
          </label>
          <div className="kit-actions">
            <button type="button" className="secondary" onClick={() => set({ sentence: sentenceFor(card.greeting, card.sentence), blessing: pickOther(BLESSINGS, card.blessing) })}>
              換一句
            </button>
            <button type="button" className="secondary" onClick={() => set({ seed: freshSeed() })}>
              換一批花
            </button>
          </div>
          <Chips
            label="背景"
            value={card.scene}
            options={[...SCENES, ...(photo ? [{ value: 'photo' as const, label: '📷 我的照片' }] : [])]}
            onPick={(v: Scene) => set({ scene: v })}
          />
          <button type="button" className="secondary" onClick={picker.open}>
            {photo ? '換一張照片' : '用自己的照片當背景'}
          </button>
          {picker.input}
          {message && <p className="error">{message}</p>}
          <Chips label="字的樣子" value={card.style} options={STYLES} onPick={(v: Style) => set({ style: v })} />
          <Chips label="排版" value={card.layout} options={LAYOUTS.map((l) => ({ value: l, label: LAYOUT_NAMES[l] }))} onPick={(v: Layout) => set({ layout: v })} />
          <Check checked={card.date !== ''} onChange={(on) => set({ date: on ? dateLine() : '' })} hint="長輩會每天發一張，日期很重要">
            加上今天的日期
          </Check>
          <p className="muted kit-notes">照片只在你的瀏覽器裡處理，不會上傳。發出去以前記得先看一下群組裡有沒有老闆。</p>
        </div>
      </div>
    </div>
  )
}
