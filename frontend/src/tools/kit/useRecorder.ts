import { useEffect, useRef, useState } from 'react'
import { audio } from './audio'

export type Recorder = {
  recording: boolean
  /** 錄了幾秒 */
  seconds: number
  /** 現在的音量 0～1 */
  level: number
  error: string
  start: () => Promise<void>
  stop: () => void
}

/** 用麥克風錄一段聲音，停止後給解碼好的 AudioBuffer。錄音只留在記憶體裡 */
export function useRecorder(onDone: (sound: AudioBuffer) => void, maxSeconds = 20): Recorder {
  const [state, setState] = useState({ recording: false, seconds: 0, level: 0, error: '' })
  const session = useRef<{ stop: () => void } | null>(null)
  const latest = useRef(onDone)
  useEffect(() => {
    latest.current = onDone
  })
  useEffect(() => () => session.current?.stop(), [])

  async function start() {
    session.current?.stop()
    const a = audio()
    if (!a || typeof MediaRecorder === 'undefined') return setState((s) => ({ ...s, error: '這個瀏覽器不能錄音。' }))
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } })
    } catch {
      return setState((s) => ({ ...s, error: '打不開麥克風：沒有麥克風，或是沒有允許使用。' }))
    }
    const recorder = new MediaRecorder(stream)
    const parts: Blob[] = []
    const meter = a.ctx.createAnalyser()
    meter.fftSize = 512
    const source = a.ctx.createMediaStreamSource(stream)
    source.connect(meter)
    const samples = new Uint8Array(meter.fftSize)
    const began = performance.now()
    const timer = setInterval(() => {
      meter.getByteTimeDomainData(samples)
      const level = Math.min(1, samples.reduce((m, v) => Math.max(m, Math.abs(v - 128)), 0) / 90)
      const seconds = (performance.now() - began) / 1000
      setState({ recording: true, seconds, level, error: '' })
      if (seconds >= maxSeconds) stop()
    }, 80)
    function stop() {
      if (session.current !== mine) return
      session.current = null
      clearInterval(timer)
      source.disconnect()
      if (recorder.state !== 'inactive') recorder.stop()
      stream.getTracks().forEach((t) => t.stop())
      setState((s) => ({ ...s, recording: false, level: 0 }))
    }
    const mine = { stop }
    session.current = mine
    recorder.ondataavailable = (e) => parts.push(e.data)
    recorder.onstop = () => {
      void new Blob(parts, { type: recorder.mimeType })
        .arrayBuffer()
        .then((bytes) => a.ctx.decodeAudioData(bytes))
        .then(
          (sound) => latest.current(sound),
          () => setState((s) => ({ ...s, error: '沒有錄到聲音，請再試一次。' })),
        )
    }
    recorder.start()
    setState({ recording: true, seconds: 0, level: 0, error: '' })
  }

  return { ...state, start, stop: () => session.current?.stop() }
}
