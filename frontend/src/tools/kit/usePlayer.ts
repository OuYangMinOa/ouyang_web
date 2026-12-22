import { useEffect, useRef, useState } from 'react'
import { audio, monoBuffer } from './audio'

/** 播一段算好的聲音，一次只播一段。playing 是正在播的代號，position() 是播到哪裡（0～1） */
export function usePlayer() {
  const [playing, setPlaying] = useState('')
  const current = useRef<{ node: AudioBufferSourceNode; began: number; seconds: number } | null>(null)

  const stop = () => {
    const c = current.current
    current.current = null
    c?.node.stop()
    setPlaying('')
  }
  useEffect(() => () => current.current?.node.stop(), [])

  const play = (id: string, data: Float32Array<ArrayBuffer>, rate: number) => {
    const a = audio()
    if (!a) return
    current.current?.node.stop()
    const node = a.ctx.createBufferSource()
    node.buffer = monoBuffer(data, rate)
    node.connect(a.out)
    node.onended = () => {
      if (current.current?.node === node) stop()
    }
    current.current = { node, began: a.ctx.currentTime, seconds: data.length / rate }
    node.start()
    setPlaying(id)
  }

  const position = () => {
    const c = current.current
    return c ? Math.min(1, (c.node.context.currentTime - c.began) / c.seconds) : null
  }

  return { playing, play, stop, position }
}
