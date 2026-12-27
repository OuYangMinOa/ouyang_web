import { useCallback, useEffect, useRef, useState } from 'react'
import { Sound, type Loop } from '../kit/scene/sound'
import { Stage } from '../kit/scene/Stage'
import { useSleep } from '../kit/scene/sleep'
import { SleepPicker } from '../kit/scene/SleepPicker'
import { isBool, isCount, useStored } from '../kit/store'
import { Check } from '../kit/ui'
import { Range } from '../image-kit/controls'
import { createFireplace, type Fireplace, type Mood, type Noise } from './scene'
import './fireplace.css'

const SFX = import.meta.glob<string>('./sfx/*.mp3', { eager: true, query: '?url&no-inline', import: 'default' })
/** 柴火那段錄音一圈幾秒（`sounds.py` 的 fire_burn） */
const LOOP = 12

/** 現在的火怎麼樣，一句話 */
function describe(m: Mood): string {
  if (m.blaze > 1.6) return '火燒得正旺'
  if (m.blaze > 0.7) return '火燒得很穩'
  if (m.blaze > 0.2) return m.fuel > 0.6 ? '火慢慢燒起來了' : '火變小了，添根柴吧'
  if (m.logs > 0 && m.embers > 0.12) return m.fuel > 0.4 ? '炭火正在把新的柴烤熱' : '剩下炭火，丟根柴還救得回來'
  if (m.embers > 0.12) return '只剩炭火了，丟根柴還救得回來'
  return '火熄了，點火重新開始'
}

const play = (sound: Sound, n: Noise) => {
  const pan = Math.max(-0.7, Math.min(0.7, n.at[0] * 1.1))
  const f = n.force
  if (n.kind === 'pop') sound.play('pop', { volume: 0.12 + 0.75 * f, pan, rate: 0.8 + Math.random() * 0.5 })
  else if (n.kind === 'thud') sound.play('thud', { volume: 0.25 + 0.75 * f, pan })
  else sound.play(n.kind, { volume: 0.45 + 0.5 * f, pan })
}

export default function FireplaceTool() {
  const [scene, setScene] = useState<Fireplace | null>(null)
  const [mood, setMood] = useState<Mood | null>(null)
  const [near, setNear] = useStored('tools:fireplace:near', false, isBool)
  const [lamp, setLamp] = useStored('tools:fireplace:lamp', true, isBool)
  const [tend, setTend] = useStored('tools:fireplace:tend', true, isBool)
  const [volume, setVolume] = useStored('tools:fireplace:volume', 70, (v) => isCount(v) && v <= 100)
  const [sound] = useState(() => new Sound(SFX))
  const [heard, setHeard] = useState(false)
  const burn = useRef<Loop | null>(null)
  const sleep = useSleep(heard)

  // 視窗裡點哪裡都算：瀏覽器這時候才准出聲
  useEffect(() => {
    const wake = () => {
      sound.unlock()
      burn.current ??= sound.loop('burn', LOOP)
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

  useEffect(() => {
    sound.setVolume((volume / 100) ** 1.6 * 1.5 * sleep.fade, 0.2)
  }, [sound, volume, sleep.fade])

  // 火越旺越大聲
  useEffect(() => {
    if (!mood) return
    const size = Math.min(1, mood.blaze / 1.8)
    burn.current?.set(0.1 * mood.embers + 0.95 * size ** 0.7, 0.94 + 0.1 * size)
  }, [mood])

  const ready = useCallback(
    (s: Fireplace | null) => {
      setScene(s)
      if (!s) return
      s.onMood = setMood
      s.onNoise = (n) => play(sound, n)
    },
    [sound],
  )

  useEffect(() => {
    scene?.set({ near, lamp, tend: tend && !sleep.over })
  }, [scene, near, lamp, tend, sleep.over])

  const out = !!mood && mood.blaze < 0.05 && mood.embers < 0.12
  const off = !scene

  return (
    <div className="kit">
      <Stage
        id="fireplace"
        label="石頭壁爐，柴火正在燒"
        create={createFireplace}
        onScene={ready}
        className="fire-stage"
        controls={
          <>
            <button type="button" disabled={off} onClick={() => scene?.addLog()}>
              添柴
            </button>
            {out ? (
              <button type="button" disabled={off} onClick={() => scene?.match()}>
                點火
              </button>
            ) : (
              <button type="button" className="secondary" disabled={off} onClick={() => scene?.pokeOnce()}>
                撥火
              </button>
            )}
            <Hold label="按住搧風" disabled={off} onHold={(on) => scene?.blow(on)} />
            <button type="button" className="secondary" disabled={off} aria-pressed={near} onClick={() => setNear(!near)}>
              {near ? '退後一點' : '靠近一點'}
            </button>
            <button type="button" className="secondary" disabled={off} aria-pressed={lamp} onClick={() => setLamp(!lamp)}>
              {lamp ? '關燈' : '開燈'}
            </button>
          </>
        }
      />

      <p className="fire-mood" role="status">
        {mood ? describe(mood) : '正在生火…'}
      </p>

      <div className="card fire-settings">
        <Range label="音量" value={volume} min={0} max={100} step={5} onChange={setVolume} display={volume === 0 ? '靜音' : `${volume}%`} />
        <Check checked={tend} onChange={setTend} hint="火變小就自己加一根，可以放著一直燒">
          自動添柴
        </Check>
        <SleepPicker sleep={sleep} label="定時關掉聲音" />
      </div>

      <div className="muted kit-notes">
        <ul>
          <li>畫面右邊那疊木柴可以直接拖進爐子裡（手機直著拿看不到，按「添柴」就好）。在火裡拖曳是用火鉗撥。</li>
          <li>蠟燭點一下就熄，再點一下就亮。</li>
          <li>剛丟進去的柴要烤十幾秒才會著火；底下的炭火越旺，著得越快。</li>
          <li>火焰是即時算出來的，不是影片，所以每次看都不一樣。</li>
        </ul>
      </div>
    </div>
  )
}

/** 按住才有作用的按鈕；鍵盤按住空白鍵也可以 */
function Hold({ label, disabled, onHold }: { label: string; disabled?: boolean; onHold: (on: boolean) => void }) {
  const on = (v: boolean) => () => onHold(v)
  return (
    <button
      type="button"
      className="secondary fire-hold"
      disabled={disabled}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        onHold(true)
      }}
      onPointerUp={on(false)}
      onPointerCancel={on(false)}
      onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && !e.repeat && onHold(true)}
      onKeyUp={on(false)}
      onBlur={on(false)}
      onContextMenu={(e) => e.preventDefault()}
    >
      {label}
    </button>
  )
}
