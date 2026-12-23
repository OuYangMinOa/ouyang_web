import { useEffect, useRef, useState } from 'react'
import { downloadBlob } from '../image-kit/files'
import { audio, monoBuffer, toWav } from '../kit/audio'
import { RecordButton } from '../kit/RecordButton'
import { Tabs } from '../kit/ui'
import { usePlayer } from '../kit/usePlayer'
import { useRecorder } from '../kit/useRecorder'
import { Wave } from '../kit/Wave'
import { demoSound, make, prepare, VOICES, type Sound } from './dsp'
import './voice-lab.css'

const TABS = [
  { value: 'voice', label: '變聲器', icon: '🎭' },
  { value: 'reverse', label: '倒放挑戰', icon: '⏪' },
] as const

export default function VoiceLab() {
  const [tab, setTab] = useState<'voice' | 'reverse'>('voice')
  return (
    <div className="kit">
      <Tabs label="玩什麼" value={tab} options={TABS} onChange={setTab} />
      {tab === 'voice' ? <Changer /> : <Challenge />}
      <p className="muted kit-notes">錄音只留在這個分頁的記憶體裡，不會上傳，關掉就沒了。</p>
    </div>
  )
}

function Changer() {
  const [sound, setSound] = useState<Sound | null>(null)
  const [demo, setDemo] = useState(true)
  const [id, setId] = useState('raw')
  const [result, setResult] = useState<Sound | null>(null)
  const { playing, play, stop } = usePlayer()
  const input = useRef<HTMLInputElement>(null)
  const [message, setMessage] = useState('')
  const voice = VOICES.find((v) => v.id === id)!

  const accept = (s: Sound, isDemo = false) => {
    stop()
    setSound(s)
    setDemo(isDemo)
    setId('raw')
    setResult(s)
    setMessage(s.data.length < s.rate * 0.2 ? '太短了，再錄長一點。' : '')
  }
  const recorder = useRecorder((b) => accept(prepare(b)))

  useEffect(() => {
    let gone = false
    void demoSound().then((s) => {
      if (gone) return
      setSound(s)
      setResult(s)
    })
    return () => {
      gone = true
    }
  }, [])

  async function choose(next: string) {
    if (!sound) return
    if (playing === next) return stop()
    const v = VOICES.find((x) => x.id === next)!
    setId(next)
    const out = await make(sound, v)
    setResult(out)
    play(next, out.data, out.rate)
  }

  async function open(file: File | undefined) {
    const a = audio()
    if (!file || !a) return
    try {
      const buffer = await a.ctx.decodeAudioData(await file.arrayBuffer())
      if (buffer.duration > 90) return setMessage('太長了，請用 90 秒以內的聲音。')
      accept(prepare(buffer))
    } catch {
      setMessage('讀不了這個檔案，請用 MP3、WAV 或 M4A。')
    }
  }

  return (
    <>
      <section className="card voice-top">
        <RecordButton recorder={recorder} label="錄一段話（最長 20 秒）" again={!demo} />
        {result && <Wave data={result.data} label={`${voice.name}的波形`} />}
        <p className="muted">{demo ? '現在放的是示範聲音，按下面的按鈕聽聽看，再換成你自己的。' : voice.note}</p>
        <input ref={input} type="file" accept="audio/*" hidden onChange={(e) => (void open(e.target.files?.[0]), (e.target.value = ''))} />
        <div className="kit-actions">
          <button type="button" className="secondary" onClick={() => input.current?.click()}>
            用現成的錄音檔
          </button>
          <button type="button" className="secondary" disabled={!result} onClick={() => result && downloadBlob(toWav(monoBuffer(result.data, result.rate)), `${voice.name}.wav`)}>
            下載「{voice.name}」
          </button>
        </div>
        {message && <p className="error">{message}</p>}
      </section>
      <div className="voice-grid">
        {VOICES.map((v) => (
          <button key={v.id} type="button" className={v.id === id ? 'voice-pad on' : 'voice-pad'} aria-pressed={v.id === id} disabled={!sound || recorder.recording} onClick={() => void choose(v.id)}>
            <span aria-hidden="true">{playing === v.id ? '⏸' : v.icon}</span>
            {v.name}
          </button>
        ))}
      </div>
    </>
  )
}

const LINES = ['我最喜歡喝珍珠奶茶', '床前明月光', '吃葡萄不吐葡萄皮', '四是四，十是十', '今天星期幾', '我要下班']

function Challenge() {
  const [original, setOriginal] = useState<Sound | null>(null)
  const [copy, setCopy] = useState<Sound | null>(null)
  const { playing, play, stop } = usePlayer()
  const flip = (s: Sound): Sound => ({ data: s.data.slice().reverse(), rate: s.rate })
  const first = useRecorder((b) => {
    setOriginal(prepare(b))
    setCopy(null)
  }, 6)
  const second = useRecorder((b) => {
    const s = prepare(b)
    setCopy(s)
    play('answer', flip(s).data, s.rate)
  }, 8)
  const button = (id: string, label: string, sound: Sound, main = false) => (
    <button type="button" className={main ? '' : 'secondary'} onClick={() => (playing === id ? stop() : play(id, sound.data, sound.rate))}>
      {playing === id ? '⏸ 停' : `▶ ${label}`}
    </button>
  )
  return (
    <ol className="voice-steps">
      <li className="card">
        <h2>1. 錄一句短短的話</h2>
        <p className="muted">例如：{LINES.join('、')}。</p>
        <RecordButton recorder={first} label="錄正常的（最長 6 秒）" again={!!original} />
        {original && <div className="kit-actions">{button('one', '聽一次', original)}</div>}
      </li>
      <li className={original ? 'card' : 'card voice-locked'}>
        <h2>2. 聽倒著放的，把它背起來</h2>
        {original && (
          <>
            <Wave data={flip(original).data} label="倒放的波形" />
            <div className="kit-actions">
              {button('two', '倒著放', flip(original), true)}
              {button('slow', '慢慢放', { data: flip(original).data, rate: Math.round(original.rate * 0.7) })}
            </div>
          </>
        )}
      </li>
      <li className={original ? 'card' : 'card voice-locked'}>
        <h2>3. 學它說，錄下來</h2>
        <p className="muted">越像外星話越好。錄完會自動倒回來。</p>
        {original && <RecordButton recorder={second} label="錄倒著說的（最長 8 秒）" again={!!copy} />}
      </li>
      <li className={copy ? 'card' : 'card voice-locked'}>
        <h2>4. 倒回來，聽得懂嗎？</h2>
        {copy && original && (
          <>
            <Wave data={flip(copy).data} label="你學的，倒回來之後" />
            <div className="kit-actions">
              {button('answer', '你的成果', flip(copy), true)}
              {button('three', '跟原本的比', original)}
              <button type="button" className="secondary" onClick={() => downloadBlob(toWav(monoBuffer(flip(copy).data, copy.rate)), '倒放挑戰.wav')}>
                下載
              </button>
            </div>
          </>
        )}
      </li>
    </ol>
  )
}
