// 圖 → 聲音：每一列是一個頻率、每一欄是一小段時間，亮的地方就讓那個頻率大聲一點。
// 聲音 → 圖：一小段一小段做傅立葉轉換，看每個頻率有多大聲（頻譜圖）

export const RATE = 44100
/** 圖畫在這個頻率範圍裡；太高的頻率被壓縮成 MP3 會不見 */
export const LOW = 250
export const HIGH = 10500
/** 圖拆成幾欄幾列 */
export const COLS = 300
export const ROWS = 150
/** 最亮和最暗差幾分貝 */
const RANGE = 42

export type Levels = { w: number; h: number; /** 0～1，由上到下、由左到右 */ v: Float32Array }

export function encode({ w, h, v }: Levels, seconds: number): Float32Array<ArrayBuffer> {
  const n = Math.round(seconds * RATE)
  const out = new Float32Array(n)
  for (let r = 0; r < h; r++) {
    const step = (2 * Math.PI * (HIGH - ((HIGH - LOW) * (r + 0.5)) / h)) / RATE
    const cos = Math.cos(step)
    const sin = Math.sin(step)
    // 每個頻率從不同的地方開始，不然所有的波會同時衝到最高點
    const phase = (r * r * Math.PI) / h
    const loud = (c: number) => {
      const ink = v[r * w + Math.min(w - 1, c)]
      return ink < 0.03 ? 0 : 10 ** (((ink - 1) * RANGE) / 20)
    }
    for (let c = 0; c < w; c++) {
      const a = loud(c)
      const b = loud(c + 1)
      if (!a && !b) continue
      const from = Math.round((c * n) / w)
      const to = Math.round(((c + 1) * n) / w)
      let re = Math.cos(phase + step * from)
      let im = Math.sin(phase + step * from)
      const slope = (b - a) / (to - from)
      let amp = a
      for (let i = from; i < to; i++) {
        out[i] += im * amp
        amp += slope
        const next = re * cos - im * sin
        im = re * sin + im * cos
        re = next
      }
    }
  }
  let peak = 0
  for (const x of out) peak = Math.max(peak, Math.abs(x))
  const k = peak ? 0.8 / peak : 0
  // 頭尾淡入淡出，才不會「啪」一聲
  const fade = Math.round(RATE * 0.01)
  for (let i = 0; i < n; i++) out[i] *= k * Math.min(1, i / fade, (n - 1 - i) / fade)
  return out
}

const SIZE = 2048
const window = Float32Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE))
const turnCos = Float32Array.from({ length: SIZE / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / SIZE))
const turnSin = Float32Array.from({ length: SIZE / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / SIZE))

/** 快速傅立葉轉換，直接改 re、im */
function fft(re: Float32Array, im: Float32Array) {
  for (let i = 1, j = 0; i < SIZE; i++) {
    let bit = SIZE >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= SIZE; len <<= 1) {
    const half = len >> 1
    const skip = SIZE / len
    for (let i = 0; i < SIZE; i += len)
      for (let k = 0; k < half; k++) {
        const c = turnCos[k * skip]
        const s = turnSin[k * skip]
        const a = i + k
        const b = a + half
        const x = re[b] * c + im[b] * s
        const y = im[b] * c - re[b] * s
        re[b] = re[a] - x
        im[b] = im[a] - y
        re[a] += x
        im[a] += y
      }
  }
}

/** 整段聲音的頻譜圖 */
export function analyse(data: Float32Array, rate: number, w: number, h: number, top = HIGH + 1500): Levels {
  const v = new Float32Array(w * h)
  const re = new Float32Array(SIZE)
  const im = new Float32Array(SIZE)
  let loudest = -200
  for (let c = 0; c < w; c++) {
    const from = Math.round(((c + 0.5) * data.length) / w - SIZE / 2)
    for (let i = 0; i < SIZE; i++) re[i] = (data[from + i] ?? 0) * window[i]
    im.fill(0)
    fft(re, im)
    for (let r = 0; r < h; r++) {
      const bin = (((h - 0.5 - r) / h) * top * SIZE) / rate
      const a = Math.floor(bin)
      if (a + 1 >= SIZE / 2) {
        v[r * w + c] = -200
        continue
      }
      const power = (k: number) => re[k] * re[k] + im[k] * im[k]
      const db = 10 * Math.log10(power(a) + (power(a + 1) - power(a)) * (bin - a) + 1e-20)
      v[r * w + c] = db
      loudest = Math.max(loudest, db)
    }
  }
  for (let i = 0; i < v.length; i++) v[i] = Math.max(0, Math.min(1, (v[i] - loudest) / (RANGE + 4) + 1))
  return { w, h, v }
}

// 頻譜圖的配色：安靜是黑、大聲是亮黃。這是圖的內容，跟網站主題無關
const COLORS = [[6, 8, 20], [48, 18, 92], [150, 32, 108], [234, 92, 56], [252, 196, 76], [255, 252, 220]]
export const PALETTE = Uint8ClampedArray.from({ length: 256 * 3 }, (_, i) => {
  const p = (Math.floor(i / 3) / 255) * (COLORS.length - 1.0001)
  const k = Math.floor(p)
  return COLORS[k][i % 3] + (COLORS[k + 1][i % 3] - COLORS[k][i % 3]) * (p - k)
})

export function paintLevels({ w, h, v }: Levels, canvas: HTMLCanvasElement) {
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  const image = ctx.createImageData(w, h)
  for (let i = 0; i < v.length; i++) {
    const k = Math.round(v[i] * 255) * 3
    image.data[i * 4] = PALETTE[k]
    image.data[i * 4 + 1] = PALETTE[k + 1]
    image.data[i * 4 + 2] = PALETTE[k + 2]
    image.data[i * 4 + 3] = 255
  }
  ctx.putImageData(image, 0, 0)
}
