// 電視上播的節目。圖卡、天氣、乒乓球、收播是用畫布即時畫的；其他的是預先算好的短片（clips/，`scripts/calm/clips.py`）。
// 畫的時候不用管雪花、重影、掃描線，那些是訊號和映像管的事（looks.ts）。

export type Ctx = CanvasRenderingContext2D
/** 畫布的大小（4:3） */
export const W = 512
export const H = 384

export interface Programme {
  /** 轉盤上的字 */
  key: string
  name: string
  /** 天線左、右兩根各要離開直的幾弧度，收訊最好 */
  best: readonly [number, number]
  /** 黑白的 */
  mono?: boolean
  clip?: string
  draw?: (c: Ctx, t: number, dt: number) => void
  /** 節目的聲音（sfx/ 裡的檔名） */
  voice?: string
}

const KAI = '"DFKai-SB", "BiauKai", "TW-Kai", "Kaiti TC", STKaiti, KaiTi, serif'
const HEI = '"Microsoft JhengHei", "PingFang TC", "Noto Sans TC", "Heiti TC", sans-serif'
const MONO = '"Courier New", Courier, monospace'
const pad = (n: number) => String(n).padStart(2, '0')

function text(c: Ctx, s: string, x: number, y: number, size: number, color: string, options: { font?: string; align?: CanvasTextAlign; edge?: string; weight?: number } = {}) {
  const { font = HEI, align = 'center', edge, weight = 700 } = options
  c.font = `${weight} ${size}px ${font}`
  c.textAlign = align
  c.textBaseline = 'middle'
  if (edge) {
    c.lineJoin = 'round'
    c.strokeStyle = edge
    c.lineWidth = size * 0.2
    c.strokeText(s, x, y)
  }
  c.fillStyle = color
  c.fillText(s, x, y)
}

/** 不會動的部分只畫一次 */
function still(draw: (c: Ctx) => void): (c: Ctx) => void {
  let kept: HTMLCanvasElement | null = null
  return (c) => {
    if (!kept) {
      kept = document.createElement('canvas')
      kept.width = W
      kept.height = H
      draw(kept.getContext('2d')!)
    }
    c.drawImage(kept, 0, 0)
  }
}

// ───────────── 1 檢驗圖 ─────────────

const card = still((c) => {
  c.fillStyle = '#6f7378'
  c.fillRect(0, 0, W, H)
  c.strokeStyle = '#e9e9e9'
  c.lineWidth = 2
  c.beginPath()
  for (let x = 0; x <= W; x += 32) {
    c.moveTo(x, 0)
    c.lineTo(x, H)
  }
  for (let y = 0; y <= H; y += 32) {
    c.moveTo(0, y)
    c.lineTo(W, y)
  }
  c.stroke()
  for (let i = 0; i < 16; i++) {
    c.fillStyle = i % 2 ? '#111' : '#f4f4f4'
    c.fillRect(i * 32, 0, 32, 14)
    c.fillRect(i * 32, H - 14, 32, 14)
  }
  for (let i = 0; i < 12; i++) {
    c.fillStyle = i % 2 ? '#f4f4f4' : '#111'
    c.fillRect(0, i * 32, 14, 32)
    c.fillRect(W - 14, i * 32, 14, 32)
  }
  for (const [x, y] of [
    [62, 62],
    [W - 62, 62],
    [62, H - 62],
    [W - 62, H - 62],
  ]) {
    c.beginPath()
    c.arc(x, y, 30, 0, 7)
    c.stroke()
    c.beginPath()
    c.moveTo(x - 12, y)
    c.lineTo(x + 12, y)
    c.moveTo(x, y - 12)
    c.lineTo(x, y + 12)
    c.stroke()
  }
  c.save()
  c.beginPath()
  c.arc(W / 2, H / 2, 164, 0, 7)
  c.clip()
  c.fillStyle = '#f2f2f2'
  c.fillRect(0, 0, W, 104)
  const x0 = W / 2 - 168
  const bar = (list: string[], y: number, h: number) =>
    list.forEach((color, i) => {
      c.fillStyle = color
      c.fillRect(x0 + (i * 336) / list.length, y, 336 / list.length + 1, h)
    })
  bar(['#ececec', '#d8d312', '#17cfd2', '#17c930', '#cd22c9', '#cf1a1d', '#1a22c8'], 104, 92)
  // 越來越密的條紋：看得清到第幾格，就知道電視有多清楚
  c.fillStyle = '#808080'
  c.fillRect(0, 196, W, 44)
  ;[14, 10, 7, 5, 4, 3].forEach((step, i) => {
    c.fillStyle = '#fafafa'
    for (let x = 0; x < 50; x += step) c.fillRect(x0 + 12 + i * 54 + x, 200, step / 2, 36)
  })
  bar(['#000', '#2b2b2b', '#555', '#808080', '#aaa', '#d5d5d5', '#fff'], 240, 34)
  c.fillStyle = '#0a0a0a'
  c.fillRect(0, 274, W, 120)
  text(c, '歐陽電視台', W / 2, 74, 40, '#141414', { font: KAI })
  c.restore()
  c.lineWidth = 4
  c.beginPath()
  c.arc(W / 2, H / 2, 164, 0, 7)
  c.stroke()
})

function testCard(c: Ctx) {
  card(c)
  const d = new Date()
  text(c, `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`, W / 2, 303, 44, '#fff', { font: MONO })
}

// ───────────── 5 全室天氣預報 ─────────────

const ROOMS = [
  { name: '沙發', x: 96, y: 128, sky: 'sun', say: '26°' },
  { name: '廚房', x: 256, y: 128, sky: 'steam', say: '飄香' },
  { name: '書桌', x: 416, y: 128, sky: 'storm', say: '低氣壓' },
  { name: '床', x: 96, y: 248, sky: 'fog', say: '濃霧' },
  { name: '浴室', x: 256, y: 248, sky: 'rain', say: '陣雨' },
  { name: '冰箱', x: 416, y: 248, sky: 'snow', say: '4°' },
] as const
const NEWS = '床鋪一帶今晚有濃霧，明早能見度極低，請延後起床　　　書桌上空鋒面滯留，建議民眾避開　　　沙發附近天氣晴朗，適合發呆　　　冰箱裡有布丁，數量有限　　　'

const sheet = still((c) => {
  const sky = c.createLinearGradient(0, 0, 0, H)
  sky.addColorStop(0, '#0b2a78')
  sky.addColorStop(1, '#2f7fd0')
  c.fillStyle = sky
  c.fillRect(0, 0, W, H)
  // 八〇年代電腦字幕機的斜線
  c.strokeStyle = 'rgb(255 255 255 / .07)'
  c.lineWidth = 6
  for (let x = -H; x < W; x += 22) {
    c.beginPath()
    c.moveTo(x, H)
    c.lineTo(x + H, 0)
    c.stroke()
  }
  c.fillStyle = '#e4b21a'
  c.fillRect(0, 58, W, 5)
  text(c, '全室天氣預報', 34, 32, 34, '#fff', { align: 'left', edge: '#07153f' })
  for (const r of ROOMS) {
    c.fillStyle = 'rgb(6 20 66 / .55)'
    c.fillRect(r.x - 70, r.y - 52, 140, 108)
    c.strokeStyle = '#8fb8f2'
    c.lineWidth = 3
    c.strokeRect(r.x - 70, r.y - 52, 140, 108)
    text(c, r.name, r.x - 60, r.y - 34, 20, '#ffe27a', { align: 'left' })
    text(c, r.say, r.x, r.y + 38, 24, '#fff', { edge: '#07153f' })
  }
  c.fillStyle = '#07153f'
  c.fillRect(0, 322, W, 44)
})

function cloud(c: Ctx, x: number, y: number, color: string) {
  c.fillStyle = color
  c.beginPath()
  c.arc(x - 16, y + 4, 12, 0, 7)
  c.arc(x, y - 4, 17, 0, 7)
  c.arc(x + 18, y + 4, 13, 0, 7)
  c.rect(x - 18, y + 2, 38, 14)
  c.fill()
}

function weather(c: Ctx, t: number) {
  sheet(c)
  const d = new Date()
  text(c, `${d.getMonth() + 1} 月 ${d.getDate()} 日　${pad(d.getHours())}:${pad(d.getMinutes())}`, W - 26, 34, 20, '#fff', { align: 'right' })
  for (const r of ROOMS) {
    const { x } = r
    const y = r.y - 4
    if (r.sky === 'sun') {
      c.strokeStyle = '#ffd23a'
      c.lineWidth = 5
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + t * 0.5
        c.beginPath()
        c.moveTo(x + Math.cos(a) * 20, y + Math.sin(a) * 20)
        c.lineTo(x + Math.cos(a) * 28, y + Math.sin(a) * 28)
        c.stroke()
      }
      c.fillStyle = '#ffd23a'
      c.beginPath()
      c.arc(x, y, 15, 0, 7)
      c.fill()
    } else if (r.sky === 'steam') {
      c.strokeStyle = '#fff'
      c.lineWidth = 4
      for (const i of [-1, 0, 1]) {
        c.beginPath()
        for (let k = 0; k <= 12; k++) c.lineTo(x + i * 16 + Math.sin(k * 0.8 + t * 4 + i) * 4, y + 18 - k * 3.2)
        c.stroke()
      }
    } else if (r.sky === 'fog') {
      c.strokeStyle = '#dfe9f5'
      c.lineWidth = 5
      for (let i = 0; i < 4; i++) {
        const s = Math.sin(t * 0.9 + i * 1.7) * 8
        c.beginPath()
        c.moveTo(x - 30 + s, y - 16 + i * 11)
        c.lineTo(x + 30 + s, y - 16 + i * 11)
        c.stroke()
      }
    } else {
      cloud(c, x, y - 6, r.sky === 'storm' ? '#77808f' : '#f1f5fa')
      for (let i = 0; i < 5; i++) {
        const k = (t * (r.sky === 'snow' ? 0.5 : 1.6) + i * 0.37) % 1
        c.fillStyle = r.sky === 'snow' ? '#fff' : '#8fd0ff'
        if (r.sky !== 'storm') c.fillRect(x - 20 + i * 10, y + 10 + k * 14, 3, r.sky === 'snow' ? 3 : 7)
      }
      if (r.sky === 'storm' && t % 2.2 < 0.9) {
        c.fillStyle = '#ffe14d'
        c.beginPath()
        for (const [a, b] of [
          [2, 6],
          [-8, 20],
          [-1, 20],
          [-6, 32],
          [10, 14],
          [3, 14],
          [8, 6],
        ])
          c.lineTo(x + a, y + b)
        c.fill()
      }
    }
  }
  c.font = `700 24px ${HEI}`
  const wide = c.measureText(NEWS).width
  const x = W - ((t * 74) % wide)
  for (const k of [-1, 0, 1]) text(c, NEWS, x + k * wide, 345, 24, '#fff', { align: 'left' })
}

// ───────────── 8 乒乓球 ─────────────

export class Pong {
  /** 使用者的球拍要去哪裡（0～1）；null 就自己打 */
  aim: number | null = null
  onHit: (kind: 'wall' | 'bat' | 'miss') => void = () => {}
  private ball = { x: W / 2, y: H / 2, vx: 190, vy: 90 }
  private left = H / 2
  private right = H / 2
  private score = [0, 0]
  private wait = 0.8
  private lazy = 0

  readonly draw = (c: Ctx, t: number, dt: number) => {
    this.step(Math.min(dt, 0.05), t)
    c.fillStyle = '#0b0b0b'
    c.fillRect(0, 0, W, H)
    c.fillStyle = '#f2f2f2'
    c.fillRect(24, 26, W - 48, 7)
    c.fillRect(24, H - 33, W - 48, 7)
    for (let y = 40; y < H - 40; y += 24) c.fillRect(W / 2 - 3, y, 6, 13)
    text(c, String(this.score[0]), W / 2 - 70, 78, 66, '#f2f2f2', { font: MONO })
    text(c, String(this.score[1]), W / 2 + 70, 78, 66, '#f2f2f2', { font: MONO })
    c.fillRect(48, this.left - 29, 11, 58)
    c.fillRect(W - 59, this.right - 29, 11, 58)
    if (this.wait <= 0 || t % 0.3 < 0.18) c.fillRect(this.ball.x - 6, this.ball.y - 6, 12, 12)
    if (this.aim === null && t % 2 < 1.3) text(c, '手指或滑鼠放上來就能玩', W / 2, H - 62, 22, '#cfcfcf')
  }

  private step(dt: number, t: number) {
    const { ball } = this
    const go = (from: number, to: number, speed: number) => from + Math.max(-speed * dt, Math.min(speed * dt, to - from))
    const bound = (y: number) => Math.max(64, Math.min(H - 64, y))
    // 電腦看得到球但反應慢半拍，偶爾會漏
    if (ball.vx < 0) this.left = go(this.left, bound(ball.y + Math.sin(t * 1.7) * 26 + this.lazy), 205)
    this.right = this.aim === null ? go(this.right, bound(ball.vx > 0 ? ball.y + Math.sin(t * 1.3) * 20 : H / 2), 260) : go(this.right, bound(this.aim * H), 1100)
    if (this.wait > 0) {
      this.wait -= dt
      return
    }
    ball.x += ball.vx * dt
    ball.y += ball.vy * dt
    if (ball.y < 40 || ball.y > H - 40) {
      ball.y = Math.max(40, Math.min(H - 40, ball.y))
      ball.vy *= -1
      this.onHit('wall')
    }
    for (const [bat, x, dir] of [
      [this.left, 59, 1],
      [this.right, W - 59, -1],
    ] as const) {
      if ((ball.x - x) * dir < 6 && (ball.x - x) * dir > -16 && ball.vx * dir < 0 && Math.abs(ball.y - bat) < 37) {
        ball.vx = dir * Math.min(430, Math.abs(ball.vx) * 1.06)
        ball.vy = (ball.y - bat) * 6.4 + (Math.random() - 0.5) * 40
        this.lazy = (Math.random() - 0.5) * 50
        this.onHit('bat')
      }
    }
    if (ball.x < -10 || ball.x > W + 10) {
      const side = ball.x < 0 ? 1 : 0
      this.score[side]++
      if (this.score[side] > 9) this.score = [0, 0]
      Object.assign(ball, { x: W / 2, y: H / 2, vx: (side ? -1 : 1) * 190, vy: (Math.random() - 0.5) * 180 })
      this.wait = 1
      this.onHit('miss')
    }
  }
}

// ───────────── 9 收播 ─────────────

const STARS = Array.from({ length: 90 }, (_, i) => {
  const r = (k: number) => {
    const v = Math.sin((i + 1) * 127.1 + k * 311.7) * 43758.5453
    return v - Math.floor(v)
  }
  return { x: r(1) * W, y: r(2) * 230, s: 1 + r(3) * 2, p: r(4) * 7 }
})

const town = still((c) => {
  const sky = c.createLinearGradient(0, 0, 0, H)
  sky.addColorStop(0, '#0a1238')
  sky.addColorStop(0.7, '#27346f')
  sky.addColorStop(1, '#4b4a86')
  c.fillStyle = sky
  c.fillRect(0, 0, W, H)
  c.fillStyle = '#ffeeb0'
  c.beginPath()
  c.arc(398, 92, 40, 0, 7)
  c.fill()
  c.fillStyle = '#121a47'
  c.beginPath()
  c.arc(416, 80, 38, 0, 7)
  c.fill()
  c.fillStyle = '#1a2250'
  c.beginPath()
  c.moveTo(0, 300)
  for (let x = 0; x <= W; x += 8) c.lineTo(x, 272 + Math.sin(x * 0.013) * 22 + Math.sin(x * 0.031 + 1) * 10)
  c.lineTo(W, H)
  c.lineTo(0, H)
  c.fill()
})
const HOUSES = Array.from({ length: 11 }, (_, i) => ({ x: i * 49 - 14, w: 34 + ((i * 37) % 18), h: 42 + ((i * 53) % 46) }))

function goodnight(c: Ctx, t: number) {
  town(c)
  for (const s of STARS) {
    c.fillStyle = `rgb(255 255 240 / ${0.45 + 0.45 * Math.sin(t * 1.6 + s.p)})`
    c.fillRect(s.x, s.y, s.s, s.s)
  }
  const around = (t % 40) / 40
  HOUSES.forEach((h, i) => {
    const y = 352 - h.h
    c.fillStyle = '#0b1030'
    c.fillRect(h.x, y, h.w, H - y)
    c.beginPath()
    c.moveTo(h.x - 5, y)
    c.lineTo(h.x + h.w / 2, y - 18)
    c.lineTo(h.x + h.w + 5, y)
    c.fill()
    for (let k = 0; k < 2; k++) {
      // 一盞一盞關燈
      const off = 0.12 + (((i * 7 + k * 5) % 22) / 22) * 0.62
      if (around < off || around > 0.97) {
        c.fillStyle = '#ffc85a'
        c.fillRect(h.x + 7 + k * (h.w / 2 - 3), y + 12, 8, 10)
      }
    }
  })
  text(c, '今天的節目到此結束', W / 2, 150, 34, '#fff', { font: KAI, edge: '#0a1238' })
  text(c, '晚安', W / 2, 212, 58, '#ffeeb0', { font: KAI, edge: '#0a1238' })
}

// ───────────── U 藏起來的頻道 ─────────────

const LINES = ['呼叫　呼叫', '你把天線轉到這裡了', '沒有人這樣轉過', '今天也辛苦了', '先坐一下再走']

function secret(c: Ctx, t: number) {
  c.fillStyle = '#04120a'
  c.fillRect(0, 0, W, H)
  c.strokeStyle = '#3dff8a'
  c.lineWidth = 4
  c.beginPath()
  for (let x = 0; x <= W; x += 4) {
    const s = x / W + t * 0.35
    const k = s % 0.5
    const beat = k < 0.09 ? Math.sin((k / 0.09) * Math.PI * 4) * 60 * Math.sin((k / 0.09) * Math.PI) : 0
    c.lineTo(x, 276 - beat)
  }
  c.stroke()
  const i = Math.floor(t / 4) % LINES.length
  const line = LINES[i]
  const shown = line.slice(0, Math.floor((t % 4) * 9))
  text(c, shown + (t % 0.6 < 0.3 ? '_' : ''), W / 2, 142, 36, '#8dffbd', { font: KAI, edge: '#04120a' })
  text(c, 'CH U', 58, 46, 24, '#3dff8a', { font: MONO })
}

export const pong = new Pong()

const CLIPS = import.meta.glob<string>('./clips/*', { eager: true, query: '?url&no-inline', import: 'default' })
/** 瀏覽器放得出來的那一種：幾乎都放得出 MP4，少數沒有 H.264 的才用 WebM */
export function clipUrl(name: string): string | undefined {
  const mp4 = CLIPS[`./clips/${name}.mp4`]
  return mp4 && document.createElement('video').canPlayType('video/mp4; codecs="avc1.64001E"') ? mp4 : CLIPS[`./clips/${name}.webm`]
}

/** 轉盤上照順序：1～9、U */
export const PROGRAMMES: readonly Programme[] = [
  { key: '1', name: '檢驗圖', best: [-0.5, 0.6], draw: testCard, voice: 'tune' },
  { key: '2', name: '壁爐', best: [-0.6, 0.7], clip: 'fire', voice: 'burn' },
  { key: '3', name: '夜車', best: [-0.5, 0.55], clip: 'train', voice: 'train' },
  { key: '4', name: '老電影：他們來了', best: [-1.0, 0.3], mono: true, clip: 'saucer', voice: 'saucer' },
  { key: '5', name: '全室天氣預報', best: [-0.62, 0.52], draw: weather, voice: 'weather' },
  { key: '6', name: '水族箱', best: [-0.45, 0.66], clip: 'fish', voice: 'fish' },
  { key: '7', name: '早餐時間', best: [-0.25, 1.05], clip: 'bacon', voice: 'sizzle' },
  { key: '8', name: '乒乓球', best: [-0.55, 0.62], mono: true, draw: pong.draw },
  { key: '9', name: '收播', best: [-0.6, 0.6], draw: goodnight, voice: 'lullaby' },
  { key: 'U', name: '沒有節目', best: [-1.2, 1.2], draw: secret, voice: 'secret' },
]
