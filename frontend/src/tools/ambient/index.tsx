import { useEffect, useRef, useState } from 'react'
import { audio } from '../kit/audio'
import { Chips } from '../kit/ui'
import { useStored } from '../kit/store'
import { Range } from '../image-kit/controls'
import { formatCountdown, now, useNow } from '../timer/clock'
import { PRESETS, SOUNDS } from './sounds'
import './ambient.css'

/** 每種聲音的音量 0～100；0 是關掉 */
type Mix = Record<string, number>
const isMix = (v: unknown): v is Mix => typeof v === 'object' && v !== null && Object.values(v).every((n) => typeof n === 'number' && n >= 0 && n <= 100)

const SLEEP = [
  { value: '0', label: '不停' },
  { value: '15', label: '15 分' },
  { value: '30', label: '30 分' },
  { value: '60', label: '60 分' },
] as const
/** 時間到之前這麼久開始慢慢變小聲 */
const FADE = 60_000

type Voice = { gain: GainNode; stop: () => void }

export default function Ambient() {
  const [mix, setMix] = useStored<Mix>('tools:ambient:mix', PRESETS[0].mix, isMix)
  const [volume, setVolume] = useStored('tools:ambient:volume', 80, (v) => typeof v === 'number' && v >= 0 && v <= 100)
  const [playing, setPlaying] = useState(false)
  const [sleep, setSleep] = useState<(typeof SLEEP)[number]['value']>('0')
  const [endAt, setEndAt] = useState<number | null>(null)
  const t = useNow(playing && endAt !== null, 500)
  const voices = useRef(new Map<string, Voice>())
  const master = useRef<GainNode>(null)

  const left = endAt === null ? null : Math.max(0, endAt - t)
  const fade = left === null ? 1 : Math.min(1, left / FADE)
  if (playing && left === 0) {
    setPlaying(false)
    setEndAt(null)
    setSleep('0')
  }

  // 依照混音設定開關每一種聲音；調音量時只改音量，不重新開始
  useEffect(() => {
    const map = voices.current
    const a = playing ? audio() : null
    if (a) {
      if (!master.current) {
        master.current = a.ctx.createGain()
        master.current.gain.value = 0
        master.current.connect(a.out)
      }
      master.current.gain.setTargetAtTime((volume / 100) ** 1.6 * 1.6 * fade, a.ctx.currentTime, 0.25)
    }
    for (const s of SOUNDS) {
      const level = a ? (mix[s.id] ?? 0) : 0
      const voice = map.get(s.id)
      if (level > 0 && a) {
        if (voice) voice.gain.gain.setTargetAtTime((level / 100) ** 1.6, a.ctx.currentTime, 0.1)
        else {
          const gain = a.ctx.createGain()
          gain.gain.setValueAtTime(0, a.ctx.currentTime)
          gain.gain.setTargetAtTime((level / 100) ** 1.6, a.ctx.currentTime, 0.5)
          gain.connect(master.current!)
          map.set(s.id, { gain, stop: s.start(a.ctx, gain) })
        }
      } else if (voice) {
        map.delete(s.id)
        voice.gain.gain.setTargetAtTime(0, voice.gain.context.currentTime, 0.12)
        setTimeout(() => {
          voice.stop()
          voice.gain.disconnect()
        }, 700)
      }
    }
  }, [mix, playing, volume, fade])

  // 離開頁面就停
  useEffect(() => {
    const map = voices.current
    return () => {
      for (const v of map.values()) {
        v.stop()
        v.gain.disconnect()
      }
      map.clear()
      master.current?.disconnect()
      master.current = null
    }
  }, [])

  function toggle(id: string) {
    setMix({ ...mix, [id]: mix[id] ? 0 : 50 })
    setPlaying(true)
  }
  const active = SOUNDS.filter((s) => mix[s.id] > 0)
  const preset = PRESETS.find((p) => SOUNDS.every((s) => (p.mix[s.id] ?? 0) === (mix[s.id] ?? 0)))

  return (
    <div className="kit">
      <Chips
        label="現成的組合"
        value={preset?.value ?? ''}
        options={PRESETS}
        onPick={(v) => {
          setMix(PRESETS.find((p) => p.value === v)!.mix)
          setPlaying(true)
        }}
      />
      <section className="card ambient-main">
        <button type="button" className="ambient-play" aria-pressed={playing} aria-label={playing ? '暫停' : '播放'} disabled={active.length === 0} onClick={() => setPlaying(!playing)}>
          {playing ? '❚❚' : '▶'}
        </button>
        <div>
          <strong>{active.length === 0 ? '點下面的聲音，混出你要的地方' : active.map((s) => s.name).join('＋')}</strong>
          <Range label="總音量" value={volume} min={0} max={100} onChange={setVolume} />
        </div>
      </section>

      <ul className="ambient-grid">
        {SOUNDS.map((s) => {
          const level = mix[s.id] ?? 0
          return (
            <li key={s.id} className={level > 0 ? 'on' : ''}>
              <button type="button" aria-pressed={level > 0} onClick={() => toggle(s.id)}>
                <span aria-hidden="true">{s.icon}</span>
                {s.name}
              </button>
              {level > 0 && <input type="range" min={1} max={100} value={level} aria-label={`${s.name}的音量`} onChange={(e) => setMix({ ...mix, [s.id]: Number(e.target.value) })} />}
            </li>
          )
        })}
      </ul>

      <div className="ambient-sleep">
        <span>
          多久之後停{left !== null && playing && <strong>　還有 {formatCountdown(left)}</strong>}
        </span>
        <Chips
          label="睡眠定時"
          value={sleep}
          options={SLEEP}
          onPick={(v) => {
            setSleep(v)
            setEndAt(v === '0' ? null : now() + Number(v) * 60_000)
          }}
        />
      </div>
      <p className="muted kit-notes">十八種聲音全部是瀏覽器即時合成的，沒有音檔，所以永遠不會重複，也不吃流量。定時結束前一分鐘會慢慢變小聲。</p>
    </div>
  )
}
