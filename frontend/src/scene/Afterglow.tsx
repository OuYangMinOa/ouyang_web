import { useMemo, useRef } from 'react'
import type { CloudView } from './clouds'
import type { Frame } from './frame'
import type { Mood } from './mood'
import { usePainting } from './usePainting'

// 暮山紫：「落霞與孤鶩齊飛」。雲和銀河畫在一張畫布上（clouds.ts），野鴨是一張小小的 SVG，翅膀用 CSS 拍（vista.css）

const createSky = async (canvas: HTMLCanvasElement) => {
  const { CloudPainter } = await import('./clouds')
  return CloudPainter.create(canvas)
}

const DAY_MS = 86_400_000

type Props = {
  frame: Frame
  mood: Mood
  /** 太陽在畫面上的位置（px）和高度（度） */
  sun: { x: number; y: number }
  altitude: number
  ms: number
}

/** 落霞和銀河：在名字後面 */
export function Afterglow({ frame, mood, sun, altitude, ms }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const view = useMemo<CloudView>(
    () => ({
      frame: { width: frame.width, height: frame.horizon },
      mood,
      sun,
      // 太陽越靠近地平線雲越紅，下山以後還會亮一陣子
      blush: Math.exp(-(((altitude + 1) / (altitude > -1 ? 7 : 6)) ** 2)),
      day: (ms % DAY_MS) / DAY_MS,
    }),
    [frame, mood, sun, altitude, ms],
  )
  // 雲走得很慢，一秒 15 格就夠順
  const ready = usePainting(host, view, createSky, { every: 64 })
  return (
    <>
      <div ref={host} className={`vista-afterglow ${ready ? 'ready' : ''}`} aria-hidden="true" />
      {/* 天全黑以後，隔一陣子一顆流星 */}
      {mood.stars > 0.8 && <i className="vista-meteor" aria-hidden="true" />}
    </>
  )
}

/** 孤鶩：從左邊飛進來，往日落的方向飛走 */
export function LoneDuck() {
  return (
    <div className="vista-duck" aria-hidden="true">
      <svg viewBox="0 0 60 40">
        <path className="wing far" d="M31 20C28 15 23 9.5 14.5 5.5C17 11 20.5 16 25.5 21.5Z" />
        <path d="M2 22.5C8 20.4 13 19.4 19 19.2C26 18.8 33 19.6 40 18.4C44 17.7 46.6 16.2 49.4 16.2C51.4 16.2 52.4 17.2 57 18.2C53.4 19 52.4 19.7 50 19.9C45.6 20.4 42 23.4 34 24.4C23 25.6 11 24.6 2 22.5Z" />
        <path className="wing" d="M34 20.6C30 14 23.4 7 11.6 2C15 9.4 19.8 16 27 23.4Z" />
      </svg>
    </div>
  )
}
