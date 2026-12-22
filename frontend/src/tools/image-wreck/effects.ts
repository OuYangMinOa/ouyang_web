import { canvasToBlob } from '../image-kit/files'
import { newCanvas } from '../kit/canvas'
import type { Rng } from '../kit/random'

type Canvas = HTMLCanvasElement
/** level 是 1～10 */
type Effect = (source: Canvas, level: number, rng: Rng) => Canvas | Promise<Canvas>

const ctxOf = (c: Canvas) => c.getContext('2d', { willReadFrequently: true })!
const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v)

function scaled(source: Canvas, w: number, h: number, smooth = true): Canvas {
  const { canvas, ctx } = newCanvas(w, h, true)
  ctx.imageSmoothingEnabled = smooth
  ctx.imageSmoothingQuality = 'medium'
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}

/** 每個像素改一次；fn 直接改陣列 */
function pixels(source: Canvas, fn: (d: Uint8ClampedArray, i: number, x: number, y: number) => void): Canvas {
  const { width, height } = source
  const image = ctxOf(source).getImageData(0, 0, width, height)
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4) fn(image.data, i, x, y)
  const { canvas, ctx } = newCanvas(width, height, true)
  ctx.putImageData(image, 0, 0)
  return canvas
}

/** 真的存成很爛的 JPG 再打開，方塊和色塊都是貨真價實的 */
async function jpeg(source: Canvas, quality: number): Promise<Canvas> {
  const bitmap = await createImageBitmap(await canvasToBlob(source, 'image/jpeg', quality))
  const { canvas, ctx } = newCanvas(source.width, source.height, true)
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvas
}

function sharpen(source: Canvas, amount: number): Canvas {
  const { width, height } = source
  const src = ctxOf(source).getImageData(0, 0, width, height).data
  return pixels(source, (d, i, x, y) => {
    if (x === 0 || y === 0 || x === width - 1 || y === height - 1) return
    for (let c = 0; c < 3; c++) {
      const v = src[i + c]
      d[i + c] = clamp(v + amount * (4 * v - src[i + c - 4] - src[i + c + 4] - src[i + c - width * 4] - src[i + c + width * 4]))
    }
  })
}

const gray = (d: Uint8ClampedArray, i: number) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
const two = (n: number) => String(n).padStart(2, '0')

export const EFFECTS: { id: string; name: string; icon: string; note: string; run: Effect }[] = [
  {
    id: 'patina', name: '電子包漿', icon: '🏺', note: '在群組裡轉傳了八百次，每一次都存成 JPG，還被不同的軟體截圖過。',
    async run(source, level, rng) {
      let c = source
      const { width, height } = source
      for (let i = 0; i < level + 1; i++) {
        const k = rng.range(0.42, 0.8)
        c = scaled(scaled(c, width * k, height * k), width, height)
        // 每轉一次就偏綠一點，這是真實世界裡 YUV 換來換去的後遺症
        c = pixels(c, (d, j) => {
          d[j] = clamp((d[j] - 128) * 1.045 + 126)
          d[j + 1] = clamp((d[j + 1] - 128) * 1.045 + 130.5)
          d[j + 2] = clamp((d[j + 2] - 128) * 1.045 + 124.5)
        })
        c = await jpeg(sharpen(c, 0.16), rng.range(0.08, 0.3))
      }
      return c
    },
  },
  {
    id: 'fried', name: '油炸', icon: '🍤', note: '顏色和對比開到最大，再丟進油鍋。迷因圖的最終型態。',
    async run(source, level, rng) {
      const s = 1 + level * 0.32
      let c = pixels(source, (d, i) => {
        const g = gray(d, i)
        const n = (rng.next() - 0.5) * level * 7
        d[i] = clamp((g + (d[i] - g) * s - 118) * (1 + level * 0.16) + 150 + n)
        d[i + 1] = clamp((g + (d[i + 1] - g) * s - 128) * (1 + level * 0.14) + 122 + n)
        d[i + 2] = clamp((g + (d[i + 2] - g) * s - 140) * (1 + level * 0.12) + 92 + n)
      })
      c = sharpen(c, 0.25 + level * 0.1)
      return jpeg(await jpeg(c, 0.12), Math.max(0.02, 0.2 - level * 0.018))
    },
  },
  {
    id: 'glitch', name: '訊號故障', icon: '📺', note: '紅色、綠色、藍色各走各的路，中間還被切成一條一條。',
    run(source, level, rng) {
      const { width: W, height: H } = source
      const src = ctxOf(source).getImageData(0, 0, W, H).data
      const shift = Math.round(W * 0.004 * level)
      const row = new Int32Array(H)
      for (let y = 0; y < H; ) {
        const h = Math.ceil(rng.range(2, H * 0.06))
        const move = rng.chance(0.12 + level * 0.05) ? Math.round(rng.range(-1, 1) * W * 0.02 * level) : 0
        for (let k = 0; k < h && y < H; k++, y++) row[y] = move
      }
      let c = pixels(source, (d, i, x, y) => {
        const at = (dx: number) => (y * W + ((x + row[y] + dx + W * 2) % W)) * 4
        d[i] = src[at(shift)]
        d[i + 1] = src[at(0) + 1]
        d[i + 2] = src[at(-shift) + 2]
        if (y % 3 === 0) for (let k = 0; k < 3; k++) d[i + k] *= 0.86
      })
      // 幾塊區域被放錯位置、換成反色
      const { canvas, ctx } = newCanvas(W, H, true)
      ctx.drawImage(c, 0, 0)
      for (let n = 0; n < level * 1.6; n++) {
        const w = rng.range(W * 0.05, W * 0.35)
        const h = rng.range(H * 0.01, H * 0.05)
        const x = rng.range(0, W - w)
        const y = rng.range(0, H - h)
        ctx.globalCompositeOperation = rng.chance(0.25) ? 'difference' : 'source-over'
        if (rng.chance(0.3)) {
          ctx.fillStyle = rng.pick(['#00ffd5', '#ff0062', '#fff200', '#ffffff'])
          ctx.globalAlpha = 0.7
          ctx.fillRect(x, y, w, h)
          ctx.globalAlpha = 1
        } else ctx.drawImage(c, rng.range(0, W - w), rng.range(0, H - h), w, h, x, y, w, h)
      }
      c = canvas
      return c
    },
  },
  {
    id: 'vhs', name: '錄影帶', icon: '📼', note: '從衣櫃深處翻出來的 VHS，旁邊那捲寫著「幼稚園畢業典禮」。',
    run(source, level, rng) {
      const { width: W, height: H } = source
      // 錄影帶的顏色解析度很低：顏色糊掉、往右偏，亮度還算清楚
      const soft = ctxOf(scaled(scaled(source, W / (4 + level), H / 2), W, H)).getImageData(0, 0, W, H).data
      const drift = Math.round(W * 0.003 * level)
      const wave = Array.from({ length: H }, (_, y) => Math.round(Math.sin(y / 23) * level * 0.35 + (rng.chance(0.02 * level) ? rng.range(-8, 8) * level * 0.4 : 0)))
      const band = H * rng.range(0.8, 0.9)
      const src = ctxOf(source).getImageData(0, 0, W, H).data
      const c = pixels(source, (d, i, x, y) => {
        const tear = y > band ? Math.round(((y - band) / (H - band)) * level * 6 * Math.sin(y * 1.7)) : 0
        const xx = Math.max(0, Math.min(W - 1, x + wave[y] + tear))
        const a = (y * W + xx) * 4
        const b = (y * W + Math.max(0, xx - drift)) * 4
        const luma = gray(src as Uint8ClampedArray, a)
        const g = gray(soft as Uint8ClampedArray, b)
        const n = (rng.next() - 0.5) * level * (y > band ? 14 : 4)
        const line = y % 2 ? 0.92 : 1
        d[i] = clamp((luma + (soft[b] - g) * 1.35 + n + 10) * line)
        d[i + 1] = clamp((luma + (soft[b + 1] - g) * 1.2 + n + 4) * line)
        d[i + 2] = clamp((luma + (soft[b + 2] - g) * 1.35 + n + 14) * line)
      })
      const ctx = ctxOf(c)
      const s = H / 16
      ctx.font = `700 ${s}px "Cascadia Mono", Consolas, monospace`
      ctx.fillStyle = 'rgba(255,255,255,0.92)'
      ctx.shadowColor = 'rgba(0,0,0,0.6)'
      ctx.shadowOffsetX = 2
      ctx.shadowOffsetY = 2
      ctx.textBaseline = 'top'
      ctx.fillText('PLAY ▶', s * 0.8, s * 0.7)
      ctx.textBaseline = 'bottom'
      ctx.fillText('1998. 6.27', s * 0.8, H - s * 1.7)
      ctx.fillText('AM 10:42', s * 0.8, H - s * 0.6)
      ctx.shadowColor = 'transparent'
      return c
    },
  },
  {
    id: 'cctv', name: '監視器', icon: '📹', note: '記者會上放大再放大，還是只看得出是一個人。',
    async run(source, level, rng) {
      const { width: W, height: H } = source
      const low = scaled(source, W / (1.6 + level * 0.55), H / (1.6 + level * 0.55))
      const c = pixels(scaled(await jpeg(low, 0.22), W, H, false), (d, i, x, y) => {
        const far = Math.hypot(x / W - 0.5, y / H - 0.5)
        const v = clamp((gray(d, i) * 0.92 + (rng.next() - 0.5) * 30 - 10) * (1.12 - far * 0.9) * (y % 4 < 2 ? 1 : 0.9))
        d[i] = v * 0.9
        d[i + 1] = v
        d[i + 2] = v * 0.92
      })
      const ctx = ctxOf(c)
      const now = new Date()
      const s = H / 20
      ctx.font = `700 ${s}px "Cascadia Mono", Consolas, monospace`
      ctx.fillStyle = '#ffffff'
      ctx.strokeStyle = 'rgba(0,0,0,0.75)'
      ctx.lineWidth = s / 6
      const put = (t: string, x: number, y: number, align: CanvasTextAlign) => {
        ctx.textAlign = align
        ctx.strokeText(t, x, y)
        ctx.fillText(t, x, y)
      }
      put(`${now.getFullYear()}/${two(now.getMonth() + 1)}/${two(now.getDate())} ${two(now.getHours())}:${two(now.getMinutes())}:${two(now.getSeconds())}`, s, s * 1.6, 'left')
      put('CAM 03', W - s, s * 1.6, 'right')
      ctx.fillStyle = '#ff3b30'
      ctx.beginPath()
      ctx.arc(W - s * 5.6, H - s * 1.35, s * 0.32, 0, 7)
      ctx.fill()
      ctx.fillStyle = '#ffffff'
      put('REC', W - s, H - s, 'right')
      return c
    },
  },
  {
    id: 'fax', name: '傳真', icon: '📠', note: '「有收到嗎？」「有，但是都黑黑的。」',
    run(source, level, rng) {
      const k = Math.max(0.22, 0.62 - level * 0.04)
      const small = scaled(source, source.width * k, source.height * k)
      const { width: w, height: h } = small
      const src = ctxOf(small).getImageData(0, 0, w, h).data
      const tone = new Float32Array(w * h)
      for (let i = 0; i < tone.length; i++) tone[i] = (gray(src, i * 4) - 128) * 1.35 + 140
      const streaks = Array.from({ length: Math.round(level * 0.7) }, () => Math.floor(rng.range(0, w)))
      // Floyd–Steinberg 抖動：只有黑和白，用點的疏密假裝灰色
      const c = pixels(small, (d, i, x, y) => {
        const p = y * w + x
        const v = tone[p] > 128 ? 255 : 0
        const e = tone[p] - v
        if (x + 1 < w) tone[p + 1] += (e * 7) / 16
        if (y + 1 < h) {
          if (x) tone[p + w - 1] += (e * 3) / 16
          tone[p + w] += (e * 5) / 16
          if (x + 1 < w) tone[p + w + 1] += e / 16
        }
        const dirt = rng.next() < level * 0.0012 || streaks.includes(x)
        const ink = dirt ? 40 : v ? 246 : 34
        d[i] = ink
        d[i + 1] = ink
        d[i + 2] = ink + (v && !dirt ? -8 : 6)
      })
      return scaled(c, source.width, source.height, false)
    },
  },
  {
    id: 'melt', name: '融化', icon: '🫠', note: '像素照明暗排隊往下流。像週一早上的你。',
    run(source, level) {
      const { width: W, height: H } = source
      const image = ctxOf(source).getImageData(0, 0, W, H)
      const px = new Uint32Array(image.data.buffer)
      const light = (v: number) => 0.299 * (v & 255) + 0.587 * ((v >> 8) & 255) + 0.114 * ((v >> 16) & 255)
      const low = 118 - level * 9
      const high = 150 + level * 11
      const most = Math.round(H * 0.075 * level)
      for (let x = 0; x < W; x++) {
        for (let y = 0; y < H; ) {
          while (y < H && (light(px[y * W + x]) < low || light(px[y * W + x]) > high)) y++
          const from = y
          while (y < H && y - from < most && light(px[y * W + x]) >= low && light(px[y * W + x]) <= high) y++
          if (y - from < 4) continue
          const run = Array.from({ length: y - from }, (_, k) => px[(from + k) * W + x]).sort((a, b) => light(b) - light(a))
          run.forEach((v, k) => (px[(from + k) * W + x] = v))
        }
      }
      const { canvas, ctx } = newCanvas(W, H, true)
      ctx.putImageData(image, 0, 0)
      return canvas
    },
  },
  {
    id: 'phone', name: '2004 年的手機', icon: '📱', note: '十三萬畫素，傳一張圖要用紅外線對準三分鐘，還不能動。',
    async run(source, level) {
      const w = Math.round(190 - level * 13)
      const small = scaled(source, w, (w * source.height) / source.width)
      const steps = Math.max(3, 9 - level * 0.6)
      const c = pixels(await jpeg(small, 0.35), (d, i, x, y) => {
        const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5][(y % 4) * 4 + (x % 4)] / 16 - 0.47
        for (let k = 0; k < 3; k++) d[i + k] = clamp(Math.round((d[i + k] / 255) * steps + bayer) * (255 / steps) + (k === 2 ? 14 : 4))
      })
      return scaled(c, source.width, source.height, false)
    },
  },
  {
    id: 'print', name: '廟口傳單', icon: '🗞️', note: '四色印刷沒對準，網點大到可以用手指摸到。',
    run(source, level) {
      const { width: W, height: H } = source
      const cell = 5 + level * 1.3
      const src = ctxOf(source).getImageData(0, 0, W, H).data
      const { canvas, ctx } = newCanvas(W, H, true)
      ctx.fillStyle = '#f7f1e1'
      ctx.fillRect(0, 0, W, H)
      ctx.globalCompositeOperation = 'multiply'
      const off = level * 0.45
      for (const [ink, angle, channel, dx, dy] of [['#00a5d8', 15, 0, -off, off * 0.4], ['#e5127d', 75, 1, off, off * 0.7], ['#ffe100', 0, 2, 0, -off], ['#1c1a1a', 45, 3, 0, 0]] as const) {
        const t = (angle * Math.PI) / 180
        const cos = Math.cos(t)
        const sin = Math.sin(t)
        const reach = Math.hypot(W, H) / 2 + cell
        ctx.fillStyle = ink
        ctx.beginPath()
        for (let u = -reach; u < reach; u += cell)
          for (let v = -reach; v < reach; v += cell) {
            const x = W / 2 + u * cos - v * sin
            const y = H / 2 + u * sin + v * cos
            if (x < 0 || y < 0 || x >= W || y >= H) continue
            const i = ((y | 0) * W + (x | 0)) * 4
            const k = 1 - Math.max(src[i], src[i + 1], src[i + 2]) / 255
            const amount = channel === 3 ? k * 0.85 : 1 - src[i + channel] / 255 - k * 0.6
            const r = Math.sqrt(Math.max(0, amount)) * cell * 0.68
            if (r < 0.4) continue
            ctx.moveTo(x + dx + r, y + dy)
            ctx.arc(x + dx, y + dy, r, 0, 7)
          }
        ctx.fill()
      }
      ctx.globalCompositeOperation = 'source-over'
      return canvas
    },
  },
  {
    id: 'blur', name: '手震', icon: '🫨', note: '「好了我要拍了喔……欸剛剛是誰推我！」',
    run(source, level, rng) {
      const { width: W, height: H } = source
      const { canvas, ctx } = newCanvas(W, H, true)
      const n = 26
      let x = 0
      let y = 0
      let vx = rng.range(-1, 1)
      let vy = rng.range(-1, 1)
      const zoom = 1 + level * 0.012
      for (let i = 0; i < n; i++) {
        vx += rng.range(-0.5, 0.5)
        vy += rng.range(-0.5, 0.5)
        x += vx * level * W * 0.0009
        y += vy * level * W * 0.0009
        ctx.globalAlpha = 1 / (i + 1)
        ctx.drawImage(source, x - (W * (zoom - 1)) / 2, y - (H * (zoom - 1)) / 2, W * zoom, H * zoom)
      }
      ctx.globalAlpha = 1
      return canvas
    },
  },
]
