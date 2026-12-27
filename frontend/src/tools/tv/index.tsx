import { useCallback, useEffect, useRef, useState } from 'react'
import { Range } from '../image-kit/controls'
import { PAD, Sound, type Loop } from '../kit/scene/sound'
import { useSleep } from '../kit/scene/sleep'
import { SleepPicker } from '../kit/scene/SleepPicker'
import { Stage } from '../kit/scene/Stage'
import { isBool, isCount, oneOf, useStored } from '../kit/store'
import { Chips } from '../kit/ui'
import { pong, PROGRAMMES } from './programs'
import { createTelevision, type Hour, type Status, type Television } from './scene'
import './tv.css'

const SFX = {
  ...import.meta.glob<string>('./sfx/*.mp3', { eager: true, query: '?url&no-inline', import: 'default' }),
  // 壁爐台和早餐時間用那兩個工具的聲音
  ...import.meta.glob<string>(['../fireplace/sfx/burn-1.mp3', '../bacon/sfx/sizzle-1.mp3'], { eager: true, query: '?url&no-inline', import: 'default' }),
}
/** 節目的聲音一圈幾秒（`sounds.py`） */
const LONG: Record<string, number> = { tune: 16, weather: 15, lullaby: 34.56, saucer: 14, train: 10, fish: 10, secret: 12, burn: 12, sizzle: 12 }
const HOURS = [
  { value: 'night', label: '夜晚' },
  { value: 'dusk', label: '黃昏' },
  { value: 'day', label: '白天' },
] as const
const FAULTS = { roll: '畫面一直往上捲，拍一下電視', tear: '畫面歪掉了，拍一下電視', ghost: '畫面有重影，拍一下電視' } as const

/** 電視裡那顆小喇叭：沒有低音也沒有高音，悶悶的 */
function speaker(ctx: AudioContext): [AudioNode, AudioNode] {
  const filter = (type: BiquadFilterType, frequency: number, gain = 0, q = 0.7) => {
    const f = ctx.createBiquadFilter()
    f.type = type
    f.frequency.value = frequency
    f.gain.value = gain
    f.Q.value = q
    return f
  }
  const first = filter('highpass', 190)
  const last = filter('lowpass', 4600)
  const shaper = ctx.createWaveShaper()
  shaper.curve = Float32Array.from({ length: 257 }, (_, i) => Math.tanh((i / 128 - 1) * 1.6) / 1.1)
  first.connect(filter('peaking', 1150, 5, 0.8)).connect(shaper).connect(last)
  return [first, last]
}

const buffer = (ctx: AudioContext, seconds: number, at: (t: number) => number) => {
  const b = ctx.createBuffer(1, Math.round(ctx.sampleRate * seconds), ctx.sampleRate)
  const data = b.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = at(i / ctx.sampleRate)
  return b
}
/** 沙沙聲、乒乓球的嗶嗶聲用算的 */
const MADE = {
  static: (ctx: AudioContext) => {
    const n = Math.round(ctx.sampleRate * 3)
    const loop = Float32Array.from({ length: n }, () => (Math.random() * 2 - 1) * 0.3)
    return buffer(ctx, 3 + PAD * 2, (t) => loop[Math.round((t - PAD) * ctx.sampleRate + n) % n])
  },
  beep: (ctx: AudioContext) => buffer(ctx, 0.06, (t) => Math.sign(Math.sin(t * Math.PI * 2 * 480)) * 0.4),
  buzz: (ctx: AudioContext) => buffer(ctx, 0.28, (t) => Math.sign(Math.sin(t * Math.PI * 2 * 240)) * 0.4),
}

export default function TvTool() {
  const [scene, setScene] = useState<Television | null>(null)
  const [status, setStatus] = useState<Status>({ on: true, channel: 1, signal: 1, fault: null })
  const [lamp, setLamp] = useStored('tools:tv:lamp', true, isBool)
  const [hour, setHour] = useStored<Hour>('tools:tv:hour', 'night', oneOf(['night', 'dusk', 'day']))
  const [volume, setVolume] = useStored('tools:tv:volume', 55, (v) => isCount(v) && v <= 100)
  const [near, setNear] = useStored('tools:tv:near', false, isBool)
  const [sound] = useState(() => new Sound(SFX, { shape: speaker, made: MADE, lazy: Object.keys(LONG) }))
  const [heard, setHeard] = useState(false)
  const loops = useRef(new Map<string, Loop>())
  const sleep = useSleep(heard)

  useEffect(() => {
    const wake = () => {
      sound.unlock()
      setHeard(true)
    }
    window.addEventListener('pointerdown', wake, { once: true })
    window.addEventListener('keydown', wake, { once: true })
    return () => {
      window.removeEventListener('pointerdown', wake)
      window.removeEventListener('keydown', wake)
    }
  }, [sound])
  useEffect(() => () => sound.dispose(), [sound])
  useEffect(() => sound.setVolume(sleep.fade, 0.2), [sound, sleep.fade])
  // 瀏覽器不准自動播放影片時，點過畫面就可以了
  useEffect(() => {
    if (heard) scene?.wake()
  }, [heard, scene])

  // 節目的聲音和沙沙聲：照收訊混
  const { on, channel, signal } = status
  useEffect(() => {
    if (!heard) return
    const map = loops.current
    const loud = on ? (volume / 100) ** 1.5 * 1.7 : 0
    const now = PROGRAMMES[channel].voice
    for (const kind of [now, 'static']) if (kind && !map.has(kind)) map.set(kind, sound.loop(kind, LONG[kind] ?? 3))
    for (const [kind, l] of map) l.set(kind === 'static' ? loud * (0.02 + 0.6 * (1 - signal) ** 1.4) : kind === now ? loud * signal ** 0.6 : 0)
  }, [sound, heard, on, channel, signal, volume])

  useEffect(() => {
    pong.onHit = (kind) => {
      if (!scene || !on || PROGRAMMES[channel].draw !== pong.draw) return
      sound.play(kind === 'miss' ? 'buzz' : 'beep', { volume: (volume / 100) ** 1.5, rate: kind === 'wall' ? 0.5 : 1, shaped: true })
    }
  }, [scene, sound, on, channel, volume])

  const ready = useCallback(
    (s: Television | null) => {
      setScene(s)
      if (!s) return
      s.onStatus = setStatus
      s.onVolume = (v) => setVolume(Math.round(v * 100))
      s.onLamp = () => {
        sound.play('lamp', { volume: 0.7, pan: -0.5 })
        setLamp((v) => !v)
      }
      s.onNoise = (kind) => sound.play(kind, { volume: kind === 'rod' ? 0.5 : 0.8, pan: kind === 'squeak' ? -0.3 : 0 })
    },
    [sound, setLamp, setVolume],
  )

  useEffect(() => scene?.set({ lamp, hour, near, volume: volume / 100 }), [scene, lamp, hour, near, volume])
  // 睡著了：電視自己關掉
  useEffect(() => {
    if (sleep.over) scene?.toggle(false)
  }, [scene, sleep.over])

  const off = !scene
  const show = PROGRAMMES[channel]
  const bars = Math.round(signal * 5)
  const say = !on ? '電視關著' : status.fault ? FAULTS[status.fault] : signal < 0.55 ? '收訊不好，拉拉看電視上的天線' : show.key === 'U' ? '？？？' : show.name

  return (
    <div className="kit">
      <Stage
        id="tv"
        label="老家客廳的映像管電視"
        create={createTelevision}
        onScene={ready}
        controls={
          <>
            <button type="button" disabled={off} aria-pressed={on} onClick={() => scene?.toggle()}>
              {on ? '關電視' : '開電視'}
            </button>
            <button type="button" className="secondary" disabled={off} onClick={() => scene?.step(-1)}>
              上一台
            </button>
            <button type="button" className="secondary" disabled={off} onClick={() => scene?.step(1)}>
              下一台
            </button>
            <button type="button" className="secondary" disabled={off} onClick={() => scene?.slap()}>
              拍一下
            </button>
            <button type="button" className="secondary" disabled={off} aria-pressed={lamp} onClick={() => scene?.onLamp()}>
              {lamp ? '關燈' : '開燈'}
            </button>
            <button type="button" className="secondary" disabled={off} aria-pressed={near} onClick={() => setNear(!near)}>
              {near ? '退後一點' : '靠近一點'}
            </button>
          </>
        }
      />

      <p className="tv-now" role="status">
        {on && <b>第 {show.key} 台</b>}
        <span>{say}</span>
        {on && (
          <span className="tv-signal" role="img" aria-label={`收訊 ${bars} 格，滿格 5 格`}>
            {[1, 2, 3, 4, 5].map((i) => (
              <i key={i} className={i <= bars ? 'on' : ''} />
            ))}
          </span>
        )}
      </p>

      <Chips label="節目表" value={String(channel)} options={PROGRAMMES.map((p, i) => ({ value: String(i), label: `${p.key} ${p.key === 'U' ? '？？？' : p.name}` }))} onPick={(v) => (on ? scene?.tune(Number(v), true) : (scene?.toggle(true), scene?.tune(Number(v))))} />

      <div className="card tv-settings">
        <Range label="電視音量" value={volume} min={0} max={100} step={5} onChange={setVolume} display={volume === 0 ? '靜音' : `${volume}%`} />
        <div className="scene-sleep">
          <span>現在是</span>
          <Chips label="時段" value={hour} options={HOURS} onPick={setHour} />
        </div>
        <SleepPicker sleep={sleep} label="定時關電視" />
      </div>

      <div className="muted kit-notes">
        <ul>
          <li>兩根天線都可以拖。每一台要的角度不一樣，有幾台預設就收不好；最後一台要找很久。</li>
          <li>上面的轉盤轉台、下面的轉盤調音量，右下角小小一顆是電源。</li>
          <li>畫面偶爾會自己亂掉，跟以前一樣，拍一下（點電視的外殼）就好了。</li>
          <li>第 8 台可以玩：把手指或滑鼠放在螢幕上，上下移動球拍。</li>
          <li>牆上的日曆和時鐘是現在的日期和時間。檯燈點得亮，小鴨捏得響。</li>
        </ul>
      </div>
    </div>
  )
}
