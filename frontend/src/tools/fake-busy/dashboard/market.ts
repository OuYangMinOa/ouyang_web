// 第三頁：市場風控。漲是紅、跌是綠，跟台灣的看盤軟體一樣
import { clamp, comma, dot, ease, label, lerp, tip, trace, wander, type MakeChart } from './plot'

/** 會影響行情的大事：文字、一次漲跌多少 */
const EVENTS: [text: string, push: number][] = [
  ['老闆出差', 7],
  ['臨時開會', -8],
  ['下午茶到了', 5],
  ['客戶說很急', -6],
  ['客戶說不急了', 4],
  ['網路斷線', 6],
  ['主管站在後面', -7],
  ['會議取消', 9],
  ['「有空嗎？」', -9],
]

/** K 線：最右邊那根一直在動，偶爾有大事把行情推一把 */
export const candles: MakeChart = (rng) => {
  type Bar = { open: number; high: number; low: number; close: number; volume: number; event?: string }
  const N = 84
  let price = 100
  let mood = 0
  const make = (): Bar => ({ open: price, high: price, low: price, close: price, volume: 0 })
  const tick = (b: Bar) => {
    mood = mood * 0.97 + (rng.next() - 0.5) * 0.12 + (100 - price) * 0.0016
    price = clamp(price + mood * 0.22 + (rng.next() - 0.5) * 0.85, 55, 160)
    b.close = price
    b.high = Math.max(b.high, price)
    b.low = Math.min(b.low, price)
    b.volume += rng.range(0.2, 1) * (1 + Math.abs(mood) * 2)
  }
  /** 出事了：在這根上面插一支旗子，行情跟著衝 */
  const happen = (b: Bar) => {
    const [text, push] = rng.pick(EVENTS)
    b.event = text
    mood += push * 0.34
  }
  const bars = Array.from({ length: N + 30 }, (_, i) => {
    const b = make()
    if (i > 40 && i % 17 === 8) happen(b)
    for (let k = 0; k < 22; k++) tick(b)
    return b
  })
  let [ticks, wait, slide, quiet] = [0, 0, 0, 5]
  let [low, high] = [90, 110]
  const mean = (end: number, n: number) => bars.slice(end - n + 1, end + 1).reduce((s, b) => s + b.close, 0) / n
  return (f) => {
    const { c, w, h, dt, at, col } = f
    wait += dt
    while (wait > 0.07) {
      wait -= 0.07
      tick(bars[bars.length - 1])
      if (++ticks < 34) continue
      ticks = 0
      bars.push(make())
      bars.shift()
      slide = 1
      if (--quiet > 0) continue
      quiet = 9 + rng.int(9)
      happen(bars[bars.length - 1])
    }
    slide = ease(slide, 0, 9, dt)
    const shown = bars.slice(-N)
    low = ease(low, Math.min(...shown.map((b) => b.low)) - 2, 3, dt)
    high = ease(high, Math.max(...shown.map((b) => b.high)) + 4, 3, dt)
    // 上面留給標題
    const [left, right, top, bottom] = [10, w - 58, w < 520 ? 98 : 116, h - 24]
    const floor = lerp(bottom, top, 0.2)
    const step = (right - left) / N
    const x = (i: number) => left + (i + 0.5 + slide) * step
    const y = (v: number) => lerp(floor - 8, top, (v - low) / (high - low))
    const most = Math.max(...shown.map((b) => b.volume))
    const gap = high - low > 45 ? 10 : 5

    for (let v = Math.ceil(low / gap) * gap; v < high; v += gap) {
      c.fillStyle = col.line
      c.fillRect(left, Math.round(y(v)), right - left, 1)
      // 現在的價格會蓋在上面，靠太近的就不標
      if (Math.abs(y(v) - y(bars[bars.length - 1].close)) > 15) label(f, v.toFixed(2), right + 6, y(v))
    }
    c.save()
    c.beginPath()
    c.rect(left, 0, right - left, h)
    c.clip()
    shown.forEach((b, i) => {
      const color = b.close >= b.open ? col.up : col.down
      c.fillStyle = color
      c.globalAlpha = 0.42
      const tall = (b.volume / most) * (bottom - floor - 4)
      c.fillRect(x(i) - step * 0.36, bottom - tall, step * 0.72, tall)
      c.globalAlpha = 1
      c.fillRect(x(i) - 0.5, y(b.high), 1, y(b.low) - y(b.high))
      const [a, z] = [y(Math.max(b.open, b.close)), y(Math.min(b.open, b.close))]
      c.fillRect(x(i) - step * 0.36, a, Math.max(1.5, step * 0.72), Math.max(1, z - a))
    })
    const from = bars.length - N
    ;[7, 25].forEach((n, k) => trace(c, N, (i) => [x(i), y(mean(from + i, n))], col.series[k === 0 ? 0 : 1], 1.6))
    shown.forEach((b, i) => {
      if (!b.event) return
      const [px, py] = [x(i), y(b.high) - 16]
      c.font = "700 11px 'JetBrains Mono', 'Noto Sans TC', monospace"
      const wide = c.measureText(b.event).width + 14
      const lx = clamp(px - wide / 2, left + 2, right - wide - 2)
      c.fillStyle = col.muted
      c.fillRect(Math.round(px), py + 2, 1, 12)
      c.fillStyle = col.text
      c.beginPath()
      c.roundRect(lx, py - 16, wide, 18, 4)
      c.fill()
      label(f, b.event, lx + wide / 2, py - 7, { align: 'center', size: 11, bold: true, color: col.panel })
    })
    c.restore()

    // 現在的價格
    const last = bars[bars.length - 1]
    const color = last.close >= last.open ? col.up : col.down
    c.setLineDash([4, 4])
    trace(c, 2, (i) => [i ? right : left, y(last.close)], color, 1)
    c.setLineDash([])
    c.fillStyle = color
    c.beginPath()
    c.roundRect(right + 2, y(last.close) - 9, 54, 18, 3)
    c.fill()
    label(f, last.close.toFixed(2), right + 29, y(last.close), { align: 'center', size: 11, bold: true, color: col.panel })
    ;['7 日均線', '25 日均線'].forEach((name, k) => {
      const lx = right - 150 + k * 76
      c.fillStyle = col.series[k]
      c.fillRect(lx, h - 11, 10, 2)
      label(f, name, lx + 14, h - 10)
    })
    if (!at || at.x < left || at.x > right) return
    const i = clamp(Math.floor((at.x - left) / step - slide), 0, N - 1)
    const b = shown[i]
    c.fillStyle = col.muted
    c.fillRect(Math.round(x(i)), top - 20, 1, bottom - top + 20)
    c.fillRect(left, Math.round(at.y), right - left, 1)
    tip(f, x(i), at.y, [b.event ?? `第 ${N - i} 根以前`, `開 ${b.open.toFixed(2)}  高 ${b.high.toFixed(2)}`, `低 ${b.low.toFixed(2)}  收 ${b.close.toFixed(2)}`, `量 ${comma(b.volume * 137)}`])
  }
}

/** 五檔：買的人要你現在做，賣的人想明天再說 */
export const book: MakeChart = (rng) => {
  const LEVELS = 6
  let mid = 100
  const sizes = [0, 1].map(() => Array.from({ length: LEVELS }, () => ({ v: rng.range(0.2, 1), flash: 0 })))
  return (f) => {
    const { c, w, h, dt, col } = f
    if (rng.chance(dt * 1.4)) mid = clamp(mid + (rng.next() - 0.5) * 0.3, 90, 110)
    for (const side of sizes)
      for (const s of side) {
        s.flash = Math.max(0, s.flash - dt * 3)
        if (rng.chance(dt * 1.6)) Object.assign(s, { v: rng.range(0.08, 1), flash: 1 })
      }
    const row = (h - 34) / (LEVELS * 2)
    label(f, '價格', 10, 8)
    label(f, '張數', w - 10, 8, { align: 'right' })
    for (let i = 0; i < LEVELS * 2; i++) {
      const ask = i < LEVELS
      const level = ask ? LEVELS - 1 - i : i - LEVELS
      const s = sizes[ask ? 0 : 1][level]
      const y = 16 + i * row + (ask ? 0 : 16)
      const color = ask ? col.down : col.up
      c.fillStyle = color
      c.globalAlpha = 0.24 + s.flash * 0.3
      c.fillRect(66 + (w - 76) * (1 - s.v), y + 1, (w - 76) * s.v, row - 2)
      c.globalAlpha = 1
      label(f, (mid + (ask ? 1 : -1) * (level + 0.5) * 0.05).toFixed(2), 10, y + row / 2, { color, size: 11 })
      label(f, comma(Math.round(s.v * 900)), w - 14, y + row / 2, { align: 'right', size: 11, color: col.text })
    }
    const y = 16 + LEVELS * row
    label(f, '↑ 明天再說', 10, y + 8, { color: col.muted })
    label(f, `成交 ${mid.toFixed(2)}`, w / 2, y + 8, { align: 'center', bold: true, size: 11, color: col.text })
    label(f, '現在就要 ↓', w - 10, y + 8, { align: 'right', color: col.muted })
  }
}

/** 離職指數：半圓的儀表 */
export const gauge: MakeChart = (rng) => {
  const zones = ['熱愛工作', '還可以', '有點累', '看職缺', '更新履歷']
  const next = wander(rng, 0.62, 0.02, 0.12, 0.96)
  let [goal, now, wait] = [0.62, 0, 0]
  return (f) => {
    const { c, w, h, dt, col } = f
    wait += dt
    if (wait > 0.35) {
      wait = 0
      goal = next()
    }
    now = ease(now, goal, 2.4, dt)
    const R = Math.min(w / 2 - 22, h - 46)
    const [cx, cy] = [w / 2, (h - 26 + R) / 2 + 2]
    const angle = (k: number) => Math.PI * (1 + k)
    const TICKS = 60
    for (let i = 0; i < TICKS; i++) {
      const k = (i + 0.5) / TICKS
      const on = k <= now
      c.strokeStyle = on ? col.heat(0.3 + k * 0.6) : col.line
      c.lineWidth = Math.max(2, (Math.PI * R) / TICKS - 2.5)
      c.beginPath()
      c.moveTo(cx + Math.cos(angle(k)) * R * 0.78, cy + Math.sin(angle(k)) * R * 0.78)
      c.lineTo(cx + Math.cos(angle(k)) * R * (on ? 1 : 0.95), cy + Math.sin(angle(k)) * R * (on ? 1 : 0.95))
      c.stroke()
    }
    const [nx, ny] = [Math.cos(angle(now)), Math.sin(angle(now))]
    c.fillStyle = col.text
    c.beginPath()
    c.moveTo(cx + nx * R * 0.72, cy + ny * R * 0.72)
    c.lineTo(cx - ny * 4, cy + nx * 4)
    c.lineTo(cx + ny * 4, cy - nx * 4)
    c.closePath()
    c.fill()
    dot(c, cx, cy, 6, col.text)
    dot(c, cx, cy, 2.5, col.panel)
    label(f, zones[0], cx - R * 0.88, cy + 13, { align: 'center' })
    label(f, zones[4], cx + R * 0.88, cy + 13, { align: 'center' })
    label(f, `${Math.round(now * 100)}　${zones[Math.min(4, Math.floor(now * 5))]}`, cx, cy + 14, { align: 'center', size: 13, bold: true, color: col.text })
  }
}

/** 下班時間的模擬：一條一條路徑往未來散開，右邊堆成分布 */
export const monteCarlo: MakeChart = (rng) => {
  const STEPS = 40
  const START = 18
  type Path = Float32Array
  const paths: Path[] = []
  const bins = new Float32Array(30)
  let [runs, wait] = [0, 0]
  const [min, max] = [17, 25]
  const walk = (): Path => {
    const out = new Float32Array(STEPS)
    let v = START
    for (let i = 1; i < STEPS; i++) {
      // 下班時間只會往後跑，偶爾跳一大步
      v += (rng.next() - 0.36) * 0.22 + (rng.chance(0.03) ? rng.range(0.4, 1.4) : 0)
      out[i] = v = Math.max(17.9, v)
    }
    out[0] = START
    return out
  }
  return (f) => {
    const { c, w, h, dt, col } = f
    wait += dt
    while (wait > 0.045) {
      wait -= 0.045
      const p = walk()
      paths.push(p)
      if (paths.length > 90) paths.shift()
      runs += 37
      bins.forEach((v, i) => (bins[i] = v * 0.996))
      bins[Math.floor(clamp((p[STEPS - 1] - min) / (max - min), 0, 0.999) * bins.length)] += 1
    }
    const [left, right, top, bottom] = [38, w - 64, 8, h - 20]
    const x = (i: number) => lerp(left, right, i / (STEPS - 1))
    const y = (v: number) => lerp(bottom, top, clamp((v - min) / (max - min)))
    for (const v of [18, 20, 22, 24]) {
      c.fillStyle = col.line
      c.fillRect(left, Math.round(y(v)), right - left, 1)
      label(f, `${v % 24 || '00'}:00`, left - 5, y(v), { align: 'right' })
    }
    paths.forEach((p, i) => {
      c.globalAlpha = 0.08 + (i / paths.length) * 0.3
      trace(c, STEPS, (k) => [x(k), y(p[k])], col.heat(0.38 + clamp((p[STEPS - 1] - 18) / 7) * 0.5), 1)
    })
    c.globalAlpha = 1
    const quantile = (q: number, k: number) => {
      const all = paths.map((p) => p[k]).sort((a, b) => a - b)
      return all[Math.floor(q * (all.length - 1))] ?? START
    }
    trace(c, STEPS, (k) => [x(k), y(quantile(0.5, k))], col.text, 2)
    const most = Math.max(...bins, 1)
    const tall = (bottom - top) / bins.length
    bins.forEach((v, i) => {
      c.fillStyle = col.heat(0.38 + clamp((i / bins.length) * (8 / 7) - 1 / 7) * 0.5)
      c.fillRect(right + 5, bottom - (i + 1) * tall, (v / most) * 52, Math.max(1, tall - 1))
    })
    const middle = quantile(0.5, STEPS - 1)
    label(f, `模擬 ${comma(runs)} 次`, left, h - 7)
    label(f, `中位數 ${Math.floor(middle)}:${String(Math.floor((middle % 1) * 60)).padStart(2, '0')}・準時的機率 0.${3 + (runs % 5)}%`, w - 8, h - 7, { align: 'right', color: col.text })
  }
}

/** 時間都花到哪去了：方塊的大小是佔比，顏色是比上週多還是少 */
export const treemap: MakeChart = (rng) => {
  const items = (
    [
      ['開會', 30],
      ['回訊息', 18],
      ['等開會', 12],
      ['找檔案', 9],
      ['改格式', 8],
      ['泡咖啡', 7],
      ['滑手機', 6],
      ['填工時', 5],
      ['做事', 4],
    ] as const
  ).map(([name, size]) => ({ name, next: wander(rng, size, size * 0.012, size * 0.75, size * 1.25), change: rng.range(-1, 1), drift: wander(rng, 0, 0.05, -1, 1), size: size as number }))
  let wait = 0
  type Rect = { x: number; y: number; w: number; h: number }
  /** 沿著短邊一排一排放，讓每一塊盡量接近正方形 */
  const squarify = (sizes: number[], box: Rect): Rect[] => {
    const out: Rect[] = []
    let { x, y, w, h } = box
    let left = sizes.reduce((a, b) => a + b, 0)
    let i = 0
    while (i < sizes.length) {
      const short = Math.min(w, h)
      const unit = (w * h) / left
      const worst = (row: number[]) => {
        const sum = row.reduce((a, b) => a + b, 0) * unit
        const thick = sum / short
        return Math.max(...row.map((s) => Math.max(thick / ((s * unit) / thick), (s * unit) / thick / thick)))
      }
      const row = [sizes[i++]]
      while (i < sizes.length && worst([...row, sizes[i]]) <= worst(row)) row.push(sizes[i++])
      const sum = row.reduce((a, b) => a + b, 0)
      const thick = (sum * unit) / short
      let along = 0
      for (const s of row) {
        const len = (s * unit) / thick
        out.push(w >= h ? { x, y: y + along, w: thick, h: len } : { x: x + along, y, w: len, h: thick })
        along += len
      }
      if (w >= h) [x, w] = [x + thick, w - thick]
      else [y, h] = [y + thick, h - thick]
      left -= sum
    }
    return out
  }
  return (f) => {
    const { c, w, h, dt, at, col } = f
    wait += dt
    if (wait > 0.12) {
      wait = 0
      for (const it of items) [it.size, it.change] = [it.next(), it.drift()]
    }
    const total = items.reduce((s, it) => s + it.size, 0)
    const rects = squarify(items.map((it) => it.size), { x: 8, y: 2, w: w - 16, h: h - 10 })
    items.forEach((it, i) => {
      const r = rects[i]
      const on = at && at.x >= r.x && at.x < r.x + r.w && at.y >= r.y && at.y < r.y + r.h
      c.fillStyle = col.both(Math.sign(it.change) * (0.28 + Math.abs(it.change) * 0.62))
      c.beginPath()
      c.roundRect(r.x + 1, r.y + 1, Math.max(1, r.w - 2), Math.max(1, r.h - 2), 4)
      c.fill()
      if (on) {
        c.strokeStyle = col.text
        c.lineWidth = 1.5
        c.stroke()
      }
      if (r.w < 34 || r.h < 20) return
      const big = clamp(Math.min(r.w / 5, r.h / 3.4), 11, 22)
      const two = r.h > 40
      const share = `${((it.size / total) * 100).toFixed(1)}%`
      label(f, it.name, r.x + r.w / 2, r.y + r.h / 2 - (two ? big * 0.42 : 0), { align: 'center', bold: true, size: big, color: col.text, max: r.w - 6 })
      if (two) label(f, r.w > 86 ? `${share}　${it.change > 0 ? '▲' : '▼'}${Math.abs(it.change * 9).toFixed(1)}` : share, r.x + r.w / 2, r.y + r.h / 2 + big * 0.72, { align: 'center', color: col.text })
    })
  }
}

/** 自選清單：名字、走勢、現在的價格 */
export const watchlist: MakeChart = (rng) => {
  const items = ['準時下班', '年終獎金', '咖啡因', '耐心', '便當', '週休二日', '存款'].map((name, i) => {
    const next = wander(rng, 0.5, 0.05)
    return { name, next, base: [18, 1.5, 420, 3, 105, 2, 87][i], data: Array.from({ length: 46 }, next), flash: 0 }
  })
  return (f) => {
    const { c, w, h, dt, col } = f
    const row = (h - 8) / items.length
    items.forEach((it, i) => {
      it.flash = Math.max(0, it.flash - dt * 2.5)
      if (rng.chance(dt * 1.7)) {
        it.data.push(it.next())
        it.data.shift()
        it.flash = 1
      }
      const y = 4 + i * row
      const [first, last] = [it.data[0], it.data[it.data.length - 1]]
      const change = (last - first) * 14
      const color = change >= 0 ? col.up : col.down
      if (it.flash > 0) {
        c.globalAlpha = it.flash * 0.16
        c.fillStyle = color
        c.fillRect(4, y, w - 8, row - 1)
        c.globalAlpha = 1
      }
      c.fillStyle = col.line
      if (i > 0) c.fillRect(10, Math.round(y), w - 20, 1)
      label(f, it.name, 10, y + row / 2, { size: 12, color: col.text })
      const [from, to] = [78, w - 122]
      if (to - from > 30) trace(c, it.data.length, (k) => [lerp(from, to, k / (it.data.length - 1)), lerp(y + row - 6, y + 6, it.data[k])], color, 1.5)
      label(f, (it.base * (0.9 + last * 0.2)).toFixed(2), w - 62, y + row / 2, { align: 'right', size: 11, color: col.text })
      label(f, `${change >= 0 ? '▲' : '▼'}${Math.abs(change).toFixed(1)}%`, w - 10, y + row / 2, { align: 'right', size: 11, color })
    })
  }
}

/** 相關係數：兩兩之間有沒有一起動 */
export const correlation: MakeChart = (rng) => {
  const names = ['會議', '肩頸', '咖啡', '薪水', '週五', '心情', '產出']
  const known: [number, number, number][] = [
    [0, 1, 0.92],
    [0, 2, 0.74],
    [0, 6, -0.88],
    [0, 5, -0.7],
    [3, 6, 0.01],
    [4, 5, 0.95],
    [4, 6, -0.62],
    [2, 6, 0.35],
    [1, 5, -0.66],
    [3, 5, 0.58],
  ]
  const N = names.length
  const base = Array.from({ length: N }, () => Array.from({ length: N }, () => 0))
  for (let a = 0; a < N; a++) for (let b = 0; b < a; b++) base[a][b] = base[b][a] = known.find(([i, j]) => (i === a && j === b) || (i === b && j === a))?.[2] ?? rng.range(-0.3, 0.3)
  const now = base.map((r) => [...r])
  return (f) => {
    const { c, w, h, dt, at, col } = f
    const size = Math.min((w - 62) / N, (h - 42) / N)
    const [left, top] = [(w - size * N) / 2 + 16, 20]
    let over: [number, number] | null = null
    for (let a = 0; a < N; a++) {
      label(f, names[a], left - 6, top + (a + 0.5) * size, { align: 'right', size: 11, color: col.text })
      label(f, names[a], left + (a + 0.5) * size, top - 9, { align: 'center' })
      for (let b = 0; b < N; b++) {
        if (a > b && rng.chance(dt * 0.6)) base[a][b] = base[b][a] = clamp(base[a][b] + (rng.next() - 0.5) * 0.07, -1, 1)
        now[a][b] = a === b ? 1 : ease(now[a][b], base[a][b], 2, dt)
        const [x, y] = [left + b * size, top + a * size]
        // 圓的大小也代表強弱，不是只靠顏色
        const r = (size / 2 - 1.5) * Math.sqrt(0.12 + Math.abs(now[a][b]) * 0.88)
        c.fillStyle = col.line
        c.fillRect(x + 0.5, y + 0.5, size - 1, size - 1)
        dot(c, x + size / 2, y + size / 2, r, col.both(Math.sign(now[a][b]) * (0.3 + Math.abs(now[a][b]) * 0.7)))
        if (at && at.x >= x && at.x < x + size && at.y >= y && at.y < y + size) over = [a, b]
      }
    }
    label(f, '越紅越一起發生，越藍越相反', w / 2, h - 10, { align: 'center' })
    if (over) tip(f, left + (over[1] + 1) * size, top + (over[0] + 0.5) * size, [`${names[over[0]]} × ${names[over[1]]}`, `r = ${now[over[0]][over[1]].toFixed(2)}`])
  }
}
