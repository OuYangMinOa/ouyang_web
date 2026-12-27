import { useCallback, useEffect, useRef, useState } from 'react'
import { Range } from '../image-kit/controls'
import { useSleep } from '../kit/scene/sleep'
import { SleepPicker } from '../kit/scene/SleepPicker'
import { Sound, type Loop } from '../kit/scene/sound'
import { Stage } from '../kit/scene/Stage'
import { isBool, isCount, oneOf, useStored } from '../kit/store'
import { Check, Chips } from '../kit/ui'
import { createBacon, ROOM, type Breakfast, type Hint, type Hour, type Noise, type Status } from './scene'
import './bacon.css'

const SFX = import.meta.glob<string>('./sfx/*.mp3', { eager: true, query: '?url&no-inline', import: 'default' })
/** 循環的聲音一圈幾秒（`sounds.py` 的 fry_sizzle、fry_flame） */
const LONG = { sizzle: 12, flame: 6 }
const HOURS = [
  { value: 'morning', label: '早晨' },
  { value: 'evening', label: '晚上' },
] as const
const LOUD: Record<Noise, number> = { drop: 0.95, flip: 0.85, pop: 0.5, plate: 0.8, click: 0.6, crunch: 1, lift: 0.7, gas: 0.8 }

const SAY: Record<Exclude<Hint, 'empty'>, string> = {
  cold: '火關著，先開火',
  wait: '滋滋滋……',
  flip: '底面金黃了，翻面',
  ready: '兩面都金黃了，可以起鍋',
  burning: '有一片快焦了，趕快翻面或起鍋',
  charcoal: '有一片焦掉了',
}

const heatName = (v: number) => (v === 0 ? '關火' : v < 0.4 ? '小火' : v < 0.72 ? '中火' : '大火')

export default function BaconTool() {
  const [scene, setScene] = useState<Breakfast | null>(null)
  const [status, setStatus] = useState<Status | null>(null)
  const [hour, setHour] = useStored<Hour>('tools:bacon:hour', 'morning', oneOf(['morning', 'evening']))
  const [near, setNear] = useStored('tools:bacon:near', false, isBool)
  const [tend, setTend] = useStored('tools:bacon:tend', false, isBool)
  const [volume, setVolume] = useStored('tools:bacon:volume', 70, (v) => isCount(v) && v <= 100)
  const [sound] = useState(() => new Sound(SFX))
  const [heard, setHeard] = useState(false)
  const loops = useRef<Record<keyof typeof LONG, Loop> | null>(null)
  const sleep = useSleep(heard)

  // 視窗裡點哪裡都算：瀏覽器這時候才准出聲
  useEffect(() => {
    const wake = () => {
      sound.unlock()
      loops.current ??= { sizzle: sound.loop('sizzle', LONG.sizzle), flame: sound.loop('flame', LONG.flame) }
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
  useEffect(() => sound.setVolume((volume / 100) ** 1.5 * 1.9 * sleep.fade, 0.2), [sound, volume, sleep.fade])

  useEffect(() => {
    if (!heard || !status || !loops.current) return
    // 水多的時候聲音低一點、悶一點，快煎好的時候又細又尖
    loops.current.sizzle.set(status.sizzle * 1.1, 1.06 - 0.14 * status.wet)
    loops.current.flame.set(status.heat > 0 ? 0.16 + 0.34 * status.heat : 0, 0.9 + 0.2 * status.heat)
  }, [heard, status])

  const ready = useCallback(
    (s: Breakfast | null) => {
      setScene(s)
      if (!s) return
      s.onStatus = setStatus
      s.onNoise = (kind, force, pan) => sound.play(kind, { volume: LOUD[kind] * force, pan: Math.max(-0.7, Math.min(0.7, pan)) })
    },
    [sound],
  )

  useEffect(() => scene?.set({ hour, near, tend }), [scene, hour, near, tend])
  // 睡著了：爐子自己關掉
  useEffect(() => {
    if (sleep.over) scene?.setHeat(0)
  }, [scene, sleep.over])

  const off = !scene || !status
  const { pan = 0, plate = 0, hint = 'empty', eaten = 0, heat = 0.55 } = status ?? {}
  const calm = hint === 'wait' || hint === 'flip' || hint === 'ready' || hint === 'empty'
  const say = off ? '' : tend && calm && heat > 0 ? '自己煎著，放著就好' : hint !== 'empty' ? SAY[hint] : plate > 0 ? '煎好了，點盤子上的培根就吃掉' : eaten > 0 ? '吃完了，再煎幾片' : '鍋子空著，放一片下去'

  return (
    <div className="kit">
      <Stage
        id="bacon"
        className="bacon-stage"
        label="早餐桌上的卡式爐，鑄鐵鍋裡煎著培根"
        create={createBacon}
        onScene={ready}
        controls={
          <>
            <button type="button" disabled={off || pan >= ROOM.pan} onClick={() => scene?.add()}>
              放一片
            </button>
            <button type="button" className="secondary" disabled={off || pan === 0} onClick={() => scene?.flipAll()}>
              翻面
            </button>
            <button type="button" className="secondary" disabled={off || pan === 0 || plate >= ROOM.plate} onClick={() => scene?.takeOut()}>
              起鍋
            </button>
            <button type="button" className="secondary" disabled={off || plate === 0} onClick={() => scene?.eat()}>
              吃一片
            </button>
            <button type="button" className="secondary" disabled={off} aria-pressed={near} onClick={() => setNear(!near)}>
              {near ? '退後一點' : '靠近一點'}
            </button>
          </>
        }
      />

      <p className="bacon-now" role="status">
        <span>{say}</span>
        {!off && (
          <span className="muted">
            鍋子 {pan} 片　盤子 {plate} 片{eaten > 0 && `　吃掉 ${eaten} 片`}
          </span>
        )}
      </p>

      <div className="card bacon-settings">
        <Range label="火力" value={Math.round(heat * 100)} min={0} max={100} step={5} onChange={(v) => scene?.setHeat(v / 100)} display={heatName(heat)} />
        <Range label="音量" value={volume} min={0} max={100} step={5} onChange={setVolume} display={volume === 0 ? '靜音' : `${volume}%`} />
        <Check checked={tend} onChange={setTend} hint="自己翻面、起鍋、再放新的，可以放著一直聽">
          自動煎
        </Check>
        <div className="scene-sleep">
          <span>現在是</span>
          <Chips label="時段" value={hour} options={HOURS} onPick={setHour} />
        </div>
        <SleepPicker sleep={sleep} label="定時關火" />
      </div>

      <div className="muted kit-notes">
        <ul>
          <li>砧板上的培根可以直接拖進鍋子，煎好的拖到盤子上。放在鍋子裡哪個位置都行，疊在一起的地方熟得慢。</li>
          <li>點一下鍋子裡的培根就翻面，點盤子上的就吃掉。</li>
          <li>中火大約三十秒煎好一面。油會越煎越多，瘦肉縮得比肥肉快，所以邊邊會捲起來。</li>
          <li>爐子上的旋鈕也可以轉。火太大又不翻面，會冒煙、變成炭。</li>
        </ul>
      </div>
    </div>
  )
}
