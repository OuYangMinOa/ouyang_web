import { useState } from 'react'
import { CopyButton, Tabs } from '../kit/ui'
import { comfort, KINDS, readable, type Unit } from './units'
import './odd-units.css'

const say = (value: number, u: Unit) => (u.odd ? `${readable(value)} ${u.word}${u.name}` : `${readable(value)} ${u.name}`)

export default function OddUnits() {
  const [kindId, setKindId] = useState(KINDS[0].id)
  const kind = KINDS.find((k) => k.id === kindId)!
  const [text, setText] = useState(kind.first.value)
  const [unitId, setUnitId] = useState(kind.first.unit)
  const unit = kind.units.find((u) => u.id === unitId) ?? kind.units[0]
  const amount = Number(text.replace(/,/g, ''))
  const valid = text.trim() !== '' && Number.isFinite(amount) && amount > 0
  const base = amount * unit.size
  const list = kind.units
    .filter((u) => u.odd && u.id !== unit.id)
    .map((u) => ({ u, v: base / u.size }))
    .sort((a, b) => comfort(a.v) - comfort(b.v))
  const plain = kind.units.filter((u) => !u.odd && u.id !== unit.id && base / u.size >= 0.001 && base / u.size < 1e16)
  const amountText = unit.odd ? say(amount, unit) : `${amount.toLocaleString()} ${unit.name}`
  const news = valid ? kind.news(amountText, list.slice(0, 3).map(({ u, v }) => say(v, u))) : ''

  return (
    <div className="kit">
      <Tabs
        label="量什麼"
        value={kindId}
        options={KINDS.map((k) => ({ value: k.id, label: k.name, icon: k.icon }))}
        onChange={(id) => {
          const k = KINDS.find((x) => x.id === id)!
          setKindId(id)
          setText(k.first.value)
          setUnitId(k.first.unit)
        }}
      />
      <div className="ou-input">
        <label>
          數量
          <input inputMode="decimal" autoComplete="off" value={text} maxLength={18} onChange={(e) => setText(e.target.value)} />
        </label>
        <label>
          單位
          <select value={unit.id} onChange={(e) => setUnitId(e.target.value)}>
            <optgroup label="正常的單位">
              {kind.units.filter((u) => !u.odd).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </optgroup>
            <optgroup label="新聞在用的單位">
              {kind.units.filter((u) => u.odd).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.word}
                  {u.name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
      </div>
      {!valid ? (
        <p className="error">數量要填大於 0 的數字。</p>
      ) : (
        <>
          <section className="card ou-news">
            <span className="muted">新聞會這樣寫</span>
            <p>{news}</p>
            <CopyButton text={news} label="複製新聞稿" />
          </section>
          {plain.length > 0 && <p className="muted">正常來說是 {plain.map((u) => say(base / u.size, u)).join('，或 ')}。</p>}
          <ul className="ou-list">
            {list.map(({ u, v }) => (
              <li key={u.id}>
                <button
                  type="button"
                  title={`改用「${u.word}${u.name}」當單位`}
                  onClick={() => {
                    setText('1')
                    setUnitId(u.id)
                  }}
                >
                  <span className="ou-icon" aria-hidden="true">
                    {u.icon}
                  </span>
                  <strong>{readable(v)}</strong>
                  <span>
                    {u.word}
                    {u.name}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="muted kit-notes">點任何一格，就會改成用它當單位。球場、泳池和大安森林公園是真的尺寸，動物、食物和價錢取大概值，寫報告請用正常的單位。</p>
    </div>
  )
}
