import { useEffect, useRef, useState } from 'react'
import { Range } from '../image-kit/controls'
import { audio } from '../kit/audio'
import { freshRng } from '../kit/random'
import { Stats, Tabs } from '../kit/ui'
import './hearing-age.css'

const TABS = [
  { value: 'test', label: '測耳朵年齡', icon: '👂' },
  { value: 'free', label: '自己轉音高', icon: '🎚️' },
] as const

// 能聽到的最高音 → 大概的年紀。老化會先從最高的音開始聽不到，這是常見的對照，個人差異很大
const STEPS = [8000, 10000, 12000, 13000, 14000, 15000, 16000, 17000, 18000, 19000]
const AGES: Record<number, [string, string]> = {
  0: ['先檢查喇叭', '連 8,000 赫茲都沒聽到，多半是喇叭或音量的問題。確定都正常的話，找時間去檢查一下聽力。'],
  8000: ['60 歲以上', '高音離開了，但是八卦還是聽得一清二楚。'],
  10000: ['55 歲左右', '聽得見孫子在哭，聽不見蚊子在飛，剛剛好。'],
  12000: ['50 歲左右', '蚊子的聲音變小了，不是蚊子變少。'],
  13000: ['45 歲左右', '電視的音量最近是不是默默加了兩格？'],
  14000: ['40 歲左右', '演唱會站太前面的紀念品。'],
  15000: ['35 歲左右', '捷運上請把耳機關小聲一點。'],
  16000: ['28 歲左右', '耳朵還在保固期內。'],
  17000: ['23 歲左右', '聽得到便利商店防盜門的尖叫聲。'],
  18000: ['18 歲左右', '上課偷用蚊子鈴聲，全班都聽得到，只有老師聽不到。'],
  19000: ['貓', '你可能不是人類，請幫我們翻譯一下牠在喵什麼。'],
}

/** 放一個純音；freq 是 0 就只是假裝在放 */
function beep(freq: number, volume: number) {
  const a = audio()
  if (!a || !freq) return
  const osc = a.ctx.createOscillator()
  const g = a.ctx.createGain()
  const t = a.ctx.currentTime + 0.02
  osc.frequency.value = freq
  // 慢慢變大聲、慢慢變小聲，不然開關的那一下「答」就會被聽到
  g.gain.setValueAtTime(0, t)
  g.gain.linearRampToValueAtTime(volume, t + 0.15)
  g.gain.setValueAtTime(volume, t + 0.95)
  g.gain.linearRampToValueAtTime(0, t + 1.1)
  osc.connect(g).connect(a.out)
  osc.start(t)
  osc.stop(t + 1.15)
}

/** 中間偷偷混兩題沒有聲音的，抓「都說聽得到」的人 */
function newTrials() {
  const rng = freshRng()
  const list: number[] = [...STEPS]
  list.splice(2 + rng.int(3), 0, 0)
  list.splice(7 + rng.int(3), 0, 0)
  return list
}

export default function HearingAge() {
  const [tab, setTab] = useState<'test' | 'free'>('test')
  return (
    <div className="kit">
      <Tabs label="做什麼" value={tab} options={TABS} onChange={setTab} />
      {tab === 'test' ? <Test /> : <Free />}
      <p className="muted kit-notes">
        筆電和手機的喇叭常常放不出 15,000 赫茲以上的聲音，用有線耳機最準；藍牙耳機會把很高的音切掉。這是好玩的測驗，不是聽力檢查，聽力突然變差要馬上看醫生。
      </p>
    </div>
  )
}

function Test() {
  const [phase, setPhase] = useState<'ready' | 'run' | 'done'>('ready')
  const [trials, setTrials] = useState<number[]>([])
  const [index, setIndex] = useState(0)
  const [answers, setAnswers] = useState<boolean[]>([])
  const [playing, setPlaying] = useState(false)
  const timer = useRef(0)
  useEffect(() => () => clearTimeout(timer.current), [])

  const play = (freq: number) => {
    beep(freq, 0.22)
    setPlaying(true)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setPlaying(false), 1150)
  }
  const start = () => {
    const list = newTrials()
    setTrials(list)
    setIndex(0)
    setAnswers([])
    setPhase('run')
    play(list[0])
  }
  const answer = (heard: boolean) => {
    const next = [...answers, heard]
    setAnswers(next)
    // 連續兩個真的音都聽不到，後面更高的就不用測了
    const real = trials.slice(0, next.length).map((f, i) => [f, next[i]] as const).filter(([f]) => f)
    const stop = real.length >= 2 && real.slice(-2).every(([, h]) => !h)
    if (stop || next.length === trials.length) return setPhase('done')
    setIndex(next.length)
    play(trials[next.length])
  }

  if (phase === 'ready')
    return (
      <section className="card hear-card">
        <span className="hear-icon" aria-hidden="true">
          🎧
        </span>
        <h2>先把音量調到剛好</h2>
        <p>戴上耳機，按「試聽」，調到聽起來舒服、不會刺耳的大小，然後就不要再動。</p>
        <div className="kit-actions">
          <button type="button" className="secondary" onClick={() => play(1000)}>
            {playing ? '♪ 播放中' : '試聽'}
          </button>
          <button type="button" onClick={start}>
            開始測
          </button>
        </div>
      </section>
    )

  if (phase === 'run')
    return (
      <section className="card hear-card">
        <span className={playing ? 'hear-icon on' : 'hear-icon'} aria-hidden="true">
          👂
        </span>
        <h2>第 {index + 1} 個，聽得到嗎？</h2>
        <p className="muted">{playing ? '播放中……' : '沒聽清楚可以再放一次'}</p>
        <div className="kit-actions hear-answers">
          <button type="button" disabled={playing} onClick={() => answer(true)}>
            聽得到
          </button>
          <button type="button" className="secondary" disabled={playing} onClick={() => answer(false)}>
            聽不到
          </button>
          <button type="button" className="secondary" disabled={playing} onClick={() => play(trials[index])}>
            再放一次
          </button>
        </div>
      </section>
    )

  const top = Math.max(0, ...trials.filter((f, i) => f > 0 && answers[i]))
  const lies = trials.filter((f, i) => !f && answers[i]).length
  const [age, note] = AGES[top]
  return (
    <section className="card hear-card">
      <p>你的耳朵大約</p>
      <p className="kit-hero">{age}</p>
      <p>{note}</p>
      {lies > 0 && <p className="hear-lie">🤥 其中有 {lies} 題根本沒有放聲音，你卻說聽得到。這個結果要打點折扣。</p>}
      <Stats
        items={[
          { label: '聽到的最高音', value: top ? `${top.toLocaleString()} Hz` : '沒有' },
          { label: '陷阱題', value: `${answers.filter((_, i) => trials[i] === 0).length - lies} 題沒上當` },
        ]}
      />
      <div className="kit-actions">
        <button type="button" onClick={start}>
          再測一次
        </button>
        <button type="button" className="secondary" onClick={() => setPhase('ready')}>
          重新調音量
        </button>
      </div>
    </section>
  )
}

const MARKS: [number, string][] = [
  [27.5, '鋼琴最低的音'],
  [60, '冰箱在半夜的嗡嗡聲'],
  [130, '男生說話'],
  [220, '女生說話'],
  [440, '管弦樂團對音的 La'],
  [600, '蚊子在耳邊'],
  [1000, '電視臺收播的「嗶——」'],
  [2500, '小嬰兒的哭聲最刺耳的地方'],
  [4186, '鋼琴最高的音'],
  [8000, '蟋蟀'],
  [12000, '多數長輩聽到這裡'],
  [15700, '老電視開著的尖叫聲'],
  [17400, '大人聽不到的「蚊子鈴聲」'],
  [20000, '人類的極限，再上去問貓'],
]
/** 滑桿 0～1000 → 20～20000 Hz，每一段的音高差一樣多 */
const toHz = (v: number) => Math.round(20 * 1000 ** (v / 1000))

function Free() {
  const [value, setValue] = useState(448)
  const [on, setOn] = useState(false)
  const node = useRef<{ osc: OscillatorNode; gain: GainNode; ctx: AudioContext } | null>(null)
  const hz = toHz(value)
  const near = MARKS.reduce((a, b) => (Math.abs(Math.log(b[0] / hz)) < Math.abs(Math.log(a[0] / hz)) ? b : a))

  useEffect(() => {
    if (!on) return
    const a = audio()
    if (!a) return
    const osc = a.ctx.createOscillator()
    const gain = a.ctx.createGain()
    gain.gain.setValueAtTime(0, a.ctx.currentTime)
    gain.gain.linearRampToValueAtTime(0.12, a.ctx.currentTime + 0.1)
    osc.connect(gain).connect(a.out)
    osc.start()
    node.current = { osc, gain, ctx: a.ctx }
    return () => {
      const t = a.ctx.currentTime
      gain.gain.cancelScheduledValues(t)
      gain.gain.setTargetAtTime(0, t, 0.03)
      osc.stop(t + 0.2)
      node.current = null
    }
  }, [on])
  useEffect(() => {
    const n = node.current
    if (n) n.osc.frequency.setTargetAtTime(hz, n.ctx.currentTime, 0.02)
  }, [hz, on])

  return (
    <section className="card hear-card">
      <p className="kit-hero">{hz.toLocaleString()} Hz</p>
      <p>{near[1]}</p>
      <Range label="音高" value={value} min={0} max={1000} onChange={setValue} display={hz < 200 ? '低' : hz < 4000 ? '中' : hz < 12000 ? '高' : '超高'} />
      <div className="kit-actions">
        <button type="button" aria-pressed={on} onClick={() => setOn(!on)}>
          {on ? '⏹ 停' : '▶ 放聲音'}
        </button>
        {[60, 440, 15700, 17400].map((f) => (
          <button key={f} type="button" className="secondary" onClick={() => setValue(Math.round((Math.log(f / 20) / Math.log(1000)) * 1000))}>
            {MARKS.find((m) => m[0] === f)![1].replace('大人聽不到的', '')}
          </button>
        ))}
      </div>
    </section>
  )
}
