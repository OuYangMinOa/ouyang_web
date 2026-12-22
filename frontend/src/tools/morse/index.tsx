import { useEffect, useRef, useState } from 'react'
import { downloadBlob } from '../image-kit/files'
import { Range } from '../image-kit/controls'
import { audio, toWav } from '../kit/audio'
import { isCount, useStored } from '../kit/store'
import { Check, Chips, CopyButton, Fullscreen, Tabs } from '../kit/ui'
import { beats, decode, encode, fromDigits, isMorse, loadTelegraph, toMorse, type Part } from './code'
import './morse.css'

const TABS = [
  { value: 'send', label: '發報', icon: '📡' },
  { value: 'read', label: '譯電', icon: '🔎' },
  { value: 'key', label: '自己敲', icon: '👇' },
] as const
type Tab = (typeof TABS)[number]['value']
const IDEAS = ['SOS', 'I LOVE YOU', '你好', '速回', '老闆來了']

export default function Morse() {
  const [tab, setTab] = useState<Tab>('send')
  const [book, setBook] = useState<string | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let gone = false
    loadTelegraph().then(
      (b) => !gone && setBook(b),
      (e: Error) => !gone && setError(e.message),
    )
    return () => {
      gone = true
    }
  }, [])
  if (error) return <p className="error">{error}</p>
  return (
    <div className="kit">
      <Tabs label="做什麼" value={tab} options={TABS} onChange={setTab} />
      {book === null ? <p className="muted">電碼本載入中…</p> : tab === 'send' ? <Send book={book} /> : tab === 'read' ? <Read book={book} /> : <Key book={book} />}
      <p className="muted kit-notes">
        中文字沒有自己的摩斯密碼，以前打電報是先查《電碼本》把每個字換成四個數字，再一個一個敲出去，收的人再查回來。這裡用的是台灣的中文電碼（Unicode Unihan 資料）。
      </p>
    </div>
  )
}

/** 1.2 秒除以每分鐘幾個字，就是一個「點」的長度 */
const unitOf = (wpm: number) => 1.2 / wpm

function Send({ book }: { book: string }) {
  const [text, setText] = useState(IDEAS[0])
  const [wpm, setWpm] = useStored('tools:morse:wpm', 13, (v) => isCount(v) && v >= 5 && v <= 30)
  const [pitch, setPitch] = useStored('tools:morse:pitch', 620, (v) => isCount(v) && v >= 300 && v <= 1000)
  const [vibrate, setVibrate] = useState(false)
  const [playing, setPlaying] = useState<{ part: number; on: boolean } | null>(null)
  const [lamp, setLamp] = useState(false)
  const stop = useRef<(() => void) | null>(null)
  const parts = encode(text, book)
  const morse = toMorse(parts)
  const seconds = beats(parts).reduce((n, b) => n + b.units, 0) * unitOf(wpm)

  useEffect(() => () => stop.current?.(), [])

  function play(repeat = false) {
    stop.current?.()
    const a = audio()
    const list = beats(parts)
    if (list.length === 0) return
    const unit = unitOf(wpm)
    const gain = a?.ctx.createGain()
    const osc = a?.ctx.createOscillator()
    const start = (a?.ctx.currentTime ?? 0) + 0.12
    if (a && gain && osc) {
      osc.frequency.value = pitch
      gain.gain.value = 0
      let at = start
      for (const b of list) {
        // 頭尾各留 4 毫秒漸強漸弱，才不會有「啪」的雜音
        if (b.on) {
          gain.gain.setTargetAtTime(0.35, at, 0.004)
          gain.gain.setTargetAtTime(0, at + b.units * unit, 0.004)
        }
        at += b.units * unit
      }
      osc.connect(gain).connect(a.out)
      osc.start()
    }
    if (vibrate) navigator.vibrate?.(list.map((b) => Math.round(b.units * unit * 1000)))
    let timer = 0
    let i = 0
    const began = performance.now() + 120
    let due = 0
    const step = () => {
      if (i >= list.length) {
        if (repeat) play(true)
        else stop.current?.()
        return
      }
      setPlaying({ part: list[i].part, on: list[i].on })
      due += list[i].units * unit * 1000
      i++
      timer = window.setTimeout(step, Math.max(0, began + due - performance.now()))
    }
    timer = window.setTimeout(step, 120)
    stop.current = () => {
      clearTimeout(timer)
      try {
        osc?.stop()
      } catch {
        // 還沒開始就停
      }
      navigator.vibrate?.(0)
      setPlaying(null)
      stop.current = null
    }
  }

  async function download() {
    const rate = 22050
    const unit = unitOf(wpm)
    const c = new OfflineAudioContext(1, Math.ceil((seconds + 0.4) * rate), rate)
    const osc = c.createOscillator()
    const gain = c.createGain()
    osc.frequency.value = pitch
    gain.gain.value = 0
    let at = 0.1
    for (const b of beats(parts)) {
      if (b.on) {
        gain.gain.setTargetAtTime(0.6, at, 0.004)
        gain.gain.setTargetAtTime(0, at + b.units * unit, 0.004)
      }
      at += b.units * unit
    }
    osc.connect(gain).connect(c.destination)
    osc.start()
    downloadBlob(toWav(await c.startRendering()), '電報.wav')
  }

  return (
    <>
      <label>
        電文
        <textarea rows={2} maxLength={200} value={text} onChange={(e) => (stop.current?.(), setText(e.target.value))} />
      </label>
      <Chips label="例子" value={text} options={IDEAS.map((v) => ({ value: v, label: v }))} onPick={(v) => (stop.current?.(), setText(v))} />
      {parts.length > 0 && (
        <>
          <Tape parts={parts} current={playing?.part ?? -1} />
          <div className="kit-actions">
            {playing && !lamp ? (
              <button type="button" className="danger" onClick={() => stop.current?.()}>
                停止
              </button>
            ) : (
              <button type="button" onClick={() => play()}>
                ▶ 滴滴答答（{seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)} 秒）
              </button>
            )}
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setLamp(true)
                play(true)
              }}
            >
              🔦 用螢幕打燈號
            </button>
            <CopyButton text={morse} label="複製密碼" />
            <button type="button" className="secondary" onClick={() => void download()}>
              下載聲音
            </button>
          </div>
          <div className="kit-split even">
            <Range label="速度" value={wpm} min={5} max={30} onChange={setWpm} display={`每分鐘 ${wpm} 個字`} />
            <Range label="音高" value={pitch} min={300} max={1000} step={10} onChange={setPitch} display={`${pitch} Hz`} />
          </div>
          {'vibrate' in navigator && (
            <Check checked={vibrate} onChange={setVibrate} hint="手機才有感覺">
              一起震動
            </Check>
          )}
        </>
      )}
      {lamp && (
        <Fullscreen
          label="燈號"
          className="morse-lamp"
          onClose={() => {
            stop.current?.()
            setLamp(false)
          }}
        >
          <div className={playing?.on ? 'morse-light on' : 'morse-light'}>
            <span>{parts[playing?.part ?? 0]?.ch}</span>
          </div>
        </Fullscreen>
      )}
    </>
  )
}

/** 電報紙帶：每個字一格，下面是點和線 */
function Tape({ parts, current }: { parts: Part[]; current: number }) {
  return (
    <ol className="morse-tape">
      {parts.map((p, i) =>
        p.codes.length === 0 ? (
          <li key={i} className="gap" aria-label="空格" />
        ) : (
          <li key={i} className={i === current ? 'now' : ''}>
            <strong>{p.ch}</strong>
            {p.digits && <small>{p.digits}</small>}
            {p.codes.map((c, k) => (
              <span key={k} className="morse-marks" aria-label={c}>
                {[...c].map((x, j) => (
                  <i key={j} className={x === '.' ? 'dot' : 'dash'} />
                ))}
              </span>
            ))}
          </li>
        ),
      )}
    </ol>
  )
}

function Read({ book }: { book: string }) {
  const [text, setText] = useState('')
  const ok = isMorse(text)
  const out = ok ? decode(text, book) : null
  const digits = /^[\d\s]+$/.test(text.trim()) ? fromDigits(text.replace(/\s/g, ''), book) : null
  return (
    <>
      <label>
        點和線，或是四個一組的電碼數字
        <textarea rows={4} maxLength={5000} value={text} spellCheck={false} placeholder=".... . .-.. .-.. ---" onChange={(e) => setText(e.target.value)} />
      </label>
      <Chips
        label="範例"
        options={[
          { value: '.... . .-.. .-.. --- / .-- --- .-. .-.. -..', label: '.... . .-.. .-.. ---' },
          { value: toMorse(encode('今晚吃火鍋', book)), label: '一封中文電報' },
          { value: encode('平安到達', book).map((p) => p.digits).join(' '), label: '一串數字' },
        ]}
        onPick={setText}
      />
      {out && (
        <section className="card morse-result">
          <strong>{out.chinese ?? out.letters}</strong>
          {out.chinese && <p className="muted">電碼：{out.letters}</p>}
          <CopyButton text={out.chinese ?? out.letters} />
        </section>
      )}
      {digits && (
        <section className="card morse-result">
          <strong>{digits}</strong>
          <CopyButton text={digits} />
        </section>
      )}
      {text.trim() && !out && !digits && <p className="muted">看不懂。點用 . 或 ·，線用 - 或 —，字母之間空一格，單字之間用 / 隔開。</p>}
    </>
  )
}

/** 電報鍵：按住出聲，照自己敲的快慢猜出點和線 */
function Key({ book }: { book: string }) {
  const [marks, setMarks] = useState('')
  const [down, setDown] = useState(false)
  const [guide, setGuide] = useState(true)
  const held = useRef<{ at: number; stop: () => void } | null>(null)
  const unit = useRef(120)
  const idle = useRef(0)

  function press(now: number) {
    if (held.current) return
    clearTimeout(idle.current)
    const a = audio()
    let stop = () => {}
    if (a) {
      const osc = a.ctx.createOscillator()
      const gain = a.ctx.createGain()
      osc.frequency.value = 620
      gain.gain.value = 0
      gain.gain.setTargetAtTime(0.35, a.ctx.currentTime, 0.004)
      osc.connect(gain).connect(a.out)
      osc.start()
      stop = () => {
        gain.gain.setTargetAtTime(0, a.ctx.currentTime, 0.006)
        osc.stop(a.ctx.currentTime + 0.06)
      }
    }
    held.current = { at: now, stop }
    setDown(true)
  }
  function release(now: number) {
    const h = held.current
    if (!h) return
    h.stop()
    held.current = null
    setDown(false)
    const ms = now - h.at
    const dot = ms < unit.current * 2
    // 慢慢跟上使用者的速度
    unit.current = Math.min(260, Math.max(60, unit.current * 0.75 + (dot ? ms : ms / 3) * 0.25))
    setMarks((m) => m + (dot ? '.' : '-'))
    const gap = Math.max(260, unit.current * 3)
    idle.current = window.setTimeout(() => {
      setMarks((m) => m + ' ')
      idle.current = window.setTimeout(() => setMarks((m) => m + '/ '), Math.max(700, unit.current * 6))
    }, gap)
  }

  const act = useRef({ press, release })
  useEffect(() => {
    act.current = { press, release }
  })
  useEffect(() => {
    const typing = (e: KeyboardEvent) => e.code !== 'Space' || (e.target instanceof HTMLElement && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName))
    const onDown = (e: KeyboardEvent) => {
      if (typing(e)) return
      e.preventDefault()
      if (!e.repeat) act.current.press(e.timeStamp)
    }
    const onUp = (e: KeyboardEvent) => {
      if (typing(e)) return
      e.preventDefault()
      act.current.release(e.timeStamp)
    }
    window.addEventListener('keydown', onDown)
    window.addEventListener('keyup', onUp)
    return () => {
      window.removeEventListener('keydown', onDown)
      window.removeEventListener('keyup', onUp)
      clearTimeout(idle.current)
      held.current?.stop()
    }
  }, [])

  const out = marks.trim().replace(/[/\s]+$/, '') ? decode(marks.trim().replace(/[/\s]+$/, ''), book) : null
  return (
    <>
      <div className="morse-desk">
        <p className="morse-heard" aria-live="polite">
          {out ? (out.chinese ?? out.letters) : '……'}
        </p>
        <p className="morse-raw">{marks.replaceAll('.', '·').replaceAll('-', '−') || '按住下面的電報鍵，短的是點、長的是線'}</p>
        <button
          type="button"
          className={down ? 'morse-key down' : 'morse-key'}
          aria-label="電報鍵"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            press(e.timeStamp)
          }}
          onPointerUp={(e) => release(e.timeStamp)}
          onPointerCancel={(e) => release(e.timeStamp)}
          onContextMenu={(e) => e.preventDefault()}
        />
        <p className="muted">也可以按空白鍵</p>
      </div>
      <div className="kit-actions">
        <button type="button" className="secondary" disabled={!marks} onClick={() => setMarks('')}>
          重來
        </button>
        <button type="button" className="secondary" disabled={!marks} onClick={() => setMarks(marks.trimEnd().replace(/\/$/, '').trimEnd().replace(/[.-]+$/, ''))}>
          刪掉上一個字
        </button>
      </div>
      <Check checked={guide} onChange={setGuide}>
        顯示對照表
      </Check>
      {guide && (
        <ul className="morse-guide">
          {'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('').map((c) => (
            <li key={c}>
              <strong>{c}</strong>
              <span className="morse-marks">
                {encode(c, '')[0].codes[0].split('').map((x, j) => (
                  <i key={j} className={x === '.' ? 'dot' : 'dash'} />
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
