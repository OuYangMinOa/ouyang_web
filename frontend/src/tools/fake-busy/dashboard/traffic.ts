// 第二頁：全球流量
import { isLand } from './land'
import { bell, clamp, dot, ease, label, lerp, tip, wander, type MakeChart } from './plot'

type Vec = [number, number, number]
const RAD = Math.PI / 180
const onSphere = (lat: number, lon: number): Vec => [Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD), Math.cos(lat * RAD) * Math.cos(lon * RAD)]

const CITIES: [name: string, lat: number, lon: number][] = [
  ['台北', 25, 121.5],
  ['東京', 35.7, 139.7],
  ['新加坡', 1.3, 103.8],
  ['雪梨', -33.9, 151.2],
  ['孟買', 19, 72.8],
  ['杜拜', 25.2, 55.3],
  ['倫敦', 51.5, -0.1],
  ['法蘭克福', 50.1, 8.7],
  ['開普敦', -33.9, 18.4],
  ['聖保羅', -23.5, -46.6],
  ['紐約', 40.7, -74],
  ['舊金山', 37.8, -122.4],
  ['首爾', 37.6, 127],
]

/** 點陣地球：陸地是一顆一顆的點，城市之間一直有東西飛來飛去 */
export const globe: MakeChart = (rng) => {
  const dots: Vec[] = []
  const STEP = 2.3
  for (let lat = -58; lat < 84; lat += STEP) {
    const around = Math.max(1, Math.round((360 * Math.cos(lat * RAD)) / STEP))
    for (let i = 0; i < around; i++) {
      const lon = (i / around) * 360 - 180
      if (isLand(lat, lon)) dots.push(onSphere(lat, lon))
    }
  }
  const spots = CITIES.map(([, lat, lon]) => onSphere(lat, lon))
  const stars = Array.from({ length: 90 }, () => [rng.next(), rng.next(), rng.next()])
  type Arc = { from: number; to: number; age: number; life: number }
  const launch = (): Arc => {
    const from = rng.chance(0.55) ? 0 : rng.int(CITIES.length)
    return { from, to: (from + 1 + rng.int(CITIES.length - 1)) % CITIES.length, age: 0, life: rng.range(1.9, 3.4) }
  }
  // 一打開就已經有東西在飛
  const arcs = Array.from({ length: 12 }, () => ({ ...launch(), age: rng.range(0, 1.6) }))
  const rings: { at: number; age: number }[] = []
  let wait = 0
  return (f) => {
    const { c, w, h, t, dt, col } = f
    const R = Math.min(w * 0.39, h * 0.43)
    // 手機上往下放，標題才不會疊到地球
    const [cx, cy] = [w / 2, h * (w < 520 ? 0.62 : 0.53)]
    // 一開始台灣在正面偏左，跟真的地球一樣往東轉
    const spin = -138 * RAD + t * 0.07 - f.turn.x
    const tilt = clamp(0.38 + f.turn.y, -1.2, 1.2)
    const [sa, ca, sb, cb] = [Math.sin(spin), Math.cos(spin), Math.sin(tilt), Math.cos(tilt)]
    /** 轉過去之後的位置，z 大於 0 是看得到的這一面 */
    const turn = ([x, y, z]: Vec): Vec => {
      const x1 = x * ca + z * sa
      const z1 = z * ca - x * sa
      return [x1, y * cb - z1 * sb, y * sb + z1 * cb]
    }

    for (const [x, y, s] of stars) {
      c.globalAlpha = 0.15 + 0.35 * Math.abs(Math.sin(t * (0.3 + s) + s * 40))
      c.fillStyle = col.text
      c.fillRect(x * w, y * h, 1 + s, 1 + s)
    }
    c.globalAlpha = 1
    // 大氣層的光，和球體本身
    const glow = c.createRadialGradient(cx, cy, R * 0.94, cx, cy, R * 1.22)
    glow.addColorStop(0, `${col.series[1]}66`)
    glow.addColorStop(0.35, `${col.series[1]}1f`)
    glow.addColorStop(1, `${col.series[1]}00`)
    dot(c, cx, cy, R * 1.22, glow)
    const body = c.createRadialGradient(cx - R * 0.45, cy - R * 0.5, R * 0.1, cx, cy, R)
    body.addColorStop(0, col.heat(0.13))
    body.addColorStop(1, col.panel)
    dot(c, cx, cy, R, body)
    c.strokeStyle = `${col.series[1]}80`
    c.lineWidth = 1
    c.stroke()

    // 經緯線
    c.strokeStyle = col.line
    c.beginPath()
    const graticule = (at: (k: number) => Vec) => {
      let pen = false
      for (let k = 0; k <= 60; k++) {
        const [x, y, z] = turn(at(k / 60))
        if (z > 0) c[pen ? 'lineTo' : 'moveTo'](cx + x * R, cy - y * R)
        pen = z > 0
      }
    }
    for (let lon = 0; lon < 360; lon += 30) graticule((k) => onSphere(k * 180 - 90, lon))
    for (let lat = -60; lat <= 60; lat += 30) graticule((k) => onSphere(lat, k * 360))
    c.stroke()

    // 光從左上方來，亮度分成幾級一起畫，比一顆一顆換顏色快
    const bright: number[][] = Array.from({ length: 6 }, () => [])
    for (const d of dots) {
      const [x, y, z] = turn(d)
      if (z < 0.02) continue
      const light = clamp(0.2 + z * 0.45 + (-x * 0.5 + y * 0.45) * 0.55)
      bright[Math.min(5, Math.floor(light * 6))].push(cx + x * R, cy - y * R, 0.7 + z * 1.15)
    }
    bright.forEach((list, i) => {
      c.fillStyle = col.heat(0.26 + i * 0.125)
      c.beginPath()
      for (let k = 0; k < list.length; k += 3) {
        c.moveTo(list[k] + list[k + 2], list[k + 1])
        c.arc(list[k], list[k + 1], list[k + 2], 0, Math.PI * 2)
      }
      c.fill()
    })

    // 飛來飛去的
    wait -= dt
    if (wait <= 0) {
      wait = rng.range(0.08, 0.26)
      arcs.push(launch())
    }
    for (const a of arcs) {
      a.age += dt
      const [p, q] = [spots[a.from], spots[a.to]]
      const between = Math.acos(clamp(p[0] * q[0] + p[1] * q[1] + p[2] * q[2], -1, 1))
      const high = 0.12 + between * 0.2
      const along = (k: number): Vec => {
        const [m, n] = [Math.sin((1 - k) * between) / Math.sin(between), Math.sin(k * between) / Math.sin(between)]
        const up = 1 + Math.sin(k * Math.PI) * high
        return turn([(p[0] * m + q[0] * n) * up, (p[1] * m + q[1] * n) * up, (p[2] * m + q[2] * n) * up])
      }
      const head = (a.age / a.life) * 1.45
      const color = a.from === 0 ? col.sun : col.series[1]
      const SEGMENTS = 26
      for (let k = 0; k < SEGMENTS; k++) {
        const [s, e] = [head - 0.45 * (1 - k / SEGMENTS), head - 0.45 * (1 - (k + 1) / SEGMENTS)]
        if (e < 0 || s > 1) continue
        const [A, B] = [along(clamp(s)), along(clamp(e))]
        // 繞到背面、又被球擋住的不畫
        if (B[2] < 0 && Math.hypot(B[0], B[1]) < 1) continue
        c.globalAlpha = (k / SEGMENTS) ** 1.4
        c.strokeStyle = color
        c.lineWidth = 1 + (k / SEGMENTS) * 1.3
        c.beginPath()
        c.moveTo(cx + A[0] * R, cy - A[1] * R)
        c.lineTo(cx + B[0] * R, cy - B[1] * R)
        c.stroke()
      }
      c.globalAlpha = 1
      if (head < 1) {
        const [x, y, z] = along(clamp(head))
        if (z > 0 || Math.hypot(x, y) > 1) dot(c, cx + x * R, cy - y * R, 2.2, col.text)
      } else if (head - dt * 1.45 / a.life < 1) rings.push({ at: a.to, age: 0 })
    }
    for (let i = arcs.length - 1; i >= 0; i--) if (arcs[i].age > arcs[i].life) arcs.splice(i, 1)
    // 到了的地方盪開一圈
    for (const ring of rings) {
      ring.age += dt
      const [x, y, z] = turn(spots[ring.at])
      if (z <= 0) continue
      c.globalAlpha = clamp(1 - ring.age / 1.2)
      c.strokeStyle = col.sun
      c.lineWidth = 1.4
      c.beginPath()
      c.ellipse(cx + x * R, cy - y * R, 3 + ring.age * 17, (3 + ring.age * 17) * Math.max(0.25, z), Math.atan2(-y, x) + Math.PI / 2, 0, Math.PI * 2)
      c.stroke()
    }
    c.globalAlpha = 1
    while (rings.length > 0 && rings[0].age > 1.2) rings.shift()

    CITIES.forEach(([name], i) => {
      const [x, y, z] = turn(spots[i])
      if (z < 0.12) return
      const [px, py] = [cx + x * R, cy - y * R]
      dot(c, px, py, i === 0 ? 4 : 2.6, col.panel)
      dot(c, px, py, i === 0 ? 3 : 1.8, i === 0 ? col.sun : col.text)
      c.globalAlpha = clamp((z - 0.12) * 4)
      label(f, name, px + 7, py - 7, { size: 11, color: col.text, bold: i === 0, outline: true })
      c.globalAlpha = 1
    })
  }
}

/** 誰最吵：會一直超車的長條圖 */
export const race: MakeChart = (rng) => {
  const items = ['「在嗎」', '會議邀請', '長輩圖', '團購揪團', '電子報', '已讀未回', '薪資單', '讚美'].map((name, i) => ({ name, value: 900 * 0.72 ** i + 40, speed: 60 * 0.72 ** i, y: i }))
  return (f) => {
    const { c, w, h, dt, col } = f
    for (const it of items) {
      if (rng.chance(dt * 0.35)) it.speed = rng.range(4, it.name === '讚美' ? 5 : 95)
      it.value += it.speed * dt * rng.range(0.4, 1.6)
    }
    const order = items.toSorted((a, b) => b.value - a.value)
    const top = order[0].value
    // 快滿的時候整體縮小，數字才不會大到不像話
    if (top > 9000) for (const it of items) it.value *= 0.35
    const row = (h - 14) / items.length
    order.forEach((it, i) => {
      it.y = ease(it.y, i, 5, dt)
      const y = 6 + (it.y + 0.5) * row
      const wide = ((w - 142) * it.value) / top
      c.fillStyle = col.heat(0.34 + 0.4 * (it.value / top))
      c.beginPath()
      c.roundRect(76, y - Math.min(8, row * 0.32), Math.max(3, wide), Math.min(16, row * 0.64), [0, 4, 4, 0])
      c.fill()
      label(f, it.name, 70, y, { align: 'right', size: 11, color: col.text })
      label(f, Math.round(it.value).toLocaleString('en-US'), 84 + wide, y, { size: 11 })
    })
  }
}

/** 延遲熱圖：每一欄是一小段時間，越亮表示越多回信卡在那個時間 */
export const latency: MakeChart = (rng) => {
  const [COLS, ROWS] = [56, 14]
  const drift = wander(rng, 0.35, 0.03, 0.18, 0.62)
  let jam = 0
  const column = () => {
    const center = drift()
    if (rng.chance(0.035)) jam = 7
    jam = Math.max(0, jam - 1)
    return Array.from({ length: ROWS }, (_, r) => {
      const y = r / (ROWS - 1)
      return clamp(bell(y, center, 0.15) * rng.range(0.6, 1) + bell(y, 0.9, 0.12) * (jam / 7) * rng.range(0.6, 1.1) + rng.next() * 0.06)
    })
  }
  const data = Array.from({ length: COLS }, column)
  let slide = 0
  return (f) => {
    const { c, w, h, dt, at, col } = f
    slide += dt * 2.4
    while (slide >= 1) {
      slide -= 1
      data.push(column())
      data.shift()
    }
    const [left, right, top, bottom] = [44, w - 8, 4, h - 20]
    const [cw, ch] = [(right - left) / (COLS - 1), (bottom - top) / ROWS]
    c.save()
    c.beginPath()
    c.rect(left, top, right - left, bottom - top)
    c.clip()
    data.forEach((values, i) =>
      values.forEach((v, r) => {
        c.fillStyle = col.heat(0.05 + v * 0.93)
        c.fillRect(left + (i - slide) * cw, bottom - (r + 1) * ch, cw - 1, ch - 1)
      }),
    )
    c.restore()
    ;['馬上', '一小時', '明天', '下週一'].forEach((s, i) => label(f, s, left - 6, lerp(bottom - ch / 2, top + ch / 2, i / 3), { align: 'right' }))
    label(f, jam > 0 ? '⚠ 有人在群組開了投票' : '收信到回信', left, h - 8, { color: jam > 0 ? col.text : col.muted })
    label(f, '現在', right, h - 8, { align: 'right' })
    if (!at || at.x < left || at.x > right || at.y < top || at.y > bottom) return
    const [i, r] = [Math.floor((at.x - left) / cw + slide), Math.floor((bottom - at.y) / ch)]
    const v = data[i]?.[r]
    if (v !== undefined) tip(f, at.x, at.y, [`${Math.round(v * 480)} 封`, ['馬上回', '一小時內', '明天再說', '下週一'][Math.min(3, Math.floor((r / ROWS) * 4))]])
  }
}

type Call = { name: string; size: number; kids?: Call[] }
const STACK: Call = {
  name: '上班()',
  size: 100,
  kids: [
    {
      name: '開會()',
      size: 44,
      kids: [
        { name: '等人到齊()', size: 13, kids: [{ name: '傳訊息問人在哪()', size: 8 }] },
        { name: '投影機接不上()', size: 9, kids: [{ name: '換一條線()', size: 5, kids: [{ name: '換回來()', size: 3 }] }] },
        { name: '唸投影片()', size: 16, kids: [{ name: '假裝在做筆記()', size: 12, kids: [{ name: '想晚餐()', size: 10 }] }] },
      ],
    },
    {
      name: '改簡報()',
      size: 24,
      kids: [
        { name: '改顏色()', size: 10, kids: [{ name: '改回來()', size: 9 }] },
        { name: '對齊()', size: 11, kids: [{ name: '差 1px()', size: 8 }] },
      ],
    },
    { name: '回訊息()', size: 21, kids: [{ name: '打「收到」()', size: 12, kids: [{ name: '刪掉重打()', size: 7 }] }, { name: '已讀()', size: 6 }] },
    { name: '做事()', size: 4 },
  ],
}
/** 火焰圖：時間都花在哪個函式 */
export const flame: MakeChart = (rng) => {
  type Box = { name: string; row: number; x: number; wide: number; heat: number }
  const sway = new Map<Call, () => number>()
  const boxes = (call: Call, row: number, x: number, wide: number, out: Box[]) => {
    out.push({ name: call.name, row, x, wide, heat: 0.36 + ((call.name.length * 37) % 10) * 0.035 })
    const kids = call.kids ?? []
    const sizes = kids.map((k) => {
      if (!sway.has(k)) sway.set(k, wander(rng, 1, 0.012, 0.86, 1.14))
      return k.size * sway.get(k)!()
    })
    const full = Math.max(call.size, sizes.reduce((a, b) => a + b, 0))
    let left = x
    kids.forEach((k, i) => {
      const own = (sizes[i] / full) * wide
      boxes(k, row + 1, left, own, out)
      left += own
    })
    return out
  }
  return (f) => {
    const { c, w, h, at, col } = f
    const all = boxes(STACK, 0, 0, w - 16, [])
    const tall = Math.min(38, (h - 24) / 5)
    let over: Box | undefined
    for (const b of all) {
      const [x, y] = [8 + b.x, h - 18 - (b.row + 1) * tall]
      const on = at && at.x >= x && at.x < x + b.wide && at.y >= y && at.y < y + tall
      if (on) over = b
      c.fillStyle = col.heat(on ? 0.86 : b.heat)
      c.beginPath()
      c.roundRect(x, y, Math.max(1, b.wide - 2), tall - 2, 3)
      c.fill()
      label(f, b.name, x + 5, y + tall / 2 - 0.5, { size: 11, color: b.heat > 0.6 || on ? col.panel : col.text, max: b.wide - 10 })
    }
    label(f, over ? `${over.name} 佔 ${((over.wide / (w - 16)) * 100).toFixed(1)}%` : '取樣 8 小時，99 Hz', 8, h - 7)
  }
}

const SERVICES: [name: string, x: number, y: number, to: number[]][] = [
  ['閘道', 0.08, 0.5, [1, 2, 3]],
  ['登入', 0.3, 0.16, [4, 7]],
  ['購物車', 0.32, 0.52, [4, 5, 6]],
  ['搜尋', 0.27, 0.86, [6, 8]],
  ['快取', 0.55, 0.3, [9]],
  ['付款', 0.56, 0.62, [9, 10]],
  ['推薦', 0.53, 0.9, [8, 10]],
  ['通知', 0.58, 0.08, [11]],
  ['沒人敢關的那台', 0.78, 0.86, []],
  ['資料庫', 0.8, 0.36, [11]],
  ['帳務（2009）', 0.82, 0.62, [8]],
  ['備份（應該有）', 0.86, 0.12, []],
]
/** 微服務拓樸：請求一顆一顆跑過去，偶爾有一台發燒 */
export const services: MakeChart = (rng) => {
  const heat = SERVICES.map(() => 0)
  type Pulse = { from: number; to: number; k: number; speed: number }
  const pulses: Pulse[] = []
  let wait = 0
  return (f) => {
    const { c, w, h, t, dt, col } = f
    const place = (i: number): [number, number] => [12 + SERVICES[i][1] * (w - 70) + Math.sin(t * 0.7 + i * 2) * 3, 14 + SERVICES[i][2] * (h - 40) + Math.cos(t * 0.6 + i) * 3]
    const middle = (a: number, b: number, k: number): [number, number] => {
      const [[ax, ay], [bx, by]] = [place(a), place(b)]
      const m = 1 - k
      const bend = (ax + bx) / 2
      return [m ** 3 * ax + 3 * m * m * k * bend + 3 * m * k * k * bend + k ** 3 * bx, m ** 3 * ay + 3 * m * m * k * ay + 3 * m * k * k * by + k ** 3 * by]
    }
    c.lineWidth = 1.2
    SERVICES.forEach(([, , , to], a) => {
      for (const b of to) {
        const [[ax, ay], [bx, by]] = [place(a), place(b)]
        c.strokeStyle = col.muted
        c.globalAlpha = 0.35
        c.beginPath()
        c.moveTo(ax, ay)
        c.bezierCurveTo((ax + bx) / 2, ay, (ax + bx) / 2, by, bx, by)
        c.stroke()
        c.globalAlpha = 1
      }
    })
    wait -= dt
    if (wait <= 0) {
      wait = rng.range(0.05, 0.18)
      pulses.push({ from: 0, to: rng.pick(SERVICES[0][3]), k: 0, speed: rng.range(0.9, 1.7) })
    }
    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i]
      p.k += dt * p.speed * (heat[p.to] > 0.5 ? 0.35 : 1)
      const [x, y] = middle(p.from, p.to, clamp(p.k))
      dot(c, x, y, 2.2, heat[p.to] > 0.5 ? col.up : col.sun)
      if (p.k < 1) continue
      const next = SERVICES[p.to][3]
      heat[p.to] = clamp(heat[p.to] + (rng.chance(0.02) ? 0.9 : 0.02))
      if (next.length === 0 || pulses.length > 90) pulses.splice(i, 1)
      else Object.assign(p, { from: p.to, to: rng.pick(next), k: 0 })
    }
    SERVICES.forEach(([name], i) => {
      heat[i] = ease(heat[i], 0, 0.35, dt)
      const [x, y] = place(i)
      const hot = heat[i] > 0.5
      if (hot) {
        c.globalAlpha = 0.25 + 0.2 * Math.sin(t * 9)
        dot(c, x, y, 13, col.up)
        c.globalAlpha = 1
      }
      dot(c, x, y, 6.5, col.panel)
      dot(c, x, y, 5, hot ? col.up : col.series[2])
      label(f, hot ? `${name} 發燒了` : name, x + 10, y + 11, { color: hot ? col.text : col.muted })
    })
  }
}

/** 一整週每個小時有多少訊息：內圈是星期一，外圈是星期日 */
export const clock: MakeChart = (rng) => {
  const DAYS = [...'一二三四五六日']
  const value = (day: number, hour: number) => {
    const work = day < 5 ? bell(hour, 10, 1.8) * 0.45 + bell(hour, 15, 1.8) * 0.4 : 0.04
    // 快下班的時候和週末半夜最多
    return clamp(work + (day < 5 ? bell(hour, 17.6, 0.75) * 1.05 : bell(hour, 23.4, 1.4) * 0.85) + rng.next() * 0.13)
  }
  const goal = DAYS.map((_, d) => Array.from({ length: 24 }, (_, i) => value(d, i)))
  const now = goal.map((r) => r.map(() => 0))
  return (f) => {
    const { c, w, h, t, dt, at, col } = f
    const R = Math.min(w / 2 - 18, h / 2 - 14)
    const [cx, cy, inner] = [w / 2, h / 2, R * 0.26]
    const ring = (R - inner) / 7
    if (rng.chance(dt * 2)) {
      const [d, i] = [rng.int(7), rng.int(24)]
      goal[d][i] = value(d, i)
    }
    const angle = (i: number) => (i / 24) * Math.PI * 2 - Math.PI / 2
    let over: [number, number] | null = null
    if (at) {
      const [dx, dy] = [at.x - cx, at.y - cy]
      const [day, hour] = [Math.floor((Math.hypot(dx, dy) - inner) / ring), Math.floor((((Math.atan2(dy, dx) + Math.PI / 2) / (Math.PI * 2) + 1) % 1) * 24)]
      if (day >= 0 && day < 7) over = [day, hour]
    }
    for (let d = 0; d < 7; d++)
      for (let i = 0; i < 24; i++) {
        now[d][i] = ease(now[d][i], goal[d][i], 1.6, dt)
        const [from, to] = [inner + d * ring, inner + (d + 1) * ring - 1.5]
        c.beginPath()
        c.arc(cx, cy, to, angle(i) + 0.012, angle(i + 1) - 0.012)
        c.arc(cx, cy, from, angle(i + 1) - 0.02, angle(i) + 0.02, true)
        c.closePath()
        c.fillStyle = col.heat(0.07 + now[d][i] * 0.91)
        c.fill()
      }
    // 掃過去的指針
    const hand = angle((t * 0.9) % 24)
    c.strokeStyle = col.text
    c.lineWidth = 1.2
    c.beginPath()
    c.moveTo(cx + Math.cos(hand) * inner, cy + Math.sin(hand) * inner)
    c.lineTo(cx + Math.cos(hand) * R, cy + Math.sin(hand) * R)
    c.stroke()
    for (const i of [0, 6, 12, 18]) label(f, String(i), cx + Math.cos(angle(i)) * (R + 9), cy + Math.sin(angle(i)) * (R + 9), { align: 'center' })
    label(f, '17:55', cx, cy - 6, { align: 'center', bold: true, size: 12, color: col.text })
    label(f, '最多', cx, cy + 8, { align: 'center' })
    if (over) tip(f, at!.x, at!.y, [`星期${DAYS[over[0]]} ${over[1]}:00`, `${Math.round(now[over[0]][over[1]] * 96)} 則訊息`])
  }
}

/** 需求流向：誰丟過來、最後去了哪裡 */
export const flow: MakeChart = (rng) => {
  const from: [string, number][] = [
    ['客戶', 0.36],
    ['老闆', 0.3],
    ['同事', 0.22],
    ['自己', 0.12],
  ]
  const to: [string, number][] = [
    ['明天再說', 0.42],
    ['已讀', 0.27],
    ['假裝沒看到', 0.2],
    ['做完', 0.11],
  ]
  const beads = Array.from({ length: 90 }, () => ({ k: rng.next() * 2, a: 0, b: 0, side: rng.next(), speed: rng.range(0.28, 0.5), fresh: true }))
  const stack = (list: [string, number][], top: number, tall: number, gap: number) => {
    let y = top
    return list.map(([name, share]) => {
      const size = share * (tall - gap * (list.length - 1))
      const at = { name, y, size, share }
      y += size + gap
      return at
    })
  }
  return (f) => {
    const { c, w, h, dt, col } = f
    const [left, mid, right] = [44, w / 2, w - 74]
    const A = stack(from, 6, h - 12, 9)
    const B = stack(to, 6, h - 12, 9)
    const M1 = stack(from, h * 0.18, h * 0.64, 0)
    const M2 = stack(to, h * 0.18, h * 0.64, 0)
    const band = (x1: number, p: (typeof A)[number], x2: number, q: (typeof A)[number], color: string) => {
      const m = (x1 + x2) / 2
      c.beginPath()
      c.moveTo(x1, p.y)
      c.bezierCurveTo(m, p.y, m, q.y, x2, q.y)
      c.lineTo(x2, q.y + q.size)
      c.bezierCurveTo(m, q.y + q.size, m, p.y + p.size, x1, p.y + p.size)
      c.closePath()
      c.fillStyle = color
      c.globalAlpha = 0.3
      c.fill()
      c.globalAlpha = 1
    }
    A.forEach((p, i) => band(left + 5, p, mid - 3, M1[i], col.heat(0.42 + i * 0.07)))
    B.forEach((q, i) => band(mid + 3, M2[i], right - 5, q, col.heat(0.72 - i * 0.09)))
    for (const b of beads) {
      b.k += dt * b.speed
      if (b.k >= 2 || b.fresh) {
        if (!b.fresh) b.k = 0
        b.fresh = false
        b.a = from.indexOf(rng.weighted(from, (x) => x[1]))
        b.b = to.indexOf(rng.weighted(to, (x) => x[1]))
      }
      const first = b.k < 1
      const [p, q, x1, x2] = first ? [A[b.a], M1[b.a], left, mid] : [M2[b.b], B[b.b], mid, right]
      const k = b.k % 1
      const bend = k * k * (3 - 2 * k)
      dot(c, lerp(x1, x2, k), lerp(p.y + p.size * b.side, q.y + q.size * b.side, bend), 1.5, col.text)
    }
    c.fillStyle = col.text
    for (const p of A) c.fillRect(left, p.y, 4, p.size)
    for (const q of B) c.fillRect(right - 4, q.y, 4, q.size)
    c.fillStyle = col.sun
    c.fillRect(mid - 3, h * 0.18, 6, h * 0.64)
    for (const p of A) label(f, p.name, left - 7, p.y + p.size / 2, { align: 'right', size: 11, color: col.text })
    for (const q of B) {
      label(f, q.name, right + 6, q.y + q.size / 2 - (q.size > 26 ? 6 : 0), { size: 11, color: col.text })
      if (q.size > 26) label(f, `${Math.round(q.share * 100)}%`, right + 6, q.y + q.size / 2 + 8)
    }
    label(f, '你', mid, h * 0.18 - 9, { align: 'center', size: 12, bold: true, color: col.text })
  }
}
