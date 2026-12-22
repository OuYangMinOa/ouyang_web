import { useMemo, useState } from 'react'
import { useLocation } from 'react-router'
import { annotate, keysOf, useZhuyin, type Zhuyin } from '../kit/zhuyin'
import { Chips, CopyButton } from '../kit/ui'
import { confidence, decodeKeys, keysToSymbols, symbolsToKeys, type Piece } from './decode'
import './zhuyin-rescue.css'

const IDEAS = ['今天晚餐吃什麼', '老闆在你後面', '我忘記切換輸入法了', '快點下班', '珍珠奶茶半糖少冰']

/** 從大廳的搜尋帶過來的字 */
const carried = (state: unknown) => (typeof state === 'object' && state && 'text' in state && typeof state.text === 'string' ? state.text.slice(0, 600) : '')

export default function ZhuyinRescue() {
  const { data, error } = useZhuyin()
  const { state } = useLocation()
  const [text, setText] = useState(() => carried(state))

  if (error) return <p className="error">{error}</p>
  return (
    <div className="kit">
      <label>
        把打錯的那串貼在這裡
        <textarea rows={3} maxLength={600} value={text} spellCheck={false} autoCapitalize="none" autoCorrect="off" placeholder="su3cl3" onChange={(e) => setText(e.target.value)} />
      </label>
      {data ? (
        <>
          <Chips
            label="試試看"
            options={[
              { value: 'su3cl3', label: 'su3cl3' },
              ...IDEAS.map((v) => {
                const keys = toKeys(data, v)
                return { value: keys, label: `${keys.slice(0, 14)}…` }
              }),
              { value: 'ㄘㄍㄠㄠㄟ', label: 'ㄘㄍㄠㄠㄟ' },
            ]}
            onPick={setText}
          />
          {text.trim() && <Results z={data} text={text} />}
        </>
      ) : (
        <p className="muted">字庫載入中…</p>
      )}
      <p className="muted kit-notes">支援標準（大千式）注音鍵盤，也就是 Windows 和手機預設的那一種。全部在你的瀏覽器裡算，打錯的內容不會傳出去。字庫來自小麥注音。</p>
    </div>
  )
}

const toKeys = (z: Zhuyin, text: string) =>
  annotate(z, text)
    .map((m) => (m.sound ? keysOf(m.sound) : m.ch))
    .join('')
    .trimEnd()

function Results({ z, text }: { z: Zhuyin; text: string }) {
  const symbols = /[ㄅ-ㄦ]/.test(text)
  const chinese = /[\u4e00-\u9fff]/.test(text)
  const pieces = useMemo(() => decodeKeys(z, symbols ? symbolsToKeys(text) : text), [z, text, symbols])
  const sure = confidence(pieces)
  const english = symbols ? symbolsToKeys(text) : ''

  return (
    <div className="rescue-results">
      {!chinese && sure > 0.55 && <Fixed key={text} pieces={pieces} />}
      {symbols && (
        <section className="card">
          <h2>也許你想打英文</h2>
          <p className="rescue-big">{english}</p>
          <CopyButton text={english} />
        </section>
      )}
      {chinese && (
        <section className="card">
          <h2>忘記切輸入法的話，會變成</h2>
          <p className="rescue-big code">{toKeys(z, text)}</p>
          <div className="kit-actions">
            <CopyButton text={toKeys(z, text)} />
          </div>
          <p className="muted">傳給朋友，看他是不是也得來這裡一趟。</p>
        </section>
      )}
      {!chinese && !symbols && sure <= 0.55 && <p className="muted">這串看起來不像注音打出來的，可能本來就是英文（或是貓走過鍵盤）。</p>}
    </div>
  )
}

/** 翻好的句子：每個詞都可以點開換同音的 */
function Fixed({ pieces }: { pieces: Piece[] }) {
  const [picks, setPicks] = useState<Record<number, string>>({})
  const [open, setOpen] = useState<number | null>(null)
  const result = pieces.map((p, i) => picks[i] ?? p.text).join('')
  const current = open === null ? null : pieces[open]
  return (
    <section className="card">
      <h2>你要說的是</h2>
      <p className="rescue-line">
        {pieces.map((p, i) =>
          p.kind === 'raw' ? (
            <span key={i} className="rescue-raw">
              {p.text}
            </span>
          ) : (
            <button key={i} type="button" className={open === i ? 'active' : ''} aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
              <strong>{picks[i] ?? p.text}</strong>
              <small>{keysToSymbols(p.keys)}</small>
              <code>{p.keys.replace(/ /g, '␣')}</code>
            </button>
          ),
        )}
      </p>
      {current?.kind === 'word' && open !== null && (
        <div className="rescue-options">
          {current.options.length > 1 ? (
            <Chips label="同音的字詞" value={picks[open] ?? current.text} options={current.options.slice(0, 24).map((o) => ({ value: o, label: o }))} onPick={(o) => setPicks({ ...picks, [open]: o })} />
          ) : (
            <span className="muted">「{current.text}」沒有其他同音的詞。</span>
          )}
        </div>
      )}
      <div className="kit-actions">
        <CopyButton text={result} className="" />
      </div>
      <p className="muted">不對的話，點那個詞可以換成同音的。</p>
    </section>
  )
}
