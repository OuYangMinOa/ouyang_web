import { useEffect, useRef, useState } from 'react'
import { paintWithFonts } from '../kit/canvas'
import { freshRng } from '../kit/random'
import { Chips, ImageButtons, Tabs } from '../kit/ui'
import { LOOKS, open, SHOPS, type Look, type ShopId } from './names'
import { paintSign, SIZE } from './paint'
import './shop-name.css'

export default function ShopName() {
  const [id, setId] = useState<ShopId>('tea')
  const [look, setLook] = useState<Look>('neon')
  const [sign, setSign] = useState(() => open(SHOPS[0], freshRng()))
  const [kept, setKept] = useState<string[]>([])
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const text = Object.values(sign).flat().filter((x) => typeof x === 'string').join('')
    return paintWithFonts([[look === 'wood' ? "900 100px 'Noto Serif TC'" : "900 100px 'Noto Sans TC'", text]], () => {
      ref.current?.getContext('2d')?.drawImage(paintSign(sign, look), 0, 0)
    })
  }, [sign, look])

  const again = (shopId: ShopId = id) => setSign(open(SHOPS.find((s) => s.id === shopId)!, freshRng(), sign.name))
  return (
    <div className="kit">
      <Chips
        label="開什麼店"
        value={id}
        options={SHOPS.map((s) => ({ value: s.id, label: `${s.icon} ${s.name}` }))}
        onPick={(v) => {
          setId(v)
          again(v)
        }}
      />
      <canvas ref={ref} width={SIZE.w} height={SIZE.h} className="shop-sign" role="img" aria-label={`招牌：${sign.name} ${sign.tail}`} />
      <Tabs label="招牌" value={look} options={LOOKS} onChange={setLook} />
      <label>
        店名
        <input value={sign.name} maxLength={12} onChange={(e) => setSign({ ...sign, name: e.target.value || '還沒想好' })} />
      </label>
      <div className="kit-actions">
        <button type="button" onClick={() => again()}>
          🎲 換一個店名
        </button>
        <button type="button" className="secondary" disabled={kept.includes(sign.name)} onClick={() => setKept([sign.name, ...kept].slice(0, 12))}>
          留著考慮
        </button>
      </div>
      <ImageButtons render={() => paintSign(sign, look)} name={`${sign.name}招牌`} />
      {kept.length > 0 && (
        <section>
          <h2>候選店名</h2>
          <Chips label="候選店名" options={kept.map((k) => ({ value: k, label: k }))} onPick={(name) => setSign({ ...sign, name })} />
        </section>
      )}
      <p className="muted kit-notes">諧音哏大家想的都差不多，跟真的店同名純屬巧合。真的要開店，先去經濟部的網站查名字有沒有人用了。</p>
    </div>
  )
}
