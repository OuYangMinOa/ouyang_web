import { useEffect, useRef, useState } from 'react'
import { Range } from '../image-kit/controls'
import { createRng, freshSeed } from '../kit/random'
import { PhotoPicker } from '../kit/PhotoPicker'
import { usePhoto } from '../kit/usePhoto'
import { Chips, ImageButtons } from '../kit/ui'
import { EFFECTS } from './effects'
import './image-wreck.css'

export default function ImageWreck() {
  const source = usePhoto('cat', { maxSide: 1200 })
  const [id, setId] = useState(EFFECTS[0].id)
  const [level, setLevel] = useState(5)
  const [seed, setSeed] = useState(1)
  /** 已經壞掉的圖再拿來弄壞；null 是從原圖開始 */
  const [again, setAgain] = useState<HTMLCanvasElement | null>(null)
  const [result, setResult] = useState<HTMLCanvasElement | null>(null)
  const [peek, setPeek] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const effect = EFFECTS.find((e) => e.id === id)!
  const base = again ?? source.photo.canvas

  useEffect(() => {
    let gone = false
    // 拉滑桿時只算最後一次
    const timer = setTimeout(() => void Promise.resolve(effect.run(base, level, createRng(seed))).then((c) => !gone && setResult(c)), 60)
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [base, effect, level, seed])

  useEffect(() => {
    const canvas = peek ? source.photo.canvas : result
    if (!canvas) return
    canvas.setAttribute('role', 'img')
    canvas.setAttribute('aria-label', peek ? '原圖' : `${effect.name}之後的圖`)
    box.current?.replaceChildren(canvas)
  }, [peek, result, source.photo.canvas, effect])

  return (
    <div className="kit" {...source.handlers}>
      <PhotoPicker source={source} />
      <div className="kit-split">
        <div className="kit-col">
          <div ref={box} className="wreck-view" />
          <p className="muted">{effect.note}</p>
        </div>
        <div className="kit-col">
          <Chips label="怎麼弄壞" value={id} options={EFFECTS.map((e) => ({ value: e.id, label: `${e.icon} ${e.name}` }))} onPick={setId} />
          <Range label="壞到什麼程度" value={level} min={1} max={10} onChange={setLevel} display={['還行', '有點舊', '舊了', '不太妙', '壞了', '很壞', '非常壞', '救不回來', '慘不忍睹', '宇宙熱寂'][level - 1]} />
          <div className="kit-actions">
            <button
              type="button"
              className="secondary"
              disabled={!result}
              onClick={() => {
                setAgain(result)
                setSeed(freshSeed())
              }}
            >
              拿壞掉的再弄壞一次
            </button>
            <button type="button" className="secondary" onClick={() => setSeed(freshSeed())}>
              換一種壞法
            </button>
            <button type="button" className="secondary" aria-pressed={peek} onClick={() => setPeek(!peek)}>
              {peek ? '看壞掉的' : '看原圖'}
            </button>
            {again && (
              <button type="button" className="secondary" onClick={() => setAgain(null)}>
                從原圖重來
              </button>
            )}
          </div>
          <ImageButtons render={() => result!} name={`${source.photo.name}-${effect.name}`} disabled={!result} />
        </div>
      </div>
    </div>
  )
}
