import { useCallback, useEffect, useRef, useState } from 'react'
import { hiss, tone } from '../kit/audio'
import { Check, Chips, Fullscreen } from '../kit/ui'
import { isBool, isText, useStored } from '../kit/store'
import { now, useNow } from '../timer/clock'
import { CALLERS, type Caller } from './callers'
import './fake-call.css'

const DELAYS = [
  { value: '0', label: '馬上' },
  { value: '10', label: '10 秒後' },
  { value: '30', label: '30 秒後' },
  { value: '60', label: '1 分鐘後' },
  { value: '300', label: '5 分鐘後' },
  { value: '900', label: '15 分鐘後' },
] as const

type Phase = { step: 'waiting'; at: number } | { step: 'ringing' } | { step: 'talking'; since: number }

export default function FakeCall() {
  const [callerId, setCallerId] = useStored('tools:fake-call:caller', 'mom', isText)
  const preset = CALLERS.find((c) => c.id === callerId) ?? CALLERS[0]
  const [name, setName] = useStored('tools:fake-call:name', '', isText)
  const [delay, setDelay] = useStored<(typeof DELAYS)[number]['value']>('tools:fake-call:delay', '10', (v) => DELAYS.some((d) => d.value === v))
  const [custom, setCustom] = useStored('tools:fake-call:lines', '', isText)
  const [sound, setSound] = useStored('tools:fake-call:sound', true, isBool)
  const [hints, setHints] = useStored('tools:fake-call:hints', true, isBool)
  const [phase, setPhase] = useState<Phase | null>(null)

  const caller: Caller = {
    ...preset,
    name: name.trim() || preset.name,
    lines: custom.trim() ? custom.trim().split('\n').map((say) => ({ say })) : preset.lines,
  }

  function start() {
    // 先出一個聽不見的聲音：之後時間到了才響鈴，瀏覽器要現在就取得播放許可
    tone({ freq: 440, volume: 0.0002, release: 0.02 })
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.getVoices()
    setPhase(delay === '0' ? { step: 'ringing' } : { step: 'waiting', at: now() + Number(delay) * 1000 })
  }

  return (
    <div className="kit">
      <p>尷尬的聚餐、走不掉的推銷、開不完的會——設定好時間，手機放在桌上，等它「響」。</p>
      <section className="kit-col">
        <h2>誰打來</h2>
        <Chips label="來電的人" value={callerId} options={CALLERS.map((c) => ({ value: c.id, label: `${c.icon} ${c.name}` }))} onPick={setCallerId} />
        <label>
          畫面上顯示的名字
          <input value={name} maxLength={20} placeholder={preset.name} onChange={(e) => setName(e.target.value)} />
        </label>
      </section>
      <section className="kit-col">
        <h2>什麼時候打來</h2>
        <Chips label="多久之後" value={delay} options={DELAYS} onPick={setDelay} />
        <Check checked={sound} onChange={setSound} hint="關掉就只有震動（iPhone 的瀏覽器不支援震動）">
          鈴聲
        </Check>
        <Check checked={hints} onChange={setHints} hint="接起來之後，畫面下方小小地提示你可以回什麼">
          顯示我的台詞
        </Check>
        <details>
          <summary>自己寫對方要說的話</summary>
          <textarea
            value={custom}
            rows={4}
            maxLength={600}
            placeholder={preset.lines.map((l) => l.say).join('\n')}
            aria-label="對方的台詞，一行一句"
            onChange={(e) => setCustom(e.target.value)}
          />
          <p className="muted">一行一句，每句之間會停三秒讓你回話。留白就用預設的。</p>
        </details>
      </section>
      <div className="kit-actions">
        <button type="button" onClick={start}>
          {delay === '0' ? '現在就打來' : '開始等電話'}
        </button>
      </div>
      <p className="muted kit-notes">等待時會蓋上一個只有時鐘的黑畫面，螢幕不會自動關掉，也不要切到別的 App。接起來後用瀏覽器內建的語音說話，不會真的撥打電話。</p>
      {phase && <Call phase={phase} setPhase={setPhase} caller={caller} sound={sound} hints={hints} />}
    </div>
  )
}

function Call({
  phase,
  setPhase,
  caller,
  sound,
  hints,
}: {
  phase: Phase
  setPhase: (p: Phase | null) => void
  caller: Caller
  sound: boolean
  hints: boolean
}) {
  const t = useNow(true, 250)
  const close = useCallback(() => setPhase(null), [setPhase])
  const line = useScript(phase.step === 'talking', caller, close)
  const [muted, setMuted] = useState(false)
  const [speaker, setSpeaker] = useState(false)

  useEffect(() => {
    if (phase.step !== 'waiting') return
    const timer = setTimeout(() => setPhase({ step: 'ringing' }), Math.max(0, phase.at - now()))
    return () => clearTimeout(timer)
  }, [phase, setPhase])

  // 鈴聲：一組木琴音型，每兩秒一次；響 40 秒沒接就自己斷掉
  useEffect(() => {
    if (phase.step !== 'ringing') return
    const ring = () => {
      if (sound)
        [659, 784, 988, 784, 1175, 988, 784, 988].forEach((freq, i) => {
          tone({ freq, at: i * 0.14, release: 0.32, volume: 0.28, type: 'triangle' })
          tone({ freq: freq * 3.9, at: i * 0.14, release: 0.06, volume: 0.05 })
        })
      navigator.vibrate?.([700, 300, 700])
    }
    ring()
    const loop = setInterval(ring, 2000)
    const giveUp = setTimeout(close, 40_000)
    return () => {
      clearInterval(loop)
      clearTimeout(giveUp)
      navigator.vibrate?.(0)
    }
  }, [phase.step, sound, close])

  function hangUp() {
    hiss({ freq: 1200, release: 0.05, volume: 0.05 })
    close()
  }

  if (phase.step === 'waiting') {
    const time = new Date(t)
    return (
      <Fullscreen label="等電話中" className="call call-waiting" onClose={close}>
        <button type="button" className="kit-full-close" onClick={close}>
          ✕
        </button>
        <time>{time.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })}</time>
        <span>{time.toLocaleDateString('zh-TW', { month: 'long', day: 'numeric', weekday: 'long' })}</span>
      </Fullscreen>
    )
  }

  const seconds = phase.step === 'talking' ? Math.max(0, Math.floor((t - phase.since) / 1000)) : 0
  return (
    <Fullscreen label={`${caller.name}來電`} className={`call call-${phase.step}`} onClose={close}>
      <header>
        <strong>{caller.name}</strong>
        <span>{phase.step === 'ringing' ? caller.label : `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`}</span>
      </header>
      <div className="call-avatar" aria-hidden="true">
        {caller.icon}
      </div>
      {phase.step === 'talking' && (
        <p className="call-line" role="status">
          {hints && line?.reply && <small>你可以說：{line.reply}</small>}
        </p>
      )}
      {phase.step === 'ringing' ? (
        <div className="call-buttons">
          <button type="button" className="no" onClick={hangUp}>
            <Handset down />
            <small>拒接</small>
          </button>
          <button type="button" className="yes" onClick={() => setPhase({ step: 'talking', since: now() })}>
            <Handset />
            <small>接聽</small>
          </button>
        </div>
      ) : (
        <div className="call-buttons">
          <button type="button" className="aux" aria-pressed={muted} onClick={() => setMuted(!muted)}>
            <span aria-hidden="true">🎙️</span>
            <small>靜音</small>
          </button>
          <button type="button" className="no" onClick={hangUp}>
            <Handset down />
            <small>掛斷</small>
          </button>
          <button type="button" className="aux" aria-pressed={speaker} onClick={() => setSpeaker(!speaker)}>
            <span aria-hidden="true">🔊</span>
            <small>擴音</small>
          </button>
        </div>
      )}
    </Fullscreen>
  )
}

/** 接起來之後一句一句說，說完停一下讓你回話；全部講完就掛斷 */
function useScript(active: boolean, caller: Caller, onEnd: () => void) {
  const [index, setIndex] = useState(-1)
  // 說話的過程中畫面會一直重畫，台詞和掛斷的動作用接起來那一刻的
  const latest = useRef({ caller, onEnd })
  useEffect(() => {
    latest.current = { caller, onEnd }
  })
  useEffect(() => {
    if (!active) return
    const { caller } = latest.current
    let timer: ReturnType<typeof setTimeout>
    let stopped = false
    const step = (i: number) => {
      if (stopped) return
      const line = caller.lines[i]
      if (!line) {
        latest.current.onEnd()
        return
      }
      setIndex(i)
      const next = () => {
        clearTimeout(timer)
        timer = setTimeout(() => step(i + 1), line.wait ?? 3000)
      }
      // 沒有語音功能，或語音卡住沒回報結束時，照字數估一個時間
      timer = setTimeout(next, 1500 + line.say.length * 260)
      if (typeof speechSynthesis === 'undefined') return
      const voice = speechSynthesis.getVoices().find((v) => v.lang.replace('_', '-') === 'zh-TW') ?? speechSynthesis.getVoices().find((v) => v.lang.startsWith('zh'))
      const u = new SpeechSynthesisUtterance(line.say)
      u.lang = 'zh-TW'
      if (voice) u.voice = voice
      u.pitch = caller.pitch ?? 1
      u.rate = caller.rate ?? 1.05
      u.onend = next
      speechSynthesis.speak(u)
    }
    timer = setTimeout(() => step(0), 900)
    return () => {
      stopped = true
      clearTimeout(timer)
      if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel()
    }
  }, [active])
  return active ? caller.lines[index] : undefined
}

const Handset = ({ down = false }: { down?: boolean }) => (
  <svg viewBox="0 0 24 24" width="30" height="30" fill="currentColor" aria-hidden="true" style={{ rotate: down ? '135deg' : undefined }}>
    <path d="M6.6 10.8a15 15 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1.02z" />
  </svg>
)
