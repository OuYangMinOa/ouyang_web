import { useEffect, useRef, useState } from 'react'
import { paintWithFonts } from '../kit/canvas'
import { pickOther } from '../kit/random'
import { Check, Chips, ImageButtons } from '../kit/ui'
import { paintSign, SIZE } from './paint'
import { PRESETS, TYPES, type Preset, type SignType } from './presets'
import './warning-sign.css'

export default function WarningSign() {
  const [type, setType] = useState<SignType>('warn')
  const [icon, setIcon] = useState(PRESETS.warn[0].icon ?? '')
  const [text, setText] = useState(PRESETS.warn[0].text)
  const [scene, setScene] = useState(true)
  const viewRef = useRef<HTMLCanvasElement>(null)

  function apply(p: Preset) {
    setIcon(p.icon ?? '')
    setText(p.text)
  }
  useEffect(
    () =>
      paintWithFonts([["900 100px 'Noto Sans TC'", text]], () => {
        const ctx = viewRef.current?.getContext('2d')
        if (!ctx) return
        ctx.clearRect(0, 0, SIZE, SIZE)
        ctx.drawImage(paintSign({ type, icon, text, scene }), 0, 0)
      }),
    [type, icon, text, scene],
  )

  const hasIcon = type !== 'highway' && type !== 'led'
  return (
    <div className="kit">
      <Chips
        label="牌子種類"
        value={type}
        options={TYPES}
        onPick={(v: SignType) => {
          setType(v)
          apply(PRESETS[v][0])
        }}
      />
      <div className="kit-split even">
        <canvas ref={viewRef} width={SIZE} height={SIZE} className="sign-view" role="img" aria-label={`告示牌：${text}`} />
        <div className="kit-col">
          <label>
            {type === 'highway' ? '地點和距離（中間空一格，一行一個）' : '牌子上的字'}
            <textarea rows={3} maxLength={60} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          {hasIcon && (
            <label>
              圖案（貼一個 emoji）
              <input value={icon} maxLength={12} onChange={(e) => setIcon(e.target.value)} />
            </label>
          )}
          <button type="button" className="secondary" onClick={() => apply(pickOther(PRESETS[type], PRESETS[type].find((p) => p.text === text)))}>
            🎲 換一個
          </button>
          <Chips label="現成的" value={text} options={PRESETS[type].map((p) => ({ value: p.text, label: `${p.icon ?? ''} ${p.text.replace(/\n/g, ' ')}`.trim() }))} onPick={(v) => apply(PRESETS[type].find((p) => p.text === v)!)} />
          <Check checked={scene} onChange={setScene} hint="關掉就是去背的牌子，可以貼到別的照片上">
            立在路邊
          </Check>
        </div>
      </div>
      <ImageButtons render={() => paintSign({ type, icon, text, scene })} name="告示牌" />
      <p className="muted kit-notes">印出來貼在冰箱、桌上、房門口都可以。不要貼到真的馬路上，會害人走錯。</p>
    </div>
  )
}
