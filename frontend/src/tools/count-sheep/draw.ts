import { cssColor } from '../kit/canvas'

export type Kind = { id: string; weight: number; note?: string }

export const KINDS: readonly Kind[] = [
  { id: 'white', weight: 60 },
  { id: 'black', weight: 8, note: '一隻黑羊，牠覺得自己很酷。' },
  { id: 'cap', weight: 8, note: '戴著睡帽，比你還早準備好。' },
  { id: 'tired', weight: 7, note: '跳不動，在柵欄前睡了一下才走。' },
  { id: 'back', weight: 5, note: '倒著走的。不要問。' },
  { id: 'wolf', weight: 3, note: '那是狼。牠也睡不著，讓牠過。' },
  { id: 'alien', weight: 2, note: '綠色的，有天線。地球任務順利。' },
  { id: 'gold', weight: 1, note: '金羊！明天會有好事。' },
]

export function pickKind(): Kind {
  let left = Math.random() * KINDS.reduce((sum, k) => sum + k.weight, 0)
  return KINDS.find((k) => (left -= k.weight) < 0) ?? KINDS[0]
}

export function drawScene(ctx: CanvasRenderingContext2D, w: number, h: number, ground: number, fence: number, size: number, t: number) {
  const sky = ctx.createLinearGradient(0, 0, 0, h)
  sky.addColorStop(0, cssColor('--ww-night'))
  sky.addColorStop(1, cssColor('--ww-night-border'))
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = cssColor('--ww-night-text-h')
  for (let i = 0; i < 60; i++) {
    const a = Math.sin(i * 91.7) * 43758.5
    const b = Math.sin(i * 47.3) * 24634.6
    ctx.globalAlpha = 0.25 + 0.35 * (0.5 + 0.5 * Math.sin(t * 0.8 + i))
    ctx.fillRect((a - Math.floor(a)) * w, (b - Math.floor(b)) * ground * 0.8, 1.6, 1.6)
  }
  ctx.globalAlpha = 1
  ctx.fillStyle = cssColor('--ww-moon')
  ctx.beginPath()
  ctx.arc(w * 0.86, h * 0.2, size * 0.55, 0, 7)
  ctx.fill()

  ctx.fillStyle = cssColor('--ww-night-surface')
  ctx.beginPath()
  ctx.ellipse(w * 0.2, ground + h * 0.12, w * 0.6, h * 0.24, 0, 0, 7)
  ctx.fill()
  ctx.fillStyle = cssColor('--felt')
  ctx.beginPath()
  ctx.moveTo(0, h)
  ctx.lineTo(0, ground)
  ctx.quadraticCurveTo(w / 2, ground - h * 0.05, w, ground)
  ctx.lineTo(w, h)
  ctx.fill()

  ctx.strokeStyle = cssColor('--board')
  ctx.lineWidth = size * 0.11
  ctx.lineCap = 'round'
  ctx.beginPath()
  for (const x of [-0.42, 0, 0.42]) {
    ctx.moveTo(fence + x * size, ground + size * 0.1)
    ctx.lineTo(fence + x * size, ground - size * 0.72)
  }
  for (const y of [-0.2, -0.5]) {
    ctx.moveTo(fence - size * 0.6, ground + y * size)
    ctx.lineTo(fence + size * 0.6, ground + y * size)
  }
  ctx.stroke()
}

export function drawSheep(
  ctx: CanvasRenderingContext2D,
  s: { x: number; y: number; size: number; lift: number; tilt: number; walk: number; kind: Kind; asleep: boolean },
) {
  const { size, kind } = s
  // 場景永遠是晚上，所以只用深淺主題都差不多的顏色：白的用月光色、黑的用螢幕黑
  const white = cssColor('--ww-night-text-h')
  const wool = cssColor(kind.id === 'black' ? '--crt-bg' : kind.id === 'alien' ? '--crt-text' : kind.id === 'gold' ? '--ww-moon' : kind.id === 'wolf' ? '--ship' : '--ww-night-text-h')
  const skin = cssColor(kind.id === 'black' ? '--ww-night-surface' : kind.id === 'wolf' ? '--lot-10' : '--crt-bg')
  ctx.save()
  ctx.translate(s.x, s.y - s.lift)
  ctx.rotate(s.tilt)
  if (kind.id === 'back') ctx.scale(-1, 1)

  // 腳
  ctx.strokeStyle = skin
  ctx.lineWidth = size * 0.1
  ctx.lineCap = 'round'
  ctx.beginPath()
  ;[-0.36, -0.2, 0.18, 0.34].forEach((x, i) => {
    const swing = s.lift > 0 ? (i < 2 ? -0.2 : 0.2) : Math.sin(s.walk + i * 1.7) * 0.12
    ctx.moveTo(x * size, -size * 0.3)
    ctx.lineTo((x + swing) * size, 0)
  })
  ctx.stroke()

  // 羊毛
  ctx.fillStyle = wool
  ctx.beginPath()
  for (const [x, y, r] of [[-0.45, -0.55, 0.25], [-0.25, -0.78, 0.26], [0.05, -0.84, 0.28], [0.33, -0.74, 0.25], [0.45, -0.52, 0.22], [0.2, -0.38, 0.26], [-0.15, -0.36, 0.28], [0, -0.58, 0.34]]) {
    ctx.moveTo((x + r) * size, y * size)
    ctx.arc(x * size, y * size, r * size, 0, 7)
  }
  if (kind.id === 'black') {
    // 黑羊在晚上看不到，描一圈月光
    ctx.strokeStyle = cssColor('--ww-night-text')
    ctx.lineWidth = size * 0.06
    ctx.stroke()
  }
  ctx.fill()

  // 頭
  ctx.fillStyle = skin
  ctx.beginPath()
  ctx.ellipse(size * 0.66, -size * 0.72, size * 0.2, size * 0.24, 0.25, 0, 7)
  ctx.fill()
  ctx.beginPath()
  if (kind.id === 'wolf') {
    ctx.moveTo(size * 0.52, -size * 0.88)
    ctx.lineTo(size * 0.54, -size * 1.16)
    ctx.lineTo(size * 0.68, -size * 0.92)
    ctx.lineTo(size * 0.78, -size * 1.14)
    ctx.lineTo(size * 0.8, -size * 0.84)
  } else {
    ctx.ellipse(size * 0.48, -size * 0.8, size * 0.13, size * 0.06, -0.5, 0, 7)
    ctx.ellipse(size * 0.86, -size * 0.84, size * 0.11, size * 0.055, 0.5, 0, 7)
  }
  ctx.fill()
  if (kind.id !== 'wolf') {
    ctx.fillStyle = wool
    ctx.beginPath()
    ctx.arc(size * 0.62, -size * 0.95, size * 0.13, 0, 7)
    ctx.fill()
  }
  // 眼睛
  ctx.strokeStyle = white
  ctx.fillStyle = kind.id === 'wolf' ? cssColor('--crt-amber') : white
  ctx.lineWidth = size * 0.025
  ctx.beginPath()
  if (s.asleep || kind.id === 'cap') {
    ctx.arc(size * 0.7, -size * 0.74, size * 0.05, 0.2, 2.9)
    ctx.stroke()
  } else {
    ctx.arc(size * 0.7, -size * 0.76, size * 0.045, 0, 7)
    ctx.fill()
  }
  if (kind.id === 'cap') {
    ctx.fillStyle = cssColor('--lot-2')
    ctx.beginPath()
    ctx.moveTo(size * 0.45, -size * 0.9)
    ctx.quadraticCurveTo(size * 0.44, -size * 1.16, size * 0.2, -size * 1.14)
    ctx.quadraticCurveTo(size * 0.66, -size * 1.44, size * 0.86, -size * 0.94)
    ctx.quadraticCurveTo(size * 0.66, -size * 1.04, size * 0.45, -size * 0.9)
    ctx.fill()
    ctx.fillStyle = white
    ctx.beginPath()
    ctx.arc(size * 0.2, -size * 1.13, size * 0.07, 0, 7)
    ctx.fill()
  }
  if (kind.id === 'alien') {
    ctx.strokeStyle = skin
    ctx.fillStyle = cssColor('--crt-amber')
    for (const x of [0.56, 0.74]) {
      ctx.beginPath()
      ctx.moveTo(size * 0.65, -size * 0.98)
      ctx.lineTo(size * x, -size * 1.24)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(size * x, -size * 1.26, size * 0.045, 0, 7)
      ctx.fill()
    }
  }
  if (s.asleep) {
    ctx.fillStyle = cssColor('--ww-night-text-h')
    ctx.font = `600 ${size * 0.3}px ${cssColor('--sans')}`
    ctx.fillText('Z z z', size * 0.8, -size * 1.15)
  }
  ctx.restore()
}
