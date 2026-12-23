// 巨像身上的刻紋：開場時用畫布畫好、再在顯示卡上換成一張貼圖（不下載圖檔）。
// 上半張是四條左右接得起來的帶子（渾天儀的刻度、回紋、星官的字、雲紋），下半張是四塊圖（星圖、獸面、臉、掌心的星陣）。
// 順序和 `sculpt.ts` 的 `ORN` 一樣，著色器照編號去找（`bossmat.ts`）。
// 貼圖的四個版：紅綠是刻痕邊緣的斜面（法線的 xy）、藍是刻得多深、透明度是會發光的線。
import { CanvasTexture, LinearFilter, NoColorSpace, RepeatWrapping, type WebGLRenderer, type WebGLRenderTarget } from 'three'
import { EYE, faceUv } from './face'
import { drawTexture } from './stone'

const WIDTH = 2048
const HEIGHT = 1024
/** 一條帶子多高、一塊圖多大 */
const ROW = HEIGHT / 8
const CELL = HEIGHT / 2
const GROOVE = '#f00'
const GLOW = '#0f0'

type Pen = CanvasRenderingContext2D
type At = readonly [number, number]

function random(seed: number) {
  let s = seed
  return () => {
    s = (s * 16807) % 2147483647
    return s / 2147483647
  }
}

function path(g: Pen, points: readonly At[], close = false) {
  g.beginPath()
  points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)))
  if (close) g.closePath()
  g.stroke()
}

function ring(g: Pen, x: number, y: number, r: number, from = 0, to = Math.PI * 2) {
  g.beginPath()
  g.arc(x, y, r, from, to)
  g.stroke()
}

function dot(g: Pen, x: number, y: number, r: number) {
  g.beginPath()
  g.arc(x, y, r, 0, Math.PI * 2)
  g.fill()
}

const polar = (r: number, a: number): At => [Math.cos(a) * r, Math.sin(a) * r]

/** 往裡捲的漩渦：從外圈 `r` 捲 `turns` 圈到中心；`dir` 是往哪邊捲 */
function curl(g: Pen, x: number, y: number, r: number, start: number, turns: number, dir: 1 | -1) {
  const n = Math.ceil(turns * 26)
  path(
    g,
    Array.from({ length: n + 1 }, (_, i) => {
      const t = i / n
      const [dx, dy] = polar(r * (1 - t) ** 0.85 + 1.5, start + dir * t * turns * Math.PI * 2)
      return [x + dx, y + dy] as const
    }),
  )
}

/** 渾天儀的刻度：上下兩排長短的刻度，中間一條軌道串著一顆一顆的星 */
function ticks(g: Pen, y: number) {
  g.strokeStyle = GROOVE
  g.lineWidth = 6
  for (const at of [9, ROW - 9]) path(g, [[0, y + at], [WIDTH, y + at]])
  const n = 160
  for (let i = 0; i < n; i++) {
    const x = ((i + 0.5) / n) * WIDTH
    const long = i % 10 === 5 ? 34 : i % 5 === 0 ? 24 : 14
    g.lineWidth = i % 5 === 0 ? 5 : 3.4
    path(g, [[x, y + 9], [x, y + 9 + long]])
    path(g, [[x, y + ROW - 9], [x, y + ROW - 9 - long]])
  }
  g.strokeStyle = g.fillStyle = GLOW
  const stars = 16
  const mid = y + ROW / 2
  const size = (i: number) => (i % 4 === 1 ? 17 : 8)
  for (let i = 0; i < stars; i++) {
    const x = ((i + 0.5) / stars) * WIDTH
    const next = ((i + 1.5) / stars) * WIDTH
    g.lineWidth = 5
    if (i % 4 === 1) {
      ring(g, x, mid, 17)
      dot(g, x, mid, 7)
    } else dot(g, x, mid, 8)
    g.lineWidth = 4
    for (const wrap of i === stars - 1 ? [0, WIDTH] : [0]) path(g, [[x + size(i) + 9 - wrap, mid], [next - size(i + 1) - 9 - wrap, mid]])
  }
}

/** 回紋：一格一格方的漩渦，正反交錯 */
function meander(g: Pen, y: number) {
  g.strokeStyle = GROOVE
  g.lineWidth = 10
  g.lineJoin = 'miter'
  for (let i = 0; i < WIDTH / ROW; i++) {
    const x = i * ROW
    const m = (px: number, py: number): At => (i % 2 ? [x + ROW - px, y + ROW - py] : [x + px, y + py])
    path(g, [m(0, 112), m(16, 112), m(16, 16), m(112, 16), m(112, 96), m(48, 96), m(48, 50), m(80, 50), m(80, 66)])
    path(g, [m(112, 96), m(112, 112), m(128, 112)])
  }
}

/** 星官的字：看起來像篆字的方塊字，一個一個刻在框裡 */
function glyphs(g: Pen, y: number) {
  const rnd = random(77)
  const unit = 64
  g.lineCap = g.lineJoin = 'round'
  for (let i = 0; i < WIDTH / unit; i++) {
    const x = i * unit
    g.strokeStyle = GLOW
    g.lineWidth = 6
    const cx = x + unit / 2
    const half = 18
    const top = y + 26
    const bottom = y + ROW - 26
    // 左右對稱：中間一豎、幾道橫、兩旁彎下來的筆劃
    if (rnd() < 0.75) path(g, [[cx, top], [cx, bottom]])
    const bars = 2 + Math.floor(rnd() * 3)
    for (let k = 0; k < bars; k++) {
      const h = top + ((k + 0.5 * rnd() + 0.2) / bars) * (bottom - top)
      const w = half * (0.55 + 0.45 * rnd())
      const drop = Math.min(bottom, h + 10 + rnd() * 14)
      path(g, rnd() < 0.45 ? [[cx - w, drop], [cx - w, h], [cx + w, h], [cx + w, drop]] : [[cx - w, h], [cx + w, h]])
    }
    if (rnd() < 0.5) ring(g, cx, top + (0.3 + rnd() * 0.5) * (bottom - top), 7 + rnd() * 6)
    g.strokeStyle = GROOVE
    g.lineWidth = 4
    path(g, [[x, y + 16], [x, y + ROW - 16]])
  }
  g.lineWidth = 6
  for (const at of [9, ROW - 9]) path(g, [[0, y + at], [WIDTH, y + at]])
}

/** 雲紋：一朵一朵捲起來的雲頭，尾巴接到下一朵 */
function cloud(g: Pen, y: number) {
  g.strokeStyle = GROOVE
  g.lineCap = 'round'
  const unit = ROW * 2
  for (let i = -1; i <= WIDTH / unit; i++) {
    const x = i * unit
    g.lineWidth = 9
    curl(g, x + 60, y + 60, 34, Math.PI * 0.5, 1.7, 1)
    curl(g, x + 126, y + 60, 34, Math.PI * 0.5, 1.7, -1)
    curl(g, x + 200, y + 74, 24, -Math.PI * 0.5, 1.5, 1)
    g.beginPath()
    g.moveTo(x + 60, y + 94)
    g.quadraticCurveTo(x + 93, y + 122, x + 126, y + 94)
    g.moveTo(x + 160, y + 60)
    g.quadraticCurveTo(x + 176, y + 34, x + 200, y + 50)
    g.moveTo(x + 224, y + 76)
    g.quadraticCurveTo(x + 250, y + 112, x + unit + 26, y + 62)
    g.stroke()
    g.lineWidth = 5
    ring(g, x + 93, y + 30, 13, Math.PI * 1.1, Math.PI * 1.9)
  }
}

/** 星圖：同心圓、放射線、一串一串連起來的星星（中心是原點） */
function stars(g: Pen) {
  const rnd = random(311)
  g.strokeStyle = GROOVE
  g.fillStyle = GLOW
  for (const [r, w] of [[52, 5], [62, 3], [120, 4], [182, 6], [193, 3], [245, 5]] as const) {
    g.lineWidth = w
    ring(g, 0, 0, r)
  }
  g.lineWidth = 3
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2 + 0.05
    path(g, [polar(62, a), polar(182, a)])
    if (i % 2) path(g, [polar(193, a), polar(245, a)])
  }
  // 星座：幾顆星連成一串
  for (let k = 0; k < 13; k++) {
    let a = (k / 13) * Math.PI * 2 + rnd() * 0.3
    let r = 50 + (k % 3) * 60 + rnd() * 34
    let last: At | null = null
    const n = 3 + Math.floor(rnd() * 4)
    for (let i = 0; i < n; i++) {
      const p = polar(Math.min(r, 236), a)
      const big = rnd() < 0.3
      g.strokeStyle = GLOW
      g.lineWidth = 3.6
      if (last) {
        const len = Math.hypot(p[0] - last[0], p[1] - last[1]) || 1
        const [dx, dy] = [(p[0] - last[0]) / len, (p[1] - last[1]) / len]
        if (len > 26) path(g, [[last[0] + dx * 10, last[1] + dy * 10], [p[0] - dx * 10, p[1] - dy * 10]])
      }
      dot(g, p[0], p[1], big ? 7 : 5)
      if (big) ring(g, p[0], p[1], 12)
      last = p
      a += (0.16 + rnd() * 0.18) * (rnd() < 0.8 ? 1 : -1)
      r += (rnd() - 0.5) * 60
    }
  }
}

/** 獸面：左右對稱的一張臉，眼睛是兩顆發光的珠子，周圍都是捲雲 */
function beast(g: Pen) {
  g.lineCap = g.lineJoin = 'round'
  for (const side of [1, -1] as const) {
    g.save()
    g.scale(side, 1)
    g.strokeStyle = GROOVE
    g.lineWidth = 10
    g.beginPath()
    // 眼眶、眉毛、角
    g.moveTo(34, 10)
    g.quadraticCurveTo(70, -46, 150, -40)
    g.quadraticCurveTo(140, 18, 84, 28)
    g.quadraticCurveTo(50, 30, 34, 10)
    g.moveTo(18, -34)
    g.quadraticCurveTo(70, -96, 160, -84)
    g.moveTo(26, -78)
    g.quadraticCurveTo(40, -170, 120, -190)
    // 鼻子、嘴角
    g.moveTo(14, 0)
    g.lineTo(14, 62)
    g.quadraticCurveTo(20, 88, 52, 84)
    g.moveTo(0, 128)
    g.quadraticCurveTo(80, 104, 150, 132)
    g.quadraticCurveTo(178, 146, 176, 108)
    g.moveTo(0, 196)
    g.quadraticCurveTo(40, 176, 84, 200)
    g.stroke()
    path(g, [[62, 122], [74, 166], [92, 122]])
    // 捲雲
    curl(g, 176, -112, 30, Math.PI * 0.7, 1.5, -1)
    curl(g, 138, -168, 26, -Math.PI * 0.6, 1.6, 1)
    curl(g, 50, 62, 20, Math.PI * 0.5, 1.3, -1)
    curl(g, 196, 44, 36, Math.PI, 1.7, 1)
    curl(g, 118, 206, 34, -Math.PI * 0.5, 1.6, -1)
    curl(g, 206, 178, 28, Math.PI * 0.3, 1.5, -1)
    g.lineWidth = 6
    curl(g, 226, -40, 20, 0, 1.4, 1)
    curl(g, 40, -214, 20, Math.PI * 0.5, 1.4, -1)
    curl(g, 222, -206, 24, Math.PI * 0.9, 1.4, 1)
    g.fillStyle = GLOW
    dot(g, 86, -8, 15)
    g.restore()
  }
  g.strokeStyle = GLOW
  g.lineWidth = 7
  path(g, [[0, -128], [16, -104], [0, -80], [-16, -104]], true)
}

/** 臉：眼睛的光、眼眶的線、眉毛、從眼角往下的淚痕、額頭的星（`face.ts` 的座標，單位公尺） */
function face(g: Pen) {
  const at = (x: number, y: number): At => {
    const [u, v] = faceUv(x, y)
    return [(u - 0.5) * CELL, (0.5 - v) * CELL]
  }
  const curve = (f: (t: number) => At, n = 24): At[] => Array.from({ length: n + 1 }, (_, i) => f(i / n))
  g.lineCap = g.lineJoin = 'round'
  for (const side of [1, -1] as const) {
    // 眼睛：內眼角低、外眼角往上挑的一道縫
    const lid = (t: number, up: number): At => {
      const x = EYE.x + (t - 0.5) * 0.62
      const slant = (t - 0.42) * 0.17
      const open = Math.sin(Math.PI * t ** 0.86)
      return at(side * x, EYE.y - 0.035 + slant + open * (up > 0 ? 0.062 : -0.075))
    }
    const eye = [...curve((t) => lid(t, 1)), ...curve((t) => lid(1 - t, -1))]
    g.fillStyle = GLOW
    g.beginPath()
    eye.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)))
    g.fill()
    g.strokeStyle = GROOVE
    g.lineWidth = 5
    path(g, eye, true)
    g.lineWidth = 4
    path(g, curve((t) => at(side * (0.2 + t * 0.78), 0.36 + t * 0.2 - Math.max(0, t - 0.8) * 0.5)))
    path(g, curve((t) => at(side * (0.24 + t * 0.7), 0.44 + t * 0.2 - Math.max(0, t - 0.8) * 0.5)))
    // 眼尾拉出去、往下的一道光
    g.strokeStyle = GLOW
    g.lineWidth = 4.5
    path(g, curve((t) => at(side * (0.55 + 0.16 * Math.sin(t * 2.6)), 0.02 - t * 1.02)))
    g.lineWidth = 3.5
    path(g, curve((t) => at(side * (0.72 + 0.2 * Math.sin(t * 2.4)), 0.04 - t * 0.62)))
  }
  // 額頭的星和兩道往上的線
  g.strokeStyle = g.fillStyle = GLOW
  g.lineWidth = 4
  path(g, [at(0, 1.18), at(0.09, 0.98), at(0, 0.72), at(-0.09, 0.98)], true)
  for (const side of [1, -1]) path(g, curve((t) => at(side * (0.18 + 0.52 * t), 0.86 + 0.42 * Math.sin(t * 1.5))))
  // 下巴的一道直線
  path(g, [at(0, -1.2), at(0, -1.62)])
}

/** 掌心的星陣：一圈字、兩個交疊的四方形 */
function sigil(g: Pen) {
  const rnd = random(913)
  g.strokeStyle = g.fillStyle = GLOW
  for (const [r, w] of [[238, 7], [186, 5], [70, 5], [30, 7]] as const) {
    g.lineWidth = w
    ring(g, 0, 0, r)
  }
  g.lineWidth = 6
  for (const turn of [0, Math.PI / 4]) path(g, [0, 1, 2, 3].map((i) => polar(184, turn + (i * Math.PI) / 2)), true)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2
    dot(g, ...polar(184, a), 11)
    path(g, [polar(74, a + Math.PI / 8), polar(118, a + Math.PI / 8)])
  }
  g.lineWidth = 4.5
  for (let i = 0; i < 24; i++) {
    const a = ((i + 0.5) / 24) * Math.PI * 2
    path(g, [polar(198, a - 0.05), polar(226, a - 0.05)])
    if (rnd() < 0.7) path(g, [polar(rnd() < 0.5 ? 200 : 224, a - 0.05), polar(212 + rnd() * 10, a + 0.055)])
    if (rnd() < 0.5) path(g, [polar(200, a + 0.05), polar(222, a + 0.05)])
  }
}

// 畫布上的線 → 刻痕邊緣的斜面、深度、發光（線的邊稍微化開，刻痕才有斜面）
export const cutFragment = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tIn;
  const vec2 T = vec2( ${(1 / WIDTH).toFixed(8)}, ${(1 / HEIGHT).toFixed(8)} );
  float deep( vec2 o ) {
    vec2 a = texture2D( tIn, vUv + o * T ).rg;
    return max( a.r, a.g * 0.8 );
  }
  void main() {
    float mid = 0.0;
    vec2 slope = vec2( 0.0 );
    float total = 0.0;
    for ( int y = -2; y <= 2; y++ ) for ( int x = -2; x <= 2; x++ ) {
      vec2 o = vec2( x, y );
      float w = exp( -dot( o, o ) * 0.35 );
      float d = deep( o );
      mid += d * w;
      slope += o * d * w;
      total += w;
    }
    slope *= 0.62;
    slope /= sqrt( 1.0 + dot( slope, slope ) );
    gl_FragColor = vec4( slope * 0.5 + 0.5, mid / total, texture2D( tIn, vUv ).g );
  }
`

export function createOrnament(renderer: WebGLRenderer): WebGLRenderTarget {
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const g = canvas.getContext('2d')!
  g.fillStyle = '#000'
  g.fillRect(0, 0, WIDTH, HEIGHT)
  g.globalCompositeOperation = 'lighter'
  ;[ticks, meander, glyphs, cloud].forEach((draw, i) => draw(g, i * ROW))
  ;[stars, beast, face, sigil].forEach((draw, i) => {
    g.save()
    g.beginPath()
    g.rect(i * CELL, HEIGHT / 2, CELL, CELL)
    g.clip()
    g.translate((i + 0.5) * CELL, HEIGHT / 2 + CELL / 2)
    draw(g)
    g.restore()
  })
  const lines = new CanvasTexture(canvas)
  lines.colorSpace = NoColorSpace
  // 畫布的上面就是貼圖的 v = 0（著色器裡照這樣找）
  lines.flipY = false
  lines.generateMipmaps = false
  lines.minFilter = LinearFilter
  lines.wrapS = RepeatWrapping
  const out = drawTexture(renderer, cutFragment, WIDTH, HEIGHT, lines)
  lines.dispose()
  return out
}
