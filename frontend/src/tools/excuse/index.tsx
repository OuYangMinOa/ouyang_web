import { useMemo, useState } from 'react'
import { Range } from '../image-kit/controls'
import { Chips, CopyButton } from '../kit/ui'
import { freshSeed } from '../kit/random'
import { makeExcuse, OCCASIONS, WILD_LABELS } from './content'
import './excuse.css'

export default function Excuse() {
  const [id, setId] = useState(OCCASIONS[0].id)
  const [wild, setWild] = useState(3)
  const [seed, setSeed] = useState(freshSeed)
  const occasion = OCCASIONS.find((o) => o.id === id)!
  const excuse = useMemo(() => makeExcuse(occasion, wild, seed), [occasion, wild, seed])

  return (
    <div className="kit">
      <Chips label="場合" value={id} options={OCCASIONS.map((o) => ({ value: o.id, label: `${o.icon} ${o.name}` }))} onPick={setId} />
      <Range label="離譜程度" value={wild} min={1} max={5} step={1} display={WILD_LABELS[wild]} onChange={setWild} />

      {/* key 讓每次換藉口都重新跑一次「對方正在輸入」的動畫 */}
      <section className="excuse-chat card" key={`${id}${wild}${seed}`} aria-live="polite">
        <span className="muted excuse-to">傳給：{occasion.to}</span>
        <p className="excuse-me">{excuse.text}</p>
        <p className="excuse-them">{excuse.reply}</p>
      </section>

      <div className="excuse-trust">
        <span>可信度</span>
        <span className="excuse-bar">
          <span style={{ width: `${excuse.trust}%` }} />
        </span>
        <strong>{excuse.trust}%</strong>
      </div>

      <div className="kit-actions">
        <button type="button" onClick={() => setSeed(freshSeed())}>
          換一個
        </button>
        <CopyButton text={excuse.text} label="複製藉口" />
      </div>
      <p className="muted kit-notes">對方的回覆也是編的。離譜程度四以上建議只對好朋友使用，用在主管身上造成的損失恕不負責。</p>
    </div>
  )
}
