import { useState } from 'react'
import { Range } from '../image-kit/controls'
import { createRng, freshSeed } from '../kit/random'
import { Chips, CopyButton } from '../kit/ui'
import { GROUPS, zalgo } from './styles'
import './fancy-text.css'

const IDEAS = ['今天也要加油', '不想上班', 'Hello World 2027', '生日快樂', 'LOVE 台灣']

export default function FancyText() {
  const [text, setText] = useState(IDEAS[0])
  const [amount, setAmount] = useState(8)
  const [seed, setSeed] = useState(3)
  const latin = /[A-Za-z0-9]/.test(text)
  const cursed = zalgo(text, amount, createRng(seed).next)

  return (
    <div className="kit">
      <label>
        文字
        <textarea rows={2} maxLength={120} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <Chips label="例子" value={text} options={IDEAS.map((v) => ({ value: v, label: v }))} onPick={setText} />
      {text.trim() && (
        <>
          <section>
            <h2>克蘇魯</h2>
            <p className="fancy-cursed">{cursed}</p>
            <Range label="詛咒程度" value={amount} min={1} max={24} onChange={setAmount} />
            <div className="kit-actions">
              <CopyButton text={cursed} className="" />
              <button type="button" className="secondary" onClick={() => setSeed(freshSeed())}>
                再召喚一次
              </button>
            </div>
          </section>
          {GROUPS.map((g) => {
            const list = g.list.filter((s) => latin || !s.latin)
            if (list.length === 0) return <p key={g.name} className="muted">輸入英文或數字，還會多出十幾種字體。</p>
            return (
              <section key={g.name}>
                <h2>{g.name}</h2>
                <ul className="fancy-list">
                  {list.map((s) => {
                    const out = s.make(text)
                    return (
                      <li key={s.name}>
                        <span className="muted">{s.name}</span>
                        {s.look ? (
                          <p>
                            <span className={`fancy-${s.look}`}>{text}</span>
                          </p>
                        ) : (
                          <p>{out}</p>
                        )}
                        <CopyButton text={out} />
                      </li>
                    )
                  })}
                </ul>
              </section>
            )
          })}
        </>
      )}
      <p className="muted kit-notes">都是普通的文字，可以貼在暱稱、留言、簽名檔裡。螢幕報讀軟體會念不出來，重要的內容請還是用正常的字。</p>
    </div>
  )
}
