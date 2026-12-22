import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { useAppearance, type StylePreference } from '../theme'
import Blossoms from './Blossoms'
import { frameOf, peakY, skyPoint, type Frame } from './frame'
import type { Landscape, Medium, View } from './landscape'
import { contrast, css, darkMoodAt, mix, moodAt, readRgb, skyAt, type Mood, type Rgb } from './mood'
import { moonAt, sunAt, type Moon } from './sky'
import './vista.css'

/** 風景的大小；第一次畫面出來前還不知道，用一般筆電的大小先算 */
function useStage() {
  const ref = useRef<HTMLDivElement>(null)
  const [frame, setFrame] = useState<Frame>(() => frameOf(1440, 660))
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const measure = () => setFrame(frameOf(element.clientWidth, element.clientHeight))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return { ref, frame }
}

/** 月亮：亮的那半邊朝著太陽，明暗的交界是半個橢圓 */
function MoonDisc({ moon, angle }: { moon: Moon; angle: number }) {
  // lit 0～1 換成交界橢圓的寬度：半月是 0，彎月往亮的那邊凹、盈凸月往暗的那邊凸
  const bulge = Math.abs(1 - 2 * moon.lit) * 20
  const sweep = moon.lit > 0.5 ? 1 : 0
  return (
    <svg className="vista-moon-disc" viewBox="-24 -24 48 48" style={{ rotate: `${angle}rad` }} aria-hidden="true">
      <circle r="20" className="dark" />
      <path className="lit" d={`M0 -20A20 20 0 0 1 0 20A${bulge} 20 0 0 ${sweep} 0 -20Z`} />
    </svg>
  )
}

/** 星星：位置固定，畫一次就好，亮度用整層的透明度調 */
function Stars({ frame, opacity }: { frame: Frame; opacity: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const { width, horizon } = frame
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = width * dpr
    canvas.height = horizon * dpr
    ctx.scale(dpr, dpr)
    let seed = 97
    const next = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed / 2 ** 32
    }
    ctx.fillStyle = '#fff'
    for (let i = Math.round((width * horizon) / 1500); i > 0; i--) {
      const bright = next() ** 6
      ctx.globalAlpha = (0.22 + 0.7 * bright) * (0.5 + 0.5 * next())
      ctx.beginPath()
      // 越靠近地平線越稀：大氣和城市的光把星星蓋掉
      ctx.arc(next() * width, next() ** 1.5 * horizon * 0.98, 0.5 + 1.05 * bright, 0, 7)
      ctx.fill()
    }
  }, [width, horizon])
  return <canvas ref={ref} className="vista-stars" style={{ opacity }} aria-hidden="true" />
}

const PEN = [0.17, 0.16, 0.14] as const
const CHALK = [0.95, 0.95, 0.88] as const
const NAVY = [0.086, 0.125, 0.235] as const

/** 塗鴉和貼紙的太陽有一張笑臉 */
function SunFace() {
  return (
    <svg className="vista-sun-face" viewBox="0 0 100 100">
      <path
        className="vista-sun-rays"
        d="M-10 50l-19 2M0 17l-17-9M22-6l-9-17M50-12l1-21M79-5l10-17M101 18l17-10M111 51l20-1M100 82l17 10M78 105l9 18M50 112l-1 20M21 105l-10 17M0 81l-17 10"
      />
      <path d="M33 45q4-6 8 0M59 45q4-6 8 0M34 58q16 17 32 0" />
      <circle cx="26" cy="57" r="5" />
      <circle cx="74" cy="57" r="5" />
    </svg>
  )
}

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

/** 山、霧、燈和芒草。view 換了就重畫；會動的風格看得到的時候每秒畫 30 格 */
function Hills({ view, still }: { view: View; still: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const latest = useRef(view)
  const draw = useRef<(() => void) | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    latest.current = view
    draw.current?.()
  }, [view])

  useEffect(() => {
    const element = host.current
    if (!element) return
    const canvas = document.createElement('canvas')
    element.append(canvas)
    let scene: Landscape | null = null
    let request = 0
    let last = 0
    let visible = true
    let stopped = false
    let size = ''
    const sweep = { x: -999, push: 0, target: 0 }

    const paint = (now: number) => {
      if (!scene) return
      const { frame } = latest.current
      const dpr = Math.min(1.5, window.devicePixelRatio || 1)
      const key = `${frame.width}x${frame.height}@${dpr}`
      if (key !== size) {
        size = key
        scene.resize(frame.width, frame.height, dpr)
      }
      scene.render(latest.current, still || reduceMotion.matches ? 12 : now / 1000, sweep)
    }
    const loop = (now: number) => {
      request = requestAnimationFrame(loop)
      if (now - last < 32) return
      last = now
      sweep.push += (sweep.target - sweep.push) * 0.12
      sweep.target *= 0.94
      paint(now)
    }
    const restart = () => {
      cancelAnimationFrame(request)
      request = 0
      if (!scene || !visible || document.hidden || still || reduceMotion.matches) return
      request = requestAnimationFrame(loop)
    }
    // 游標掃過去，芒草往那邊倒
    const onMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return
      sweep.x = event.clientX - element.getBoundingClientRect().left
      sweep.target = Math.max(-0.9, Math.min(0.9, sweep.target + event.movementX * 0.02))
    }

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      restart()
    })
    const build = async () => {
      let created: Landscape | null = null
      try {
        const { Landscape } = await import('./landscape')
        created = await Landscape.create(canvas)
      } catch (error) {
        // 程式沒下載到、顯示卡或驅動不支援：留下天空和名字，頁面照常
        console.warn(error)
      }
      if (stopped || !created) {
        created?.dispose()
        return
      }
      scene = created
      size = ''
      draw.current = () => paint(performance.now())
      draw.current()
      setReady(true)
      restart()
    }
    // 顯示卡重設、手機把分頁放在背景太久時，瀏覽器會把畫布收回去；還回來時裡面是空的，整個重建
    const onLost = (event: Event) => {
      event.preventDefault()
      cancelAnimationFrame(request)
      scene = null
      draw.current = null
      setReady(false)
    }
    const onRestored = () => void build()

    canvas.addEventListener('webglcontextlost', onLost)
    canvas.addEventListener('webglcontextrestored', onRestored)
    observer.observe(element)
    window.addEventListener('pointermove', onMove, { passive: true })
    document.addEventListener('visibilitychange', restart)
    reduceMotion.addEventListener('change', restart)
    void build()

    return () => {
      stopped = true
      draw.current = null
      cancelAnimationFrame(request)
      observer.disconnect()
      canvas.removeEventListener('webglcontextlost', onLost)
      canvas.removeEventListener('webglcontextrestored', onRestored)
      window.removeEventListener('pointermove', onMove)
      document.removeEventListener('visibilitychange', restart)
      reduceMotion.removeEventListener('change', restart)
      scene?.dispose()
      canvas.remove()
    }
  }, [still])

  return <div ref={host} className={`vista-hills ${ready ? 'ready' : ''}`} aria-hidden="true" />
}

/** index.css 的某個顏色現在是多少。theme.ts 換外觀是先套好才通知，讀到的是新的 */
function readToken(name: string) {
  const probe = document.createElement('i')
  probe.style.cssText = `color:var(${name});display:none`
  document.body.append(probe)
  const color = readRgb(getComputedStyle(probe).color)
  probe.remove()
  return color
}

type SkyInk = 'light' | 'dark'

/**
 * 壓在天空上的字用深色還是淺色。黃昏的天空上面暗、下面亮，頁首和名字要各自看自己後面那一段。
 * 頁首的字小：深色夠清楚（4.5 以上）才用，不然用淺色，天頂再壓暗一點（App.css）。名字很大，選對比高的那個就好
 */
function pickInks(mood: Mood, { horizon }: Frame, name: { top: number; bottom: number }): { header: SkyInk; title: SkyInk } {
  const dark = readToken('--on-sky-dark')
  const light = readToken('--on-sky-light')
  const worst = (ink: Rgb, ys: number[]) => Math.min(...ys.map((y) => contrast(ink, skyAt(mood, y / horizon))))
  const header = [18, 50]
  // 名字越往下越融進遠山，看上面三分之二
  const title = [0.1, 0.35, 0.6].map((k) => name.top + (name.bottom - name.top) * k)
  return {
    header: worst(dark, header) > 4.6 ? 'dark' : 'light',
    title: worst(dark, title) > worst(light, title) ? 'dark' : 'light',
  }
}

/** 每種風格的畫法，和霧有多濃 */
const PAINTING: Record<StylePreference, { medium: Medium; fog: number }> = {
  ink: { medium: 'wash', fog: 1 },
  bloom: { medium: 'wash', fog: 1.1 },
  porcelain: { medium: 'cobalt', fog: 0.9 },
  mist: { medium: 'wash', fog: 1.55 },
  doodle: { medium: 'crayon', fog: 0.4 },
  sticker: { medium: 'cutout', fog: 0.16 },
}

/** 頁首還疊在天空上的時候，把字該用深色還是淺色寫到 <html data-sky>，天頂的顏色寫到 --sky-zenith（App.css） */
function useSkyHeader(sky: RefObject<HTMLElement | null>, ink: SkyInk, zenith: string) {
  const [over, setOver] = useState(true)
  useEffect(() => {
    const element = sky.current
    if (!element) return
    // 只看畫面最上面頁首那一條：天空還在那裡就算
    const observer = new IntersectionObserver(([entry]) => setOver(entry.isIntersecting), {
      rootMargin: '-64px 0px 0px',
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [sky])
  useLayoutEffect(() => {
    if (!over) return
    const root = document.documentElement
    root.dataset.sky = ink
    root.style.setProperty('--sky-zenith', zenith)
    return () => {
      delete root.dataset.sky
      root.style.removeProperty('--sky-zenith')
    }
  }, [over, ink, zenith])
}

/** ms 是要畫哪個時刻；children 放在山坡下面（頁面底色的部分） */
export default function Vista({ ms, name, children }: { ms: number; name: string; children?: ReactNode }) {
  const { style, dark } = useAppearance()
  const { ref, frame } = useStage()
  // 一分鐘重算一次就夠
  const minute = Math.floor(ms / 60_000)
  const { mood, sun, moon, sunAtPx, moonAtPx } = useMemo(() => {
    const at = minute * 60_000
    const sun = sunAt(at)
    const moon = moonAt(at)
    const mood = dark ? darkMoodAt(style, sun.altitude) : moodAt(style, sun.altitude)
    return { mood, sun, moon, sunAtPx: skyPoint(frame, sun), moonAtPx: skyPoint(frame, moon) }
  }, [minute, style, dark, frame])

  // 名字站的位置跟 vista.css 的 .vista-name 一樣，用差不多的大小算就好
  const inks = useMemo(() => {
    const size = Math.min(frame.width * 0.205, 244)
    const bottom = peakY(frame) + size * 0.33
    return pickInks(mood, frame, { top: bottom - size * 1.08, bottom })
    // style 換了，字的深色也跟著換
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mood, frame, style])
  const sky = useRef<HTMLDivElement>(null)
  useSkyHeader(sky, inks.header, css(mood.top))

  const sunUp = sun.altitude > -4
  const view = useMemo<View>(() => {
    const night = !sunUp
    const paper = readToken('--bg')
    return {
      frame,
      mood,
      source: night ? (moon.altitude > 0 ? moonAtPx : { x: frame.width * 0.3, y: frame.horizon * 0.2 }) : sunAtPx,
      power: night ? 0.12 + 0.3 * moon.lit * Number(moon.altitude > 0) : 1,
      paper,
      plume: mix(paper, mix(mood.light, mood.mist, 0.5), dark ? 0.2 : 0.34),
      ...PAINTING[style],
      // 塗鴉白天是原子筆的線、入夜是粉筆的線；貼紙一律深色框
      outline: style === 'doodle' ? (inks.title === 'light' ? CHALK : PEN) : style === 'sticker' ? NAVY : mood.rock,
    }
  }, [frame, mood, sunUp, moon, moonAtPx, sunAtPx, dark, style, inks])

  const moonAngle = Math.atan2(sunAtPx.y - moonAtPx.y, sunAtPx.x - moonAtPx.x)

  return (
    <section className="vista" data-ink={inks.title} style={skyVars(mood, frame, sunAtPx, sunUp)}>
      <div className="vista-stage" ref={ref}>
        <div className="vista-sky" aria-hidden="true" />
        {/* 天空的範圍，頁首離開這裡就恢復底色 */}
        <div className="vista-sky-end" ref={sky} aria-hidden="true" />
        <Stars frame={frame} opacity={mood.stars} />
        <div
          className="vista-moon"
          style={{
            transform: `translate(${moonAtPx.x}px, ${moonAtPx.y}px)`,
            // 白天的月亮很淡，天黑了才亮
            opacity: moon.altitude > -3 ? 0.4 + 0.6 * Math.min(1, Math.max(0, (2 - sun.altitude) / 10)) : 0,
          }}
          aria-hidden="true"
        >
          <MoonDisc moon={moon} angle={moonAngle} />
        </div>
        <div
          className="vista-sun"
          style={{ transform: `translate(${sunAtPx.x}px, ${sunAtPx.y}px)`, opacity: sun.altitude > -2 ? 1 : 0 }}
          aria-hidden="true"
        >
          {(style === 'doodle' || style === 'sticker') && <SunFace />}
        </div>
        {style === 'bloom' && <Blossoms width={frame.width} height={frame.horizon} />}
        <h1 className="vista-name">{name}</h1>
        <Hills view={view} still={style === 'mist'} />
      </div>
      {children}
    </section>
  )
}

function skyVars(mood: Mood, frame: Frame, sun: { x: number; y: number }, sunUp: boolean): CSSProperties {
  // 太陽快下山時光暈最強，正午和夜裡弱
  const height = (frame.horizon - sun.y) / frame.horizon
  const glow = sunUp ? 0.2 + 0.62 * Math.exp(-((height / 0.38) ** 2)) : 0
  return {
    '--sky-top': css(mood.top),
    '--sky-mid': css(mood.mid),
    '--sky-low': css(mood.low),
    '--sky-haze': css(mood.haze),
    '--sky-light': css(mood.light),
    '--sky-glow': glow.toFixed(3),
    '--sun-x': `${sun.x.toFixed(1)}px`,
    '--sun-y': `${sun.y.toFixed(1)}px`,
    '--horizon': `${frame.horizon.toFixed(1)}px`,
    // 最高的山頭在哪裡，名字照它決定站多高（vista.css）
    '--peak': `${peakY(frame).toFixed(1)}px`,
  } as CSSProperties
}
