// 第一頁：模型訓練
import type { Rng } from '../../kit/random'
import { bell, camera, clamp, dot, ease, label, lerp, rules, tip, trace, wander, type MakeChart } from './plot'

/** 損失地形：一片慢慢起伏的山谷，三種優化器從邊邊往下滾 */
export const lossSurface: MakeChart = (rng) => {
  const wells = Array.from({ length: 5 }, (_, i) => ({
    x: rng.range(-0.7, 0.7),
    y: rng.range(-0.7, 0.7),
    deep: i === 0 ? 1.05 : rng.range(0.25, 0.6) * (i > 2 ? -0.9 : 1),
    wide: rng.range(0.22, 0.4),
    phase: rng.range(0, 6),
  }))
  const raw = (x: number, y: number, t: number) => {
    let z = 0.42 * (x * x + y * y) + 0.05 * Math.sin(6 * x + t * 0.5) * Math.cos(5 * y - t * 0.4)
    for (const w of wells) {
      const dx = x - w.x - 0.1 * Math.sin(t * 0.13 + w.phase)
      const dy = y - w.y - 0.1 * Math.cos(t * 0.11 + w.phase)
      z -= w.deep * Math.exp(-(dx * dx + dy * dy) / (w.wide * w.wide))
    }
    return z
  }
  let [low, high] = [NaN, NaN]
  /** 高度換成 0 到 1，最低的谷底永遠是 0 */
  const height = (x: number, y: number, t: number) => clamp((raw(x, y, t) - low) / (high - low))
  const balls = ['SGD', 'Adam', '憑感覺'].map((name) => ({ name, x: 0, y: 0, vx: 0, vy: 0, age: 99, life: rng.range(9, 15), trail: [] as [number, number][] }))
  let z = new Float32Array(0)

  return (f) => {
    const { c, w, h, t, dt, col } = f
    const n = w < 520 ? 28 : 40
    const at = (i: number) => (i / n) * 2 - 1
    if (z.length !== (n + 1) ** 2) z = new Float32Array((n + 1) ** 2)
    let [min, max] = [Infinity, -Infinity]
    for (let j = 0; j <= n; j++)
      for (let i = 0; i <= n; i++) {
        const v = raw(at(i), at(j), t)
        z[j * (n + 1) + i] = v
        min = Math.min(min, v)
        max = Math.max(max, v)
      }
    // 地形會變，最高和最低也慢慢跟著變，顏色才會一直用滿整條
    low = Number.isNaN(low) ? min : ease(low, min, 2, dt)
    high = Number.isNaN(high) ? max : ease(high, max, 2, dt)
    for (let k = 0; k < z.length; k++) z[k] = clamp((z[k] - low) / (high - low))

    const angle = 0.7 + t * 0.09 + f.turn.x
    // 往右下放一點，左上角留給標題
    const project = camera(w * 1.05, h * (w < 520 ? 1.26 : 1.16), Math.min(w * 0.285, h * 0.43), angle, clamp(0.72 + f.turn.y, 0.16, 1.4))
    const lift = (v: number) => v * 1.05 - 0.42
    const FLOOR = -0.78

    // 地板：格線和等高線
    c.lineWidth = 1
    c.strokeStyle = col.line
    c.beginPath()
    for (let k = 0; k <= 8; k++) {
      const s = (k / 8) * 2 - 1
      for (const [a, b] of [
        [project(s, -1, FLOOR), project(s, 1, FLOOR)],
        [project(-1, s, FLOOR), project(1, s, FLOOR)],
      ]) {
        c.moveTo(a[0], a[1])
        c.lineTo(b[0], b[1])
      }
    }
    c.stroke()
    contours(z, n, 7, (level, ax, ay, bx, by) => {
      const a = project(ax, ay, FLOOR)
      const b = project(bx, by, FLOOR)
      c.strokeStyle = col.heat(level * 0.8 + 0.2)
      c.beginPath()
      c.moveTo(a[0], a[1])
      c.lineTo(b[0], b[1])
      c.stroke()
    })

    // 曲面：從遠的畫到近的，近的自然會蓋住遠的
    const points = new Float32Array((n + 1) ** 2 * 2)
    for (let j = 0; j <= n; j++)
      for (let i = 0; i <= n; i++) {
        const k = j * (n + 1) + i
        const p = project(at(i), at(j), lift(z[k]))
        points[k * 2] = p[0]
        points[k * 2 + 1] = p[1]
      }
    const order = Array.from({ length: n }, (_, i) => i)
    const xs = Math.sin(angle) > 0 ? order.toReversed() : order
    const ys = Math.cos(angle) > 0 ? order.toReversed() : order
    c.lineWidth = 0.7
    for (const j of ys)
      for (const i of xs) {
        const k = j * (n + 1) + i
        const corners = [k, k + 1, k + n + 2, k + n + 1]
        const mean = (z[corners[0]] + z[corners[1]] + z[corners[2]] + z[corners[3]]) / 4
        // 斜面朝左上的亮一點，看起來才有立體感
        const slope = (z[k + 1] - z[k] + (z[k + n + 1] - z[k])) * n * 0.055
        c.beginPath()
        for (const q of corners) c.lineTo(points[q * 2], points[q * 2 + 1])
        c.closePath()
        c.fillStyle = col.heat(clamp(0.1 + mean * 0.82 + slope * 0.16))
        c.fill()
        c.strokeStyle = col.heat(clamp(0.26 + mean * 0.8 + slope * 0.1))
        c.stroke()
      }

    // 往下滾的球：一般的、有動量的、不看路的
    const names: { text: string; x: number; y: number; flip: boolean }[] = []
    balls.forEach((b, i) => {
      b.age += dt
      if (b.age > b.life) {
        const a = rng.range(0, Math.PI * 2)
        Object.assign(b, { x: Math.cos(a) * 0.92, y: Math.sin(a) * 0.92, vx: 0, vy: 0, age: 0, life: rng.range(11, 17), trail: [] })
      }
      const e = 0.02
      const gx = (height(b.x + e, b.y, t) - height(b.x - e, b.y, t)) / (2 * e)
      const gy = (height(b.x, b.y + e, t) - height(b.x, b.y - e, t)) / (2 * e)
      const [push, keep] = [
        [0.9, 0.2],
        [1.1, 0.93],
        [-0.15, 0.9],
      ][i]
      const wild = i === 2 ? 2.4 : i === 0 ? 0.5 : 0.1
      b.vx = b.vx * keep ** (dt * 30) - gx * push * dt * (i === 0 ? 6 : 1.6) + (rng.next() - 0.5) * wild * dt * 4
      b.vy = b.vy * keep ** (dt * 30) - gy * push * dt * (i === 0 ? 6 : 1.6) + (rng.next() - 0.5) * wild * dt * 4
      b.x = clamp(b.x + b.vx * dt, -0.97, 0.97)
      b.y = clamp(b.y + b.vy * dt, -0.97, 0.97)
      b.trail = [...b.trail, [b.x, b.y] as [number, number]].slice(-110)
      const spots = b.trail.map(([x, y]) => project(x, y, lift(height(x, y, t)) + 0.03))
      // 尾巴分幾段，越舊越淡；先全部描邊再上色，邊才不會蓋到顏色
      const PARTS = 8
      const part = (spots.length - 1) / PARTS
      for (const [color, width] of [
        [col.panel, 4.5],
        [col.text, 2],
      ] as const)
        for (let k = 0; k < PARTS; k++) {
          const [from, to] = [Math.floor(k * part), Math.floor((k + 1) * part)]
          if (to === from) continue
          c.globalAlpha = (k + 1) / PARTS
          trace(c, to - from + 1, (m) => [spots[from + m][0], spots[from + m][1]], color, width)
        }
      c.globalAlpha = 1
      const [x, y] = spots[spots.length - 1]
      dot(c, x, y, 6, col.panel)
      dot(c, x, y, 4.5, col.series[i])
      const flip = x > w - 100
      names.push({ text: `${b.name} ${(0.031 + height(b.x, b.y, t) * 2.4).toFixed(3)}`, x: x + (flip ? -11 : 11), y: y - 9, flip })
    })
    // 滾到同一個谷底的時候，名字往下排開
    names.sort((a, b) => a.y - b.y)
    names.forEach((n, i) => {
      for (const above of names.slice(0, i)) if (Math.abs(above.x - n.x) < 110 && n.y - above.y < 15) n.y = above.y + 15
      label(f, n.text, n.x, n.y, { color: col.text, size: 11, bold: true, outline: true, align: n.flip ? 'right' : 'left' })
    })

    // 軸的名字放在離鏡頭近的兩邊
    const front = Math.cos(angle) > 0 ? -1.18 : 1.18
    const side = Math.sin(angle) > 0 ? -1.18 : 1.18
    const [lx, ly] = project(0, front, FLOOR)
    label(f, '學習率', lx, ly, { align: 'center' })
    const [px, py] = project(side, 0, FLOOR)
    label(f, '剩下的耐心', px, py, { align: 'center' })
  }
}

/** 等高線（marching squares）：每一格看四個角在線的上面還是下面，切出一小段 */
function contours(z: Float32Array, n: number, levels: number, draw: (level: number, ax: number, ay: number, bx: number, by: number) => void) {
  const at = (i: number) => (i / n) * 2 - 1
  for (let l = 1; l < levels; l++) {
    const v = l / levels
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const k = j * (n + 1) + i
        const q = [z[k], z[k + 1], z[k + n + 2], z[k + n + 1]]
        const cuts: number[] = []
        for (let e = 0; e < 4; e++) {
          const [a, b] = [q[e], q[(e + 1) % 4]]
          if (a > v === b > v) continue
          const m = (v - a) / (b - a)
          cuts.push(...(e === 0 ? [i + m, j] : e === 1 ? [i + 1, j + m] : e === 2 ? [i + 1 - m, j + 1] : [i, j + 1 - m]))
        }
        if (cuts.length === 4) draw(v, at(cuts[0]), at(cuts[1]), at(cuts[2]), at(cuts[3]))
      }
  }
}

/** 訓練曲線：訓練、驗證，還有主管的期望 */
export const curves: MakeChart = (rng) => {
  const N = 150
  const names = ['訓練', '驗證', '主管的期望'] as const
  let step = 182_000 + rng.int(9000)
  const make = (i: number, base: number) => [base * rng.range(0.9, 1.1), base * rng.range(1.25, 1.6) + 0.01, Math.max(0.0012, 0.5 * Math.exp(-i / 24))]
  const data = Array.from({ length: N }, (_, i) => make(i, 0.55 * Math.exp(-i / 34) + 0.028))
  let wait = 0
  return (f) => {
    const { c, w, h, dt, at, col } = f
    wait += dt
    while (wait > 0.16) {
      wait -= 0.16
      step += 20
      data.push(make(N, 0.03 + Math.sin(step / 900) * 0.006))
      data.shift()
    }
    const [left, right, top, bottom] = [38, w - 10, 20, h - 18]
    const y = (v: number) => lerp(bottom, top, clamp((Math.log10(v) + 3) / 3))
    const x = (i: number) => lerp(left, right, i / (N - 1))
    rules(f, [0.001, 0.01, 0.1, 1], y, left, right, (v) => String(v))
    names.forEach((name, s) => {
      c.globalAlpha = 0.1
      c.beginPath()
      data.forEach((d, i) => c.lineTo(x(i), y(d[s])))
      c.lineTo(right, bottom)
      c.lineTo(left, bottom)
      c.fillStyle = col.series[s]
      c.fill()
      c.globalAlpha = 1
      trace(c, N, (i) => [x(i), y(data[i][s])], col.series[s], s === 2 ? 1.5 : 2)
      const lx = left + [0, 52, 104][s]
      c.fillStyle = col.series[s]
      c.fillRect(lx, 7, 10, 2)
      label(f, name, lx + 14, 8)
    })
    label(f, `第 ${step.toLocaleString('en-US')} 步`, right, bottom + 10, { align: 'right' })
    if (!at || at.x < left || at.x > right) return
    const i = Math.round(((at.x - left) / (right - left)) * (N - 1))
    c.fillStyle = col.muted
    c.fillRect(Math.round(x(i)), top, 1, bottom - top)
    names.forEach((_, s) => dot(c, x(i), y(data[i][s]), 3.5, col.series[s]))
    tip(f, x(i), at.y, [`第 ${(step - (N - 1 - i) * 20).toLocaleString('en-US')} 步`, ...names.map((name, s) => `${name} ${data[i][s].toFixed(4)}`)])
  }
}

/** 梯度分布：一層一層往後退的山脊 */
export const ridges: MakeChart = (rng) => {
  const ROWS = 17
  const BINS = 72
  const centers = [wander(rng, 0.35, 0.02), wander(rng, 0.6, 0.02), wander(rng, 0.5, 0.03)]
  const row = () => {
    const [a, b, k] = centers.map((next) => next())
    return Float32Array.from({ length: BINS }, (_, i) => {
      const x = i / (BINS - 1)
      return bell(x, a, 0.09) * 0.9 + bell(x, b, 0.06) * k + bell(x, 0.5, 0.3) * 0.18 + rng.next() * 0.035
    })
  }
  const rows = Array.from({ length: ROWS }, row)
  let slide = 0
  return (f) => {
    const { c, w, h, dt, col } = f
    slide += dt * 1.6
    while (slide >= 1) {
      slide -= 1
      rows.push(row())
      rows.shift()
    }
    const tall = h * 0.21
    const gap = (h - tall - 28) / ROWS
    for (let r = 0; r < ROWS; r++) {
      const near = (r + 1 - slide) / ROWS
      const inset = (1 - near) * w * 0.13
      const base = tall + 8 + (r + 1 - slide) * gap
      const point = (i: number): [number, number] => [lerp(10 + inset, w - 10 - inset, i / (BINS - 1)), base - rows[r][i] * tall * (0.5 + near * 0.55)]
      c.beginPath()
      for (let i = 0; i < BINS; i++) c.lineTo(...point(i))
      c.fillStyle = col.panel
      c.fill()
      c.globalAlpha = clamp(near * 1.6)
      trace(c, BINS, point, col.heat(0.3 + near * 0.55), 1.4)
      c.globalAlpha = 1
    }
    ;['−0.1', '0', '+0.1'].forEach((s, i) => label(f, s, lerp(12, w - 12, i / 2), h - 7, { align: (['left', 'center', 'right'] as const)[i] }))
  }
}

/** 交叉注意力：老闆說的每個字，對到真正的意思 */
export const attention: MakeChart = (rng) => {
  const said = [...'這個應該很快吧']
  const means = [...'今天下班前給我']
  const N = said.length
  const target = () =>
    said.map((_, r) =>
      means.map((_, m) => {
        const hot = (r < 4 && m < 2) || (r > 3 && r < 6 && m > 1 && m < 5) || (r === 6 && m > 4) ? 0.72 : 0.1
        return clamp(hot * rng.range(0.55, 1.35) + rng.next() * 0.16)
      }),
    )
  let goal = target()
  const now = goal.map((r) => r.map(() => 0))
  let [layer, head, wait] = [7, 3, 0]
  return (f) => {
    const { c, w, h, dt, at, col } = f
    wait += dt
    if (wait > 3.2) {
      wait = 0
      goal = target()
      ;[layer, head] = [1 + rng.int(24), 1 + rng.int(12)]
    }
    const size = Math.min((w - 46) / N, (h - 42) / N)
    const left = (w - size * N) / 2 + 12
    const top = 24
    let over: [number, number] | null = null
    for (let r = 0; r < N; r++) {
      label(f, said[r], left - 8, top + (r + 0.5) * size, { align: 'right', size: 12, color: col.text })
      for (let m = 0; m < N; m++) {
        now[r][m] = ease(now[r][m], goal[r][m], 3, dt)
        const [x, y] = [left + m * size, top + r * size]
        c.fillStyle = col.heat(0.06 + now[r][m] * 0.92)
        c.beginPath()
        c.roundRect(x + 1, y + 1, size - 2, size - 2, 3)
        c.fill()
        if (at && at.x >= x && at.x < x + size && at.y >= y && at.y < y + size) over = [r, m]
      }
    }
    means.forEach((s, m) => label(f, s, left + (m + 0.5) * size, top - 11, { align: 'center', size: 12, color: col.text }))
    label(f, `第 ${layer} 層・第 ${head} 頭`, w / 2, h - 8, { align: 'center' })
    if (!over) return
    const [r, m] = over
    c.strokeStyle = col.text
    c.lineWidth = 1.5
    c.strokeRect(left + m * size, top + r * size, size, size)
    tip(f, left + (m + 1) * size, top + (r + 0.5) * size, [`「${said[r]}」→「${means[m]}」`, `注意力 ${now[r][m].toFixed(3)}`])
  }
}

/** 會議室的聲音頻譜，一直往左捲。先畫在小畫布上，再放大貼過來 */
export const spectrogram: MakeChart = (rng) => {
  const [W, H] = [260, 72]
  const sheet = document.createElement('canvas')
  sheet.width = W
  sheet.height = H
  const s = sheet.getContext('2d')!
  const voices = Array.from({ length: 4 }, (_, i) => wander(rng, 0.15 + i * 0.2, 0.03, 0.04 + i * 0.16, 0.3 + i * 0.2))
  const loud = wander(rng, 0.7, 0.16)
  let [wait, talking, turn] = [W * 0.05, true, 40]
  return (f) => {
    const { c, w, h, dt, col } = f
    wait += dt
    while (wait >= 0.05) {
      wait -= 0.05
      if (--turn <= 0) {
        talking = !talking
        turn = talking ? 30 + rng.int(90) : 14 + rng.int(26)
      }
      s.globalCompositeOperation = 'copy'
      s.drawImage(sheet, -1, 0)
      s.globalCompositeOperation = 'source-over'
      const level = talking ? 0.35 + loud() * 0.75 : 0.05
      const at = voices.map((next) => next())
      for (let y = 0; y < H; y++) {
        const pitch = 1 - y / H
        let v = 0.07 + rng.next() * 0.13 * (1 - pitch * 0.6)
        for (let i = 0; i < at.length; i++) v += bell(pitch, at[i], 0.028 + i * 0.008) * level * (1 - i * 0.17)
        // 泛音：一條一條的橫紋
        v *= 0.72 + 0.42 * Math.sin(pitch * 78 + at[0] * 30)
        s.fillStyle = col.heat(clamp(v))
        s.fillRect(W - 1, y, 1, 1)
      }
    }
    const [left, bottom] = [34, h - 18]
    c.imageSmoothingEnabled = true
    c.drawImage(sheet, left, 4, w - left - 8, bottom - 4)
    ;['8k', '4k', '0'].forEach((text, i) => label(f, text, left - 6, lerp(10, bottom - 5, [0, 0.5, 1][i]), { align: 'right' }))
    label(f, talking ? '有人在講話' : '……沒有人要接話', left, h - 7)
    label(f, '現在', w - 8, h - 7, { align: 'right' })
  }
}

/** 需求的向量空間：三群在轉 */
export const embedding: MakeChart = (rng) => {
  const names = ['有空再做', '很急', '昨天就要'] as const
  const homes = [
    [-0.62, -0.3, -0.22],
    [0.55, -0.42, 0.28],
    [0.08, 0.62, 0.05],
  ]
  const gauss = () => rng.next() + rng.next() + rng.next() - 1.5
  const points = Array.from({ length: 420 }, (_, i) => ({ g: i % 3, p: homes[i % 3].map((v) => v + gauss() * 0.36) }))
  return (f) => {
    const { c, w, h, t, col } = f
    const project = camera(w, h + 14, Math.min(w * 0.36, h * 0.48), t * 0.22 + f.turn.x, clamp(0.35 + f.turn.y, -0.6, 1.2))
    c.strokeStyle = col.line
    c.lineWidth = 1
    c.beginPath()
    for (let k = 0; k <= 6; k++) {
      const s = (k / 6) * 2 - 1
      for (const [a, b] of [
        [project(s, -1, -0.7), project(s, 1, -0.7)],
        [project(-1, s, -0.7), project(1, s, -0.7)],
      ]) {
        c.moveTo(a[0], a[1])
        c.lineTo(b[0], b[1])
      }
    }
    c.stroke()
    const spots = points.map(({ g, p }) => ({ g, at: project(p[0], p[1], p[2]) })).sort((a, b) => b.at[2] - a.at[2])
    for (const { g, at } of spots) {
      const near = clamp(0.5 - at[2] * 0.42, 0.12, 1)
      c.globalAlpha = 0.25 + near * 0.75
      dot(c, at[0], at[1], 1.2 + near * 1.9, col.series[g])
    }
    c.globalAlpha = 1
    names.forEach((name, g) => {
      const [px, py] = project(homes[g][0], homes[g][1], homes[g][2] + 0.62)
      const [x, y] = [clamp(px, 40, w - 40), Math.max(12, py)]
      label(f, name, x + 4, y, { align: 'center', size: 11, bold: true, outline: true, color: col.text })
      dot(c, x - name.length * 5.5 - 5, y, 3, col.series[g])
    })
  }
}

/** 超參數搜尋：每條線是一次嘗試，顏色是最後的準確率 */
export const parallel: MakeChart = (rng) => {
  const axes = ['學習率', '批次', '層數', '咖啡', '老闆心情', '準確率']
  const trial = (rng: Rng) => {
    const v = axes.map(() => rng.next())
    // 準確率其實只跟咖啡和老闆的心情有關
    v[5] = clamp(0.08 + v[3] * 0.5 + v[4] * 0.42 + (rng.next() - 0.5) * 0.12)
    return v
  }
  const trials = Array.from({ length: 64 }, () => trial(rng))
  let [grown, nth] = [0, 641]
  return (f) => {
    const { c, w, h, dt, col } = f
    grown += dt * 0.75
    if (grown > 1.9) {
      grown = 0
      nth++
      trials.push(trial(rng))
      trials.shift()
    }
    const [top, bottom] = [14, h - 34]
    const x = (i: number) => lerp(20, w - 26, i / (axes.length - 1))
    const y = (v: number) => lerp(bottom, top, v)
    const curve = (v: readonly number[]) => {
      c.beginPath()
      c.moveTo(x(0), y(v[0]))
      for (let i = 1; i < v.length; i++) {
        const mid = (x(i - 1) + x(i)) / 2
        c.bezierCurveTo(mid, y(v[i - 1]), mid, y(v[i]), x(i), y(v[i]))
      }
      c.stroke()
    }
    c.lineWidth = 1
    trials.forEach((v, i) => {
      if (i === trials.length - 1) return
      c.globalAlpha = 0.12 + v[5] * 0.5
      c.strokeStyle = col.heat(0.25 + v[5] * 0.7)
      curve(v)
    })
    c.globalAlpha = 1
    c.fillStyle = col.muted
    axes.forEach((_, i) => c.fillRect(Math.round(x(i)), top - 4, 1, bottom - top + 8))
    const newest = trials[trials.length - 1]
    // 最新的一次從左邊長過去
    c.save()
    c.beginPath()
    c.rect(0, 0, lerp(x(0), x(axes.length - 1), clamp(grown)) + (grown >= 1 ? 4 : 0), h)
    c.clip()
    c.lineWidth = 3
    c.strokeStyle = col.heat(0.35 + newest[5] * 0.65)
    curve(newest)
    c.restore()
    axes.forEach((name, i) => {
      label(f, name, x(i), h - 20, { align: i === 0 ? 'left' : i === axes.length - 1 ? 'right' : 'center', color: i === axes.length - 1 ? col.text : col.muted })
      if (grown * (axes.length - 1) >= i) dot(c, x(i), y(newest[i]), 3.5, col.text)
    })
    label(f, `第 ${nth} 次`, 12, h - 6)
    if (grown >= 1) label(f, `${(60 + newest[5] * 39).toFixed(1)}%（${newest[5] > 0.75 ? '多喝咖啡有用' : '再試一次'}）`, w - 12, h - 6, { align: 'right', color: col.text })
  }
}
