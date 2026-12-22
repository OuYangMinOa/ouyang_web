import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import { tone } from '../kit/audio'
import { Chips, CopyButton, Stats } from '../kit/ui'
import { MOON_AT, MOONS, newGame, PALETTE, play, ROACH_AT, RULES, sizeOf } from './rules'
import './password-hell.css'

const start = () => newGame(Date.now())

export default function PasswordHell() {
  const [game, dispatch] = useReducer(play, undefined, start)
  const [sure, setSure] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  /** 注音選字選到一半時，不能去改輸入框 */
  const composing = useRef(false)
  const caret = useRef(0)
  const { pw, world, level, done } = game
  const over = done !== null

  useEffect(() => {
    if (over) return
    const timer = setInterval(() => dispatch({ type: 'tick', at: Date.now(), hold: composing.current }), 1000)
    return () => clearInterval(timer)
  }, [over])

  // 蟑螂跑進來時，游標留在原本的地方
  useLayoutEffect(() => {
    const el = box.current
    if (!el || document.activeElement !== el || composing.current) return
    const at = Math.min(caret.current, el.value.length)
    if (el.selectionStart !== at && el.selectionStart === el.selectionEnd) el.setSelectionRange(at, at)
  }, [pw])
  useEffect(() => {
    if (level > 1) tone({ freq: 440 * 1.06 ** Math.min(level, 16), release: 0.25, volume: 0.1, type: 'triangle' })
  }, [level])

  const write = (text: string) => dispatch({ type: 'write', pw: text, at: Date.now() })
  const add = (text: string) => {
    caret.current = pw.length + text.length
    write(pw + text)
    box.current?.focus()
  }
  const list = RULES.slice(0, level).map((r, i) => ({ ...r, no: i + 1, pass: r.ok(pw, world) }))
  const seconds = Math.round((done ?? 0) / 1000)

  if (over && sure)
    return (
      <div className="kit">
        <section className="card pwh-done">
          <span aria-hidden="true">🎉</span>
          <h2>密碼設定完成</h2>
          <p className="kit-out">{pw}</p>
          <p>請牢記這組密碼。下次登入時，系統會請你按「忘記密碼」。</p>
          <Stats
            items={[
              { label: '花了', value: `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒` },
              { label: '長度', value: `${sizeOf(pw)} 個字` },
              { label: '抓到蟑螂', value: `${game.killed} 隻` },
            ]}
          />
          <div className="kit-actions">
            <CopyButton className="" label="複製成績" text={`我在密碼地獄花了 ${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒，設定好這組密碼：\n${pw}`} />
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setSure(false)
                dispatch({ type: 'reset', at: Date.now() })
              }}
            >
              密碼過期了，換一組
            </button>
          </div>
        </section>
      </div>
    )

  return (
    <div className="kit">
      <label className="pwh-field">
        請設定密碼
        <textarea
          ref={box}
          rows={3}
          value={pw}
          readOnly={over}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="none"
          onCompositionStart={() => (composing.current = true)}
          onCompositionEnd={() => (composing.current = false)}
          onSelect={(e) => (caret.current = e.currentTarget.selectionStart)}
          onChange={(e) => {
            caret.current = e.target.selectionStart
            write(e.target.value)
          }}
        />
        <span className="muted">{sizeOf(pw)} 個字</span>
      </label>
      {over ? (
        <Again pw={pw} onDone={() => setSure(true)} />
      ) : (
        <>
          {level >= MOON_AT && <Chips label="月亮" options={MOONS.map((m) => ({ value: m, label: m }))} onPick={add} />}
          {level >= ROACH_AT && <Chips label="可能有用的東西" options={PALETTE.map((m) => ({ value: m, label: m }))} onPick={add} />}
        </>
      )}
      <ol className="pwh-rules" aria-live="polite">
        {list
          .sort((a, b) => Number(a.pass) - Number(b.pass) || b.no - a.no)
          .map((r) => (
            <li key={r.id} className={r.pass ? 'pass' : ''}>
              <span className="pwh-mark" aria-hidden="true">
                {r.pass ? '✓' : '✗'}
              </span>
              <div>
                <strong>規則 {r.no}</strong>
                <p>{r.text(world)}</p>
                {!r.pass && r.now && pw && <span className="muted">{r.now(pw, world)}</span>}
              </div>
            </li>
          ))}
      </ol>
      <p className="muted kit-notes">
        已經出現 {level}／{RULES.length} 條規則。這裡打的字不會存起來，也不會送出去，但是請不要真的拿去當密碼。
      </p>
    </div>
  )
}

/** 最後一關：再打一次。打幾個字就會放過你 */
function Again({ pw, onDone }: { pw: string; onDone: () => void }) {
  const [text, setText] = useState('')
  const [pasted, setPasted] = useState(false)
  const mercy = text.length >= 4
  return (
    <section className="card pwh-again">
      <label>
        請再輸入一次密碼確認
        <input value={text} autoComplete="off" onPaste={(e) => (e.preventDefault(), setPasted(true))} onChange={(e) => setText(e.target.value)} />
      </label>
      <p role="status">{mercy ? '好了好了，看得出來你很努力。' : pasted ? '不可以貼上，要一個字一個字打。' : `總共 ${sizeOf(pw)} 個字，請慢慢來。`}</p>
      {mercy && (
        <button type="button" onClick={onDone}>
          謝謝，完成
        </button>
      )}
    </section>
  )
}
