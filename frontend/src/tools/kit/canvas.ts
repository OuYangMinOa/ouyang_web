import { useEffect, useRef } from 'react'

/** 讀 index.css 的顏色變數給畫布用；主題換了要重新讀（useAppearance 會觸發重畫） */
export function cssColor(name: string, el: Element = document.documentElement): string {
  return getComputedStyle(el).getPropertyValue(name).trim() || '#888'
}

/** 把畫布調成顯示尺寸 × 螢幕密度，回傳已經縮放好、用 CSS 像素作畫的 context */
export function fitCanvas(canvas: HTMLCanvasElement, width: number, height: number, maxDpr = 2): CanvasRenderingContext2D {
  const dpr = Math.min(maxDpr, window.devicePixelRatio || 1)
  const w = Math.max(1, Math.round(width * dpr))
  const h = Math.max(1, Math.round(height * dpr))
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('瀏覽器無法建立畫布')
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  return ctx
}

/** read：會一直用 getImageData 讀回像素的畫布要設 true，瀏覽器才會放在記憶體裡而不是顯示卡 */
export function newCanvas(width: number, height: number, read = false) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(height))
  const ctx = canvas.getContext('2d', { willReadFrequently: read })
  if (!ctx) throw new Error('瀏覽器無法建立畫布')
  return { canvas, ctx }
}

type Tint = { /** 色相轉幾度 */ hue?: number; saturate?: number; contrast?: number; brightness?: number }

/**
 * paint 畫出來的東西順便調顏色，跟 CSS 的 filter 一樣。Safari 的畫布沒有 ctx.filter，
 * 改成畫完再一點一點算，所以畫布上不能先有別的東西
 */
export function paintTinted(ctx: CanvasRenderingContext2D, { hue = 0, saturate = 1, contrast = 1, brightness = 1 }: Tint, paint: () => void) {
  if (typeof ctx.filter === 'string') {
    ctx.filter = `hue-rotate(${hue}deg) saturate(${saturate}) contrast(${contrast}) brightness(${brightness})`
    paint()
    ctx.filter = 'none'
    return
  }
  paint()
  const c = Math.cos((hue * Math.PI) / 180)
  const s = Math.sin((hue * Math.PI) / 180)
  const image = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height)
  const d = image.data
  // 規格裡 hue-rotate 和 saturate 的矩陣；亮度的比例是 0.213、0.715、0.072
  const finish = (v: number, grey: number) => ((grey + (v - grey) * saturate - 127.5) * contrast + 127.5) * brightness
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue
    const r = d[i], g = d[i + 1], b = d[i + 2]
    const grey = 0.213 * r + 0.715 * g + 0.072 * b
    d[i] = finish(grey + c * (r - grey) + s * (-0.213 * r - 0.715 * g + 0.928 * b), grey)
    d[i + 1] = finish(grey + c * (g - grey) + s * (0.143 * r + 0.14 * g - 0.283 * b), grey)
    d[i + 2] = finish(grey + c * (b - grey) + s * (-0.787 * r + 0.715 * g + 0.072 * b), grey)
  }
  ctx.putImageData(image, 0, 0)
}

/**
 * 每個畫面呼叫一次 onFrame(距離上次幾秒, 總共幾秒)；active 變成 false 就停。
 * 分頁切到背景再回來時，一次最多只算 0.1 秒，動畫不會瞬間跳很遠。
 */
export function useFrame(onFrame: (dt: number, t: number) => void, active = true) {
  const latest = useRef(onFrame)
  useEffect(() => {
    latest.current = onFrame
  })
  useEffect(() => {
    if (!active) return
    let raf = 0
    let last = performance.now()
    let total = 0
    const frame = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000))
      last = now
      total += dt
      latest.current(dt, total)
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [active])
}

/** 等 Google Fonts 的字型載好（只下載用到的字），畫布才畫得出來；失敗就用後備字型 */
export async function loadFont(css: string, text: string, stylesheet?: string) {
  if (stylesheet && !document.querySelector(`link[data-tool-font="${CSS.escape(stylesheet)}"]`)) {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = `https://fonts.googleapis.com/css2?family=${stylesheet}&display=swap`
    link.dataset.toolFont = stylesheet
    await new Promise<void>((resolve) => {
      link.onload = () => resolve()
      link.onerror = () => resolve()
      setTimeout(resolve, 6000)
      document.head.append(link)
    })
  }
  await new Promise<void>((resolve) => {
    document.fonts.load(css, text).then(() => resolve(), () => resolve())
    // Safari 有時候載好了也不會通知，所以自己也看著；最多等 6 秒
    const family = /'([^']+)'/.exec(css)?.[1]
    const from = performance.now()
    const look = () => {
      const busy = [...document.fonts].some((f) => f.status === 'loading' && f.family.replace(/["']/g, '') === family)
      if ((!busy && document.fonts.check(css, text)) || performance.now() - from > 6000) resolve()
      else setTimeout(look, 100)
    }
    setTimeout(look, 100)
  })
}

/**
 * 成品圖要等字型，但是不能讓畫面一直空著：0.3 秒還沒好就先用後備字型畫，載好了再畫一次。
 * 回傳取消的函式，直接放在 useEffect 裡用
 */
export function paintWithFonts(fonts: Parameters<typeof loadFont>[], paint: () => void): () => void {
  let gone = false
  const early = setTimeout(paint, 300)
  void Promise.all(fonts.map((f) => loadFont(...f))).then(() => {
    clearTimeout(early)
    if (!gone) paint()
  })
  return () => {
    gone = true
    clearTimeout(early)
  }
}

export const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
