import { useRef, useState } from 'react'
import { INFO, newId, type Brand, type Line } from './brands'
import { shrink } from './shrink'

/** 一句一句改：誰說的、說什麼、附圖、想了多久。only：只有 AI 的回覆，不能換人（先寫好回覆用） */
export function Script({ lines, brand, only, onChange }: { lines: Line[]; brand: Brand; only?: 'ai'; onChange: (lines: Line[]) => void }) {
  const edit = (id: string, patch: Partial<Line>) => onChange(lines.map((l) => (l.id === id ? { ...l, ...patch } : l)))
  const move = (at: number, by: -1 | 1) => {
    const next = [...lines]
    ;[next[at], next[at + by]] = [next[at + by], next[at]]
    onChange(next)
  }
  const add = (who: Line['who']) => onChange([...lines, { id: newId(), who, text: '' }])
  const next: Line['who'] = only ?? (lines.at(-1)?.who === 'me' ? 'ai' : 'me')
  return (
    <div className="fai-lines">
      {lines.length > 0 && (
        <ol>
          {lines.map((line, i) => (
            <Row
              key={line.id}
              line={line}
              label={only ? `第 ${i + 1} 句` : line.who === 'me' ? '我' : INFO[brand].name}
              name={INFO[brand].name}
              onEdit={(patch) => edit(line.id, patch)}
              onSwap={only ? undefined : () => edit(line.id, { who: line.who === 'me' ? 'ai' : 'me' })}
              onUp={i > 0 ? () => move(i, -1) : undefined}
              onDown={i < lines.length - 1 ? () => move(i, 1) : undefined}
              onRemove={() => onChange(lines.filter((l) => l.id !== line.id))}
            />
          ))}
        </ol>
      )}
      <button type="button" className="secondary" onClick={() => add(next)}>
        ＋ 加一句{!only && (next === 'me' ? '我說的' : ` ${INFO[brand].name} 說的`)}
      </button>
    </div>
  )
}

function Row({
  line,
  label,
  name,
  onEdit,
  onSwap,
  onUp,
  onDown,
  onRemove,
}: {
  line: Line
  label: string
  name: string
  onEdit: (patch: Partial<Line>) => void
  onSwap?: () => void
  onUp?: () => void
  onDown?: () => void
  onRemove: () => void
}) {
  const file = useRef<HTMLInputElement>(null)
  const [failed, setFailed] = useState(false)
  const ai = line.who === 'ai'
  // 有填過的一開始就打開，之後給使用者自己開關
  const [thinking] = useState(!!(line.took || line.thought))
  return (
    <li className={ai ? 'ai' : ''}>
      <div className="fai-line-head">
        {onSwap ? (
          <button type="button" className="fai-who" title={`改成${ai ? '我' : ` ${name} `}說的`} onClick={onSwap}>
            {label} ⇄
          </button>
        ) : (
          <span className="fai-who">{label}</span>
        )}
        <span className="fai-line-tools">
          <button type="button" className="secondary" aria-label="往上移" disabled={!onUp} onClick={onUp}>
            ↑
          </button>
          <button type="button" className="secondary" aria-label="往下移" disabled={!onDown} onClick={onDown}>
            ↓
          </button>
          <button type="button" className="secondary" aria-label="刪掉這句" onClick={onRemove}>
            ✕
          </button>
        </span>
      </div>
      <textarea
        value={line.text}
        rows={Math.min(10, Math.max(2, line.text.split('\n').length))}
        maxLength={8000}
        aria-label={`${label}說的話`}
        placeholder={ai ? `${name} 要說什麼` : '你要問什麼'}
        onChange={(e) => onEdit({ text: e.target.value })}
      />
      <div className="fai-line-more">
        {line.pic ? (
          <span className="fai-pic">
            <img src={line.pic} alt="附的圖片" />
            <button type="button" className="secondary" onClick={() => onEdit({ pic: undefined })}>
              拿掉圖片
            </button>
          </span>
        ) : (
          <button type="button" className="secondary" onClick={() => file.current?.click()}>
            附圖片
          </button>
        )}
        <input
          ref={file}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            setFailed(false)
            if (f)
              shrink(f).then(
                (pic) => onEdit({ pic }),
                () => setFailed(true),
              )
          }}
        />
        {failed && <span className="error">這張圖片打不開</span>}
      </div>
      {ai && (
        <details className="fai-think" open={thinking}>
          <summary>思考過程</summary>
          <div>
            <label>
              想了多久
              <input value={line.took ?? ''} maxLength={20} placeholder="例如：3 天" onChange={(e) => onEdit({ took: e.target.value })} />
            </label>
            <label>
              想了什麼
              <textarea
                value={line.thought ?? ''}
                rows={2}
                maxLength={2000}
                placeholder="會先跑一遍再回答"
                onChange={(e) => onEdit({ thought: e.target.value })}
              />
            </label>
          </div>
        </details>
      )}
    </li>
  )
}
