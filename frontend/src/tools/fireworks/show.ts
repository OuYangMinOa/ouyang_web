import { hiss, tone } from '../kit/audio'
import { cssColor, newCanvas } from '../kit/canvas'

type Spark = { x: number; y: number; vx: number; vy: number; life: number; fade: number; color: string; size: number; drag: number; gravity: number; twinkle: boolean; /** 文字煙火：飛到定點後停一下 */ hold?: { x: number; y: number; time: number } }
type Rocket = { x: number; y: number; tx: number; ty: number; vy: number; burst: Burst; color: string; trail: number }
export type Burst = { shape: 'ball' | 'ring' | 'willow' | 'heart' | 'star' | 'crackle' } | { text: string }

const SHAPES = ['ball', 'ball', 'ball', 'ring', 'willow', 'willow', 'heart', 'star', 'crackle'] as const
const PALETTE = ['--crt-red', '--crt-amber', '--crt-text', '--crt-blue', '--crt-white', '--ww-moon', '--ww-night-danger', '--ww-night-ok']

export const randomBurst = (): Burst => ({ shape: SHAPES[Math.floor(Math.random() * SHAPES.length)] })

/** 一場煙火：位置都用畫布的 CSS 像素 */
export class Show {
  width = 0
  height = 0
  quiet = false
  private sparks: Spark[] = []
  private rockets: Rocket[] = []
  private colors: string[] = []

  resize(width: number, height: number) {
    this.width = width
    this.height = height
    this.colors = PALETTE.map((c) => cssColor(c))
  }
  get busy() {
    return this.rockets.length > 0 || this.sparks.length > 0
  }

  launch(x: number, y: number, burst: Burst = randomBurst()) {
    if (this.rockets.length > 24) return
    const color = this.colors[Math.floor(Math.random() * this.colors.length)]
    // 需要多快才能剛好在目標高度停下來
    const rise = Math.max(60, this.height - y)
    this.rockets.push({ x: x + (Math.random() - 0.5) * 30, y: this.height, tx: x, ty: y, vy: -Math.sqrt(2 * 260 * rise), burst, color, trail: 0 })
    if (!this.quiet) tone({ freq: 500 + Math.random() * 200, to: 1500 + Math.random() * 600, glide: 0.7, attack: 0.05, release: 0.75, volume: 0.025 })
  }

  private explode(r: Rocket) {
    const { x, y } = r
    if (!this.quiet) {
      const big = 'text' in r.burst ? 1.2 : 1
      hiss({ filter: 'lowpass', freq: 900, to: 90, attack: 0.002, release: 0.9, volume: 0.42 * big })
      tone({ freq: 95, to: 36, attack: 0.002, release: 0.5, volume: 0.45 * big })
      if ('shape' in r.burst && (r.burst.shape === 'crackle' || r.burst.shape === 'willow'))
        for (let i = 0; i < 16; i++) hiss({ freq: 3500 + Math.random() * 3000, q: 2, at: 0.45 + Math.random() * 0.8, attack: 0.001, release: 0.02, volume: 0.08 })
    }
    if ('text' in r.burst) return this.explodeText(r, r.burst.text)

    const shape = r.burst.shape
    const second = Math.random() < 0.4 ? this.colors[Math.floor(Math.random() * this.colors.length)] : r.color
    const power = Math.min(this.width, this.height) * (0.42 + Math.random() * 0.22)
    const n = shape === 'willow' ? 110 : shape === 'ring' ? 60 : 130
    for (let i = 0; i < n; i++) {
      let a = Math.random() * Math.PI * 2
      let v = power * Math.sqrt(Math.random())
      if (shape === 'ring') {
        a = (i / n) * Math.PI * 2
        v = power * 0.85
      } else if (shape === 'heart') {
        const t = (i / n) * Math.PI * 2
        const hx = 16 * Math.sin(t) ** 3
        const hy = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))
        a = Math.atan2(hy, hx)
        v = (power * Math.hypot(hx, hy)) / 17
      } else if (shape === 'star') {
        const t = (i / n) * 10
        const k = t % 1
        const from = Math.floor(t) % 2 ? 0.42 : 1
        const to = from === 1 ? 0.42 : 1
        const a1 = (Math.floor(t) / 10) * Math.PI * 2 - Math.PI / 2
        const a2 = a1 + Math.PI / 5
        const px = Math.cos(a1) * from * (1 - k) + Math.cos(a2) * to * k
        const py = Math.sin(a1) * from * (1 - k) + Math.sin(a2) * to * k
        a = Math.atan2(py, px)
        v = power * Math.hypot(px, py)
      }
      this.sparks.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        life: 1, fade: shape === 'willow' ? 0.34 + Math.random() * 0.12 : 0.6 + Math.random() * 0.4,
        color: shape === 'willow' ? this.colors[5] : i % 3 ? r.color : second,
        size: shape === 'willow' ? 1.3 : 1.9, drag: shape === 'willow' ? 1.5 : 1.9, gravity: shape === 'willow' ? 74 : 52, twinkle: shape === 'crackle' || shape === 'willow',
      })
    }
  }

  /** 把字拆成點，火花飛過去排成字，停一下再散掉 */
  private explodeText(r: Rocket, text: string) {
    const chars = [...text]
    const size = Math.min((this.width * 0.88) / Math.max(1, chars.length), this.height * 0.4, 190)
    const scale = 3
    const { canvas, ctx } = newCanvas((size * (chars.length + 0.5)) / scale, (size * 1.3) / scale)
    ctx.font = `800 ${size / scale}px ${cssColor('--sans')}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, canvas.width / 2, canvas.height / 2, canvas.width)
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    const points: { x: number; y: number }[] = []
    for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) if (data[(y * canvas.width + x) * 4 + 3] > 130) points.push({ x: (x - canvas.width / 2) * scale, y: (y - canvas.height / 2) * scale })
    const step = Math.max(1, Math.ceil(points.length / 1500))
    const cx = this.width / 2
    points.forEach((p, i) => {
      if (i % step) return
      const jitter = () => (Math.random() - 0.5) * scale * 0.9
      this.sparks.push({ x: r.x, y: r.y, vx: 0, vy: 0, life: 1, fade: 0.8 + Math.random() * 0.5, color: Math.random() < 0.8 ? r.color : this.colors[4], size: 1.9, drag: 1.6, gravity: 60, twinkle: false, hold: { x: cx + p.x + jitter(), y: r.ty + p.y + jitter(), time: 1.9 + Math.random() * 0.7 } })
    })
  }

  frame(ctx: CanvasRenderingContext2D, dt: number) {
    // 前一個畫面淡掉一點，就有拖尾
    ctx.globalCompositeOperation = 'destination-out'
    ctx.globalAlpha = Math.min(1, dt * 7)
    ctx.fillRect(0, 0, this.width, this.height)
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha = 1

    this.rockets = this.rockets.filter((r) => {
      r.vy += 260 * dt
      r.y += r.vy * dt
      r.x += (r.tx - r.x) * dt * 1.5
      ctx.fillStyle = this.colors[5]
      ctx.fillRect(r.x - 1.2, r.y, 2.4, 9)
      if (r.vy < -14 && r.y > r.ty) return true
      this.explode(r)
      return false
    })

    this.sparks = this.sparks.filter((s) => {
      if (s.hold && s.hold.time > 0) {
        s.hold.time -= dt
        const pull = 1 - Math.exp(-dt * 7)
        s.x += (s.hold.x - s.x) * pull
        s.y += (s.hold.y - s.y) * pull
        if (s.hold.time <= 0) {
          s.vx = (Math.random() - 0.5) * 60
          s.vy = Math.random() * 20
        }
      } else {
        const drag = Math.exp(-s.drag * dt)
        s.vx *= drag
        s.vy = s.vy * drag + s.gravity * dt
        s.x += s.vx * dt
        s.y += s.vy * dt
        s.life -= s.fade * dt
      }
      if (s.life <= 0) return false
      ctx.globalAlpha = s.twinkle && Math.random() < 0.4 ? 0.15 : Math.min(1, s.life * 1.6)
      ctx.fillStyle = s.color
      ctx.fillRect(s.x - s.size / 2, s.y - s.size / 2, s.size, s.size)
      return true
    })
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
  }
}
