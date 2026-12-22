// 把一串畫面編成 GIF：中位切分挑出 255 個顏色，再用 LZW 壓縮。全部在瀏覽器裡做

export type GifFrame = {
  image: ImageData
  /** 這一格停多久，毫秒；GIF 的單位是 10 毫秒，低於 20 瀏覽器會自己放慢 */
  delay: number
}

export function encodeGif(frames: readonly GifFrame[], { transparent = false }: { transparent?: boolean } = {}): Blob {
  const { width, height } = frames[0].image
  const { palette, indexOf } = quantize(frames, transparent)
  const out = new Bytes()
  out.text('GIF89a')
  out.word(width)
  out.word(height)
  out.push(0xf7, 0, 0)
  out.push(...palette)
  // 一直重複播放
  out.push(0x21, 0xff, 11)
  out.text('NETSCAPE2.0')
  out.push(3, 1, 0, 0, 0)

  const pixels = new Uint8Array(width * height)
  for (const { image, delay } of frames) {
    const { data } = image
    for (let i = 0; i < pixels.length; i++) {
      const p = i * 4
      pixels[i] = transparent && data[p + 3] < 128 ? 255 : indexOf(data[p], data[p + 1], data[p + 2])
    }
    out.push(0x21, 0xf9, 4, transparent ? 0b1001 : 0b100)
    out.word(Math.max(2, Math.round(delay / 10)))
    out.push(transparent ? 255 : 0, 0, 0x2c)
    out.word(0)
    out.word(0)
    out.word(width)
    out.word(height)
    out.push(0)
    lzw(out, pixels)
  }
  out.push(0x3b)
  return new Blob([out.done()], { type: 'image/gif' })
}

class Bytes {
  private buffer = new Uint8Array(1 << 16)
  private length = 0
  push(...values: number[]) {
    for (const v of values) {
      if (this.length === this.buffer.length) {
        const bigger = new Uint8Array(this.buffer.length * 2)
        bigger.set(this.buffer)
        this.buffer = bigger
      }
      this.buffer[this.length++] = v
    }
  }
  word(v: number) {
    this.push(v & 255, v >> 8)
  }
  text(s: string) {
    for (const ch of s) this.push(ch.charCodeAt(0))
  }
  done() {
    return this.buffer.slice(0, this.length)
  }
}

/** 顏色先併成 15 位元（每個通道 32 階）統計，再一直把最值得分的那一箱切成兩半 */
function quantize(frames: readonly GifFrame[], transparent: boolean) {
  const count = new Float64Array(32768)
  const sum = [new Float64Array(32768), new Float64Array(32768), new Float64Array(32768)]
  const total = frames.reduce((n, f) => n + f.image.data.length / 4, 0)
  // 畫面很多時抽樣就夠了
  const step = Math.max(1, Math.floor(total / 1_500_000)) * 4
  for (const { image } of frames) {
    const { data } = image
    for (let p = 0; p < data.length; p += step) {
      if (transparent && data[p + 3] < 128) continue
      const k = ((data[p] >> 3) << 10) | ((data[p + 1] >> 3) << 5) | (data[p + 2] >> 3)
      count[k]++
      sum[0][k] += data[p]
      sum[1][k] += data[p + 1]
      sum[2][k] += data[p + 2]
    }
  }

  type Box = { bins: number[]; weight: number; axis: number; score: number }
  const channel = (k: number, axis: number) => (k >> (10 - axis * 5)) & 31
  const box = (bins: number[]): Box => {
    let weight = 0
    let axis = 0
    let range = 0
    for (const k of bins) weight += count[k]
    for (let a = 0; a < 3; a++) {
      let lo = 31
      let hi = 0
      for (const k of bins) {
        const v = channel(k, a)
        if (v < lo) lo = v
        if (v > hi) hi = v
      }
      if (hi - lo > range) {
        range = hi - lo
        axis = a
      }
    }
    return { bins, weight, axis, score: range * Math.sqrt(weight) }
  }
  const used: number[] = []
  for (let k = 0; k < 32768; k++) if (count[k] > 0) used.push(k)
  const boxes = [box(used)]
  while (boxes.length < 255) {
    let best = 0
    for (let i = 1; i < boxes.length; i++) if (boxes[i].score > boxes[best].score) best = i
    const b = boxes[best]
    if (!b || b.score === 0) break
    b.bins.sort((x, y) => channel(x, b.axis) - channel(y, b.axis))
    let seen = 0
    let cut = 1
    for (; cut < b.bins.length - 1; cut++) {
      seen += count[b.bins[cut - 1]]
      if (seen >= b.weight / 2 && channel(b.bins[cut], b.axis) !== channel(b.bins[cut - 1], b.axis)) break
    }
    boxes.splice(best, 1, box(b.bins.slice(0, cut)), box(b.bins.slice(cut)))
  }

  const palette = new Uint8Array(768)
  boxes.forEach((b, i) => {
    if (b.weight === 0) return
    for (let a = 0; a < 3; a++) palette[i * 3 + a] = Math.round(b.bins.reduce((n, k) => n + sum[a][k], 0) / b.weight)
  })

  const cache = new Int16Array(32768).fill(-1)
  const indexOf = (r: number, g: number, b: number): number => {
    const k = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)
    if (cache[k] >= 0) return cache[k]
    let best = 0
    let near = Infinity
    for (let i = 0; i < boxes.length; i++) {
      const d = (palette[i * 3] - r) ** 2 * 0.3 + (palette[i * 3 + 1] - g) ** 2 * 0.59 + (palette[i * 3 + 2] - b) ** 2 * 0.11
      if (d < near) {
        near = d
        best = i
      }
    }
    cache[k] = best
    return best
  }
  return { palette, indexOf }
}

function lzw(out: Bytes, pixels: Uint8Array) {
  const CLEAR = 256
  const END = 257
  out.push(8)
  let size = 9
  let next = END + 1
  const seen = new Map<number, number>()
  const block: number[] = []
  const flush = () => {
    if (block.length === 0) return
    out.push(block.length, ...block)
    block.length = 0
  }
  let bits = 0
  let held = 0
  const emit = (code: number) => {
    bits |= code << held
    held += size
    while (held >= 8) {
      block.push(bits & 255)
      if (block.length === 255) flush()
      bits >>>= 8
      held -= 8
    }
  }

  emit(CLEAR)
  let prefix = pixels[0]
  for (let i = 1; i < pixels.length; i++) {
    const key = (prefix << 8) | pixels[i]
    const known = seen.get(key)
    if (known !== undefined) {
      prefix = known
      continue
    }
    emit(prefix)
    if (next < 4096) {
      // 解碼的一方會慢一步建表，所以是「即將放不下」時才加長
      if (next === 1 << size) size++
      seen.set(key, next++)
    } else {
      emit(CLEAR)
      seen.clear()
      size = 9
      next = END + 1
    }
    prefix = pixels[i]
  }
  emit(prefix)
  emit(END)
  if (held > 0) block.push(bits & 255)
  flush()
  out.push(0)
}
