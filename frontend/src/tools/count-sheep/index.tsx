import { useEffect, useRef, useState } from 'react'
import { hiss, tone } from '../kit/audio'
import { cssColor, fitCanvas, useFrame } from '../kit/canvas'
import { Check, Fullscreen } from '../kit/ui'
import { isBool, useStored } from '../kit/store'
import { Range } from '../image-kit/controls'
import { drawScene, drawSheep, KINDS, pickKind, type Kind } from './draw'
import './count-sheep.css'

type Sheep = { x: number; speed: number; kind: Kind; counted: boolean; fell: number }

export default function CountSheep() {
  const [voice, setVoice] = useStored('tools:count-sheep:voice', true, isBool)
  const [sound, setSound] = useStored('tools:count-sheep:sound', true, isBool)
  const [seconds, setSeconds] = useStored('tools:count-sheep:every', 5, (v) => typeof v === 'number' && v >= 2 && v <= 12)
  const [night, setNight] = useState(false)
  const [count, setCount] = useState(0)
  const [notes, setNotes] = useState<string[]>([])

  const pasture = (dim: boolean) => (
    <Pasture
      every={seconds}
      dim={dim}
      count={count}
      onCount={(kind) => {
        setCount(count + 1)
        if (kind.note) setNotes((all) => [`第 ${count + 1} 隻：${kind.note}`, ...all].slice(0, 6))
        if (sound) jumpSound()
        if (voice) say(`${count + 1 === 2 ? '兩' : count + 1}隻羊`, count)
      }}
    />
  )

  return (
    <div className="kit">
      {!night && pasture(false)}
      <div className="kit-actions">
        <button type="button" onClick={() => setNight(true)}>
          準備睡了
        </button>
        <button type="button" className="secondary" disabled={count === 0} onClick={() => (setCount(0), setNotes([]))}>
          從頭數
        </button>
      </div>
      <Range label="幾秒一隻" value={seconds} min={2} max={12} display={`${seconds} 秒`} onChange={setSeconds} />
      <Check checked={voice} onChange={setVoice} hint="用瀏覽器內建的語音，會越數越慢、越小聲">
        幫我數出來
      </Check>
      <Check checked={sound} onChange={setSound}>
        跳過去的聲音
      </Check>
      {notes.length > 0 && (
        <ul className="sheep-notes">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      <p className="muted kit-notes">「準備睡了」會蓋滿螢幕，十分鐘內慢慢變暗。點畫面可以叫下一隻羊快一點。有些羊不太一樣，數到了會記在上面。</p>
      {night && (
        <Fullscreen label="數羊" className="sheep-night" onClose={() => setNight(false)}>
          <button type="button" className="kit-full-close" onClick={() => setNight(false)}>
            ✕
          </button>
          {pasture(true)}
        </Fullscreen>
      )}
    </div>
  )
}

function jumpSound() {
  tone({ freq: 240, to: 420, glide: 0.18, release: 0.22, volume: 0.05 })
  hiss({ filter: 'lowpass', freq: 320, at: 0.75, attack: 0.01, release: 0.12, volume: 0.09 })
}

function say(text: string, count: number) {
  if (typeof speechSynthesis === 'undefined' || speechSynthesis.speaking) return
  const u = new SpeechSynthesisUtterance(text)
  u.lang = 'zh-TW'
  u.rate = Math.max(0.55, 0.85 - count * 0.004)
  u.volume = Math.max(0.25, 0.8 - count * 0.006)
  u.pitch = 0.85
  speechSynthesis.speak(u)
}

function Pasture({ every, dim, count, onCount }: { every: number; dim: boolean; count: number; onCount: (kind: Kind) => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const herd = useRef<Sheep[]>([])
  const wait = useRef(0.6)
  const night = useRef(0)
  const latest = useRef(onCount)
  useEffect(() => {
    latest.current = onCount
  })
  useEffect(
    () => () => {
      if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel()
    },
    [],
  )

  useFrame((dt, t) => {
    const canvas = ref.current
    if (!canvas) return
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    const ctx = fitCanvas(canvas, w, h)
    const ground = h * 0.8
    const size = Math.min(h * 0.16, w * 0.13)
    const fence = w * 0.52
    if (dim) night.current = Math.min(1, night.current + dt / 600)

    wait.current -= dt
    if (wait.current <= 0) {
      wait.current = every
      // 走到柵欄的時間固定，間隔才會等於設定的秒數
      herd.current.push({ x: -size * 1.6, speed: (fence + size * 1.6) / Math.min(4, every), kind: pickKind(), counted: false, fell: 0 })
    }

    drawScene(ctx, w, h, ground, fence, size, t)
    for (const s of herd.current) {
      const span = size * 2.1
      const p = (s.x - fence + span / 2) / span
      if (s.kind.id === 'tired' && p > 0.02 && s.fell < 2.4) {
        // 太累的羊：走到柵欄前睡一下再繞過去
        s.fell += dt
      } else s.x += s.speed * dt * (s.kind.id === 'tired' && s.fell ? 0.8 : 1)
      const jumping = p > 0 && p < 1 && s.kind.id !== 'tired'
      const lift = jumping ? Math.sin(p * Math.PI) * size * 1.25 : 0
      if (!s.counted && p >= 0.5) {
        s.counted = true
        latest.current(s.kind)
      }
      drawSheep(ctx, { x: s.x, y: ground + size * 0.18, size, lift, tilt: jumping ? -Math.cos(p * Math.PI) * 0.32 : 0, walk: s.fell > 0 && s.fell < 2.4 ? 0 : s.x / (size * 0.34), kind: s.kind, asleep: s.fell > 0 && s.fell < 2.4 })
    }
    herd.current = herd.current.filter((s) => s.x < w + size * 2)

    ctx.fillStyle = cssColor('--ww-night-text-h')
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `600 ${Math.min(64, w * 0.13)}px ${cssColor('--sans')}`
    ctx.fillText(count === 0 ? '……' : `${count} 隻羊`, w / 2, h * 0.2)
    if (night.current > 0) {
      ctx.globalAlpha = night.current * 0.93
      ctx.fillStyle = cssColor('--crt-bg')
      ctx.fillRect(0, 0, w, h)
      ctx.globalAlpha = 1
    }
  })

  return (
    <canvas
      ref={ref}
      className="sheep-canvas"
      role="img"
      aria-label={`${count} 隻羊跳過柵欄；總共有 ${KINDS.length} 種羊`}
      onPointerDown={() => {
        wait.current = Math.min(wait.current, 0)
      }}
    />
  )
}
