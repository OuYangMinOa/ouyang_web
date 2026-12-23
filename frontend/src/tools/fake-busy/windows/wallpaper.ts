// 假桌面的桌布：一片片彎起來的絲綢。每一片都是幾百條貼在一起的曲線，亮暗跟著摺痕走
import { cssColor } from '../../kit/canvas'
import { colorRamp } from '../../kit/ramp'

/** 花瓣從下面中間長出來：angle 是往哪邊倒（0 是正上方）、long 多長、wide 多寬、curl 尾端捲多少、fold 摺痕的位置 */
const PETALS = [
  { angle: -1.5, long: 0.86, wide: 0.5, curl: 0.5, fold: 0.2 },
  { angle: 1.52, long: 0.86, wide: 0.5, curl: -0.5, fold: 0.75 },
  { angle: -0.98, long: 1.0, wide: 0.52, curl: 0.42, fold: 0.5 },
  { angle: 1.02, long: 1.02, wide: 0.52, curl: -0.46, fold: 0.1 },
  { angle: -0.5, long: 1.08, wide: 0.5, curl: 0.34, fold: 0.85 },
  { angle: 0.56, long: 1.1, wide: 0.5, curl: -0.36, fold: 0.4 },
  { angle: 0.02, long: 1.04, wide: 0.56, curl: 0.2, fold: 0.6 },
  { angle: -0.72, long: 0.66, wide: 0.44, curl: 0.62, fold: 0.05 },
  { angle: 0.78, long: 0.68, wide: 0.44, curl: -0.6, fold: 0.55 },
  { angle: 0.1, long: 0.62, wide: 0.42, curl: -0.3, fold: 0.3 },
]

export function paintWallpaper(c: CanvasRenderingContext2D, w: number, h: number) {
  const [sky, glow, deep, mid, light] = ['--win-sky', '--win-glow', '--win-silk-1', '--win-silk-2', '--win-silk-3'].map((n) => cssColor(n))
  const cx = w / 2
  const base = h * 1.02
  const size = Math.max(h * 0.86, Math.min(w * 0.62, h * 1.05))

  const back = c.createRadialGradient(cx, h * 0.62, 0, cx, h * 0.62, Math.hypot(w, h) * 0.62)
  back.addColorStop(0, glow)
  back.addColorStop(1, sky)
  c.fillStyle = back
  c.fillRect(0, 0, w, h)

  const silk = colorRamp([deep, mid, light, mid, deep], 200)
  const threads = Math.round(Math.min(700, size * 0.9))
  c.lineCap = 'round'
  for (const p of PETALS) {
    const reach = size * p.long
    const half = size * p.wide * 0.5
    const [sin, cos] = [Math.sin(p.angle), Math.cos(p.angle)]
    // 花瓣自己的座標：u 往外、v 往旁邊，轉到 angle 的方向
    const at = (u: number, v: number): [number, number] => [cx + sin * u + cos * v, base - cos * u + sin * v]
    // 底下先墊一層影子，一片一片才分得開
    c.save()
    c.shadowColor = deep
    c.shadowBlur = size * 0.09
    c.fillStyle = deep
    c.beginPath()
    c.moveTo(...at(0, 0))
    c.bezierCurveTo(...at(reach * 0.2, -half * 1.2), ...at(reach * 0.82, -half * 1.15), ...at(reach, half * p.curl))
    c.bezierCurveTo(...at(reach * 0.82, half * 1.15), ...at(reach * 0.2, half * 1.2), ...at(0, 0))
    c.fill()
    c.restore()
    for (let i = 0; i <= threads; i++) {
      const s = (i / threads) * 2 - 1
      // 中間的線走得比較直，兩側往外鼓；尾端收在同一個彎上
      const bow = Math.sign(s) * Math.abs(s) ** 0.9
      const shade = 0.5 + 0.5 * Math.sin((s * 0.95 + p.fold * 2) * Math.PI)
      const rim = Math.abs(s) ** 14 * 0.5
      c.strokeStyle = silk(Math.min(0.5, shade * 0.42 + rim))
      c.lineWidth = Math.max(1.4, (half * 3.1) / threads)
      c.beginPath()
      c.moveTo(...at(0, 0))
      c.bezierCurveTo(...at(reach * 0.2, half * 1.2 * bow), ...at(reach * 0.82, half * 1.15 * bow), ...at(reach * (1 - 0.05 * s * s), half * (p.curl + s * 0.1)))
      c.stroke()
    }
  }
}
