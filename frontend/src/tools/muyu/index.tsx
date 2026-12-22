import { useEffect, useRef, useState } from 'react'
import { hiss, tone } from '../kit/audio'
import { Check, Chips, Stats } from '../kit/ui'
import { isBool, isCount, isText, oneOf, useStored } from '../kit/store'
import { today } from '../../calendar/dates'
import { Range } from '../image-kit/controls'
import './muyu.css'

const SOUNDS = [
  { value: 'fish', label: '🐟 木魚' },
  { value: 'bowl', label: '🔔 磬' },
  { value: 'drum', label: '🥁 鼓' },
  { value: 'duck', label: '🦆 鴨子' },
  { value: 'key', label: '⌨️ 青軸鍵盤' },
] as const
type Sound = (typeof SOUNDS)[number]['value']

const MERITS = ['功德 +1', '煩惱 −1', '頭髮 +1', '考運 +1', '薪水 +1', '桃花 +1', '脂肪 −1', '會議 −1']

const RANKS: [number, string, string][] = [
  [0, '凡人', '剛剛坐下'],
  [108, '善男信女', '敲滿一串佛珠'],
  [500, '居士', '鄰居開始認得這個聲音'],
  [1080, '沙彌', '手腕有點痠，心很平靜'],
  [3000, '行者', '已經忘記本來在煩什麼'],
  [10800, '羅漢', '木魚看到你會自己響'],
  [50000, '尊者', '方圓十里的蚊子都放下了'],
  [108000, '菩薩', '回頭是岸，你已經在岸上了'],
]

function play(sound: Sound) {
  const wobble = 1 + (Math.random() - 0.5) * 0.03
  if (sound === 'fish') {
    tone({ freq: 620 * wobble, to: 560 * wobble, attack: 0.001, release: 0.13, volume: 0.5 })
    tone({ freq: 1180 * wobble, attack: 0.001, release: 0.05, volume: 0.22 })
    hiss({ freq: 1900, q: 1.2, attack: 0.001, release: 0.02, volume: 0.25 })
  } else if (sound === 'bowl') {
    for (const [ratio, volume, release] of [[1, 0.24, 3.6], [2.71, 0.13, 2.4], [5.15, 0.06, 1.3], [1.004, 0.14, 3.4]]) tone({ freq: 392 * ratio * wobble, attack: 0.003, release, volume })
  } else if (sound === 'drum') {
    tone({ freq: 150, to: 62, glide: 0.12, attack: 0.001, release: 0.42, volume: 0.7 })
    hiss({ filter: 'lowpass', freq: 700, attack: 0.001, release: 0.06, volume: 0.3 })
  } else if (sound === 'duck') {
    tone({ freq: 520 * wobble, to: 330, glide: 0.16, release: 0.16, volume: 0.13, type: 'sawtooth' })
    tone({ freq: 1040 * wobble, to: 700, glide: 0.16, release: 0.14, volume: 0.08, type: 'square' })
  } else {
    hiss({ freq: 4200, q: 1.4, attack: 0.001, release: 0.016, volume: 0.4 })
    tone({ freq: 2400 * wobble, attack: 0.001, release: 0.012, volume: 0.12, type: 'square' })
    hiss({ freq: 2600, q: 1.4, at: 0.055, attack: 0.001, release: 0.02, volume: 0.2 })
  }
}

type Day = { day: number; count: number }
const isDay = (v: unknown): v is Day => typeof (v as Day)?.day === 'number' && typeof (v as Day)?.count === 'number'

export default function Muyu() {
  const [total, setTotal] = useStored('tools:muyu:total', 0, isCount)
  const [day, setDay] = useStored<Day>('tools:muyu:today', { day: today(), count: 0 }, isDay)
  const [merit, setMerit] = useStored('tools:muyu:merit', MERITS[0], isText)
  const [sound, setSound] = useStored<Sound>('tools:muyu:sound', 'fish', oneOf(SOUNDS.map((s) => s.value)))
  const [silent, setSilent] = useStored('tools:muyu:silent', false, isBool)
  const [auto, setAuto] = useState(false)
  const [speed, setSpeed] = useState(80)
  const [bpm, setBpm] = useState(0)
  const beats = useRef<number[]>([])
  const fishRef = useRef<HTMLButtonElement>(null)
  const count = day.day === today() ? day.count : 0

  const knock = useRef<() => void>(() => {})
  useEffect(() => {
    knock.current = () => {
      if (!silent) play(sound)
      navigator.vibrate?.(12)
      setTotal((n) => n + 1)
      setDay((d) => (d.day === today() ? { ...d, count: d.count + 1 } : { day: today(), count: 1 }))
      const now = performance.now()
      beats.current = [...beats.current.filter((t) => now - t < 4000), now]
      const list = beats.current
      setBpm(list.length > 2 ? Math.round(((list.length - 1) / (now - list[0])) * 60000) : 0)

      const box = fishRef.current
      if (!box) return
      box.querySelector('.muyu-fish')?.animate([{ transform: 'scale(1)' }, { transform: 'scale(.93, .9)' }, { transform: 'scale(1)' }], { duration: 160 })
      box.querySelector('.muyu-stick')?.animate([{ transform: 'rotate(0)' }, { transform: 'rotate(-26deg)' }, { transform: 'rotate(0)' }], { duration: 190, easing: 'ease-out' })
      const word = document.createElement('span')
      word.className = 'muyu-merit'
      word.textContent = merit
      word.style.setProperty('--x', `${(Math.random() - 0.5) * 120}px`)
      word.addEventListener('animationend', () => word.remove())
      box.append(word)
    }
  })

  useEffect(() => {
    if (!auto) return
    const timer = setInterval(() => knock.current(), 60000 / speed)
    return () => clearInterval(timer)
  }, [auto, speed])

  // 空白鍵也可以敲（焦點在別的按鈕或輸入框時不攔）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || (e.target as HTMLElement).closest('input, textarea, select, button, a, summary')) return
      e.preventDefault()
      knock.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const rank = RANKS.findLast(([n]) => total >= n)!
  const next = RANKS.find(([n]) => n > total)
  const beads = total % 108

  return (
    <div className="kit">
      <button type="button" ref={fishRef} className="muyu" onPointerDown={(e) => e.button === 0 && knock.current()} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && !e.repeat && (e.preventDefault(), knock.current())} aria-label="敲木魚">
        <svg viewBox="0 0 320 270" aria-hidden="true">
          {/* 一圈 108 顆佛珠，敲一下亮一顆 */}
          {Array.from({ length: 108 }, (_, i) => {
            const a = (i / 108) * Math.PI * 2 - Math.PI / 2
            return <circle key={i} className={i < beads ? 'bead on' : 'bead'} cx={160 + Math.cos(a) * 152} cy={135 + Math.sin(a) * 126} r="2.6" />
          })}
          <g className="muyu-fish">
            <ellipse className="cushion" cx="152" cy="212" rx="92" ry="18" />
            <path className="body" d="M62 168 C58 104 98 66 152 66 C212 66 246 108 242 164 C240 198 206 212 152 212 C98 212 64 200 62 168Z" />
            <path className="mouth" d="M66 158 C96 184 208 184 238 156 C212 172 96 174 66 158Z" />
            <circle className="mouth" cx="68" cy="156" r="7" />
            <path className="grain" d="M104 104 q44 -30 92 0 M116 122 q36 -20 70 0 M132 138 q20 -9 40 0" />
            <circle className="eye" cx="208" cy="128" r="6" />
          </g>
          <g className="muyu-stick">
            <path d="M196 52 L292 18" />
            <circle cx="192" cy="54" r="13" />
          </g>
        </svg>
      </button>
      <p className="muyu-now">
        <strong>{count.toLocaleString()}</strong> 今天的{merit.replace(/[\s＋+−-]*1$/, '')}
        {bpm > 0 && <span className="muted">　每分鐘 {bpm} 下{bpm > 260 ? '，心不靜' : bpm > 140 ? '，有點急' : ''}</span>}
      </p>

      <Stats
        items={[
          { label: '累積', value: total.toLocaleString(), hint: `佛珠第 ${Math.floor(total / 108) + 1} 圈，${beads}/108` },
          { label: '境界', value: rank[1], hint: rank[2] },
          ...(next ? [{ label: `離「${next[1]}」`, value: `${(next[0] - total).toLocaleString()} 下`, hint: '不急' }] : []),
        ]}
      />

      <Chips label="聲音" value={sound} options={SOUNDS} onPick={(v) => (setSound(v), play(v))} />
      <Chips label="敲一下得到什麼" value={merit} options={MERITS.map((m) => ({ value: m, label: m }))} onPick={setMerit} />
      <label>
        自己寫
        <input value={merit} maxLength={12} onChange={(e) => setMerit(e.target.value)} />
      </label>
      <div className="muyu-options">
        <Check checked={auto} onChange={setAuto} hint="功德照算，但是誠意打折">
          自動敲
        </Check>
        <Check checked={silent} onChange={setSilent} hint="辦公室模式">
          靜音
        </Check>
      </div>
      {auto && <Range label="每分鐘幾下" value={speed} min={20} max={240} step={5} onChange={setSpeed} />}
      <p className="muted kit-notes">電腦可以按空白鍵。功德存在這個瀏覽器裡，清除瀏覽資料就會歸零——這也是一種修行。</p>
    </div>
  )
}
