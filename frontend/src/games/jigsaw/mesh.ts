/**
 * 拼片的三角網格。每一片有兩圈頂點：外圈在切線上，內圈往裡縮一點點，中間那一圈是斜邊（受光的倒角）。
 * 內圈縮多少、影子往外暈多少都在著色器裡算（`painter.ts`），所以網格做一次就好，縮放、移動都不用重做。
 */

import type { Cut } from './cut'

/** 放大看的時候斜邊多寬（片）：內圈怎麼縮照這個寬度算。縮小時斜邊會再寬一點（`painter.ts`），那時已經看不出細節 */
export const BEVEL = 0.042
/** 影子最寬張開到這裡（1/128 片），超過就不用限制 */
const MAX_ROOM = 15
/** 直的邊上補哪些點來算距離：靠近角落的密一點 */
const STRAIGHT = [0.01, 0.025, 0.05, 0.09, 0.15, 0.25, 0.5, 0.75, 0.85, 0.91, 0.95, 0.975, 0.99]

/**
 * 一個頂點 16 bytes：位置 f32×2、法線 i8×2、往內 i8×2（存一半）、第幾片 u16、內外圈 u8、
 * 哪條邊（低四位）和影子最多往外張開多寬（高四位，單位是 1/128 片，15 是不限）u8
 */
export const VERTEX_BYTES = 16

export type Mesh = {
  vertices: ArrayBuffer
  indices: Uint32Array<ArrayBuffer>
  /** 第 p 片的面和斜邊是索引的 body[p] 到 body[p + 1]，影子是 halo[p] 到 halo[p + 1] */
  body: Uint32Array
  halo: Uint32Array
}

/** 讓出畫面：幾千片要算一陣子，載入動畫才不會卡住 */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve))

/** `ax`、`ay` 是一片真正的長寬（面積是 1），法線要照這個比例算；`detail` 是一條邊切成幾小段 */
export async function buildMesh(cut: Cut, ax: number, ay: number, detail: number): Promise<Mesh> {
  const count = cut.cols * cut.rows
  // 每條邊頭尾都有自己的頂點（法線不同），四個角各再加三個給影子的圓角
  const maxVertices = count * (4 * (detail + 1) * 2 + 12)
  const vertices = new ArrayBuffer(maxVertices * VERTEX_BYTES)
  const f32 = new Float32Array(vertices)
  const i8 = new Int8Array(vertices)
  const u16 = new Uint16Array(vertices)
  const u8 = new Uint8Array(vertices)
  const bodies: number[][] = []
  const halos: number[][] = []
  let next = 0

  const vertex = (piece: number, x: number, y: number, nx: number, ny: number, ix: number, iy: number, k: number, mask: number) => {
    const at = next * VERTEX_BYTES
    f32[at / 4] = x
    f32[at / 4 + 1] = y
    i8[at + 8] = Math.round(nx * 127)
    i8[at + 9] = Math.round(ny * 127)
    i8[at + 10] = Math.round(ix * 63.5)
    i8[at + 11] = Math.round(iy * 63.5)
    u16[at / 2 + 6] = piece
    u8[at + 14] = k
    u8[at + 15] = mask
    return next++
  }

  let rested = performance.now()
  for (let piece = 0; piece < count; piece++) {
    const { points, sides } = cut.outline(piece, detail)
    const n = points.length / 2
    const px = (i: number) => points[(i % n) * 2]
    const py = (i: number) => points[(i % n) * 2 + 1]
    /** 往 (dx, dy) 走的邊，朝外的法線 */
    const outward = (dx: number, dy: number): [number, number] => {
      const len = Math.hypot(dx * ax, dy * ay) || 1
      return [(dy * ay) / len, (-dx * ax) / len]
    }
    const normal = (i: number, j: number) => outward(px(j) - px(i), py(j) - py(i))
    const corner = (i: number, [nx, ny]: [number, number]): Rim => ({ x: px(i) * ax, y: py(i) * ay, nx, ny, corner: true })
    const body: number[] = []
    const halo: number[] = []
    /** 外框第 i 點的外圈頂點編號；內圈是它加一 */
    const ring = new Array<number>(n)
    const ends = sides.map(({ from, head, tail }, s) => {
      return { from, to: sides[s + 1]?.from ?? n, head: outward(...head), tail: outward(...tail) }
    })
    const rim: Rim[] = []
    ends.forEach(({ from, to, head, tail }) => {
      // 直的邊只有頭尾兩點：中間補幾個只拿來算距離的點（下面走到的時候跳過）
      if (to === from + 1) {
        const [a, b] = [corner(from, head), corner(to, tail)]
        rim.push(a, ...STRAIGHT.map((t) => ({ ...a, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, corner: false })), b)
        return
      }
      for (let i = from; i <= to; i++) {
        if (i === from || i === to) {
          rim.push(corner(i, i === from ? head : tail))
          continue
        }
        const [a, b] = [normal(i - 1, i), normal(i, i + 1)]
        const len = Math.hypot(a[0] + b[0], a[1] + b[1]) || 1
        rim.push({ x: px(i) * ax, y: py(i) * ay, nx: (a[0] + b[0]) / len, ny: (a[1] + b[1]) / len, corner: false })
      }
    })
    const [inner, outer] = clearance(rim)
    const inward = shrink(rim, inner)
    let at = 0
    ends.forEach(({ from, to, tail }, s) => {
      const after = ends[(s + 1) % 4].head
      for (let i = from; i <= to; i++, at++) {
        const { nx, ny } = rim[at]
        const [ix, iy] = inward[at]
        const v = vertex(piece, px(i), py(i), nx, ny, ix, iy, 0, 1 << s)
        // 影子最多張開到會碰到自己另一邊的地方（凹進去的彎、尖角）
        vertex(piece, px(i), py(i), nx, ny, ix, iy, 1, (1 << s) | (Math.floor(outer[at] * 128) << 4))
        if (to === from + 1 && i === from) at += STRAIGHT.length
        if (i < to) {
          ring[i] = v
          const strip = [v, v + 2, v + 3, v, v + 3, v + 1]
          body.push(...strip)
          halo.push(...strip)
        }
      }
      // 影子的圓角：兩條邊都露在外面的時候才張開
      const mask = (1 << s) | (1 << ((s + 1) % 4)) | (15 << 4)
      const middle = Math.hypot(tail[0] + after[0], tail[1] + after[1]) || 1
      const fan = [tail, [(tail[0] + after[0]) / middle, (tail[1] + after[1]) / middle], after].map(([nx, ny]) =>
        vertex(piece, px(to), py(to), nx, ny, 0, 0, 1, mask),
      )
      const corner = fan[0] - 2
      halo.push(corner, fan[0], fan[1], corner, fan[1], fan[2])
    })
    for (const i of triangulate(points, n)) {
      body.push(ring[i] + 1)
      halo.push(ring[i])
    }
    bodies.push(body)
    halos.push(halo)
    if (performance.now() - rested > 14) {
      await breathe()
      rested = performance.now()
    }
  }

  const total = [...bodies, ...halos].reduce((sum, list) => sum + list.length, 0)
  const indices = new Uint32Array(total)
  let at = 0
  const pack = (lists: number[][]) => {
    const from = new Uint32Array(count + 1)
    lists.forEach((list, p) => {
      from[p] = at
      indices.set(list, at)
      at += list.length
    })
    from[count] = at
    return from
  }
  const body = pack(bodies)
  const halo = pack(halos)
  return { vertices: vertices.slice(0, next * VERTEX_BYTES), indices, body, halo }
}

/** 外框上的一點（真正的長度）和朝外的法線；四個角各有兩點，位置一樣、法線不同 */
type Rim = { x: number; y: number; nx: number; ny: number; corner: boolean }

/**
 * 貼著外框的每一點往內、往外各畫一個圓，不碰到外框別的地方最大能畫多大（半徑）；
 * 往內只看到 `BEVEL`、往外只看到影子最寬的地方，再大就不用管了。
 */
function clearance(rim: Rim[]): [inner: number[], outer: number[]] {
  const n = rim.length
  const most = (MAX_ROOM + 0.5) / 128
  const inner = new Array<number>(n).fill(BEVEL)
  const outer = new Array<number>(n).fill(most)
  let step = 0
  for (let i = 0; i < n; i++) {
    const [p, q] = [rim[i], rim[(i + 1) % n]]
    step = Math.max(step, Math.hypot(q.x - p.x, q.y - p.y))
  }
  const reach = 2 * most
  for (let i = 0; i < n; i++) {
    const { x, y, nx, ny } = rim[i]
    let a = BEVEL
    let b = most
    for (let j = 0; j < n; j++) {
      const q = rim[j]
      const dx = q.x - x
      const dy = q.y - y
      const far = dx * dx + dy * dy
      if (far > reach * reach) {
        // 太遠，碰不到；外框是連著的，接下來幾點也還到不了附近，直接跳過
        j += Math.floor((Math.sqrt(far) - reach) / step)
        continue
      }
      const ahead = dx * nx + dy * ny
      if (ahead > 1e-9) {
        if (far < 2 * b * ahead) b = far / (2 * ahead)
      } else if (ahead < -1e-9 && far < -2 * a * ahead) a = far / (-2 * ahead)
    }
    inner[i] = a
    outer[i] = b
  }
  return [inner, outer]
}

/**
 * 內圈：每一點往內縮多少（單位是 `BEVEL`）。一般就是沿著法線縮一個 `BEVEL`；
 * 靠近尖角的縮進去會跑到另一條邊那裡，這些點全部收到兩邊內圈交會的那一點，斜邊才會在角上乾淨地接起來。
 */
function shrink(rim: Rim[], inner: number[]): [x: number, y: number][] {
  const n = rim.length
  const fits = rim.map((p, i) => !p.corner && inner[i] >= BEVEL * 0.999)
  const out = rim.map(({ nx, ny }): [number, number] => [-nx, -ny])
  const first = fits.indexOf(true)
  for (let k = 1; first >= 0 && k <= n; k++) {
    if (fits[(first + k) % n]) continue
    const from = k
    while (!fits[(first + k) % n]) k++
    // a、c 是前後縮得進去的點：兩邊的內圈從那裡照原本的方向延伸，在哪裡碰到
    const [a, c] = [rim[(first + from - 1) % n], rim[(first + k) % n]]
    const [ax, ay] = [a.x - a.nx * BEVEL, a.y - a.ny * BEVEL]
    const [cx, cy] = [c.x - c.nx * BEVEL, c.y - c.ny * BEVEL]
    const turn = a.nx * c.ny - a.ny * c.nx
    const t = ((cx - ax) * c.nx + (cy - ay) * c.ny) / turn
    const [x, y] = Math.abs(turn) > 0.05 ? [ax - a.ny * t, ay + a.nx * t] : [(ax + cx) / 2, (ay + cy) / 2]
    for (let j = from; j < k; j++) {
      const at = (first + j) % n
      const p = rim[at]
      const [dx, dy] = [(x - p.x) / BEVEL, (y - p.y) / BEVEL]
      // 離太遠的不是尖角，是比兩條斜邊還細的地方：縮到中間就好
      const r = Math.hypot(dx, dy) < 4 ? 0 : inner[at] / BEVEL
      out[at] = r ? [-p.nx * r, -p.ny * r] : short(dx, dy)
    }
  }
  return out
}

/** 很尖的角會縮得很遠，頂點的格式最多存兩倍 */
function short(x: number, y: number): [number, number] {
  const k = Math.min(1, 1.98 / (Math.hypot(x, y) || 1))
  return [x * k, y * k]
}

/**
 * 耳切法：拼片的外框沒有洞、不會自己打結，一百個點左右直接切就夠快。
 * 外框是順時針（y 往下），凸角的外積是正的。回傳三個一組的點編號。
 */
export function triangulate(points: ArrayLike<number>, n: number): number[] {
  const out: number[] = []
  const prev = Array.from({ length: n }, (_, i) => (i + n - 1) % n)
  const next = Array.from({ length: n }, (_, i) => (i + 1) % n)
  const cross = (a: number, b: number, c: number) =>
    (points[b * 2] - points[a * 2]) * (points[c * 2 + 1] - points[b * 2 + 1]) -
    (points[b * 2 + 1] - points[a * 2 + 1]) * (points[c * 2] - points[b * 2])
  // 只有凹角會擋住別人的耳朵；凸角切過之後還是凸的
  const hollow = Array.from({ length: n }, (_, i) => i).filter((i) => cross(prev[i], i, next[i]) <= 0)
  const gone = new Uint8Array(n)
  let left = n
  let i = 0
  let stuck = 0
  while (left > 3) {
    const a = prev[i]
    const c = next[i]
    const ear =
      cross(a, i, c) > 0 &&
      !hollow.some((p) => !gone[p] && p !== a && p !== i && p !== c && cross(a, i, p) >= 0 && cross(i, c, p) >= 0 && cross(c, a, p) >= 0)
    // 繞一圈都沒有耳朵（數字誤差）：硬切一個，總比卡住好
    if (ear || stuck > left) {
      out.push(a, i, c)
      gone[i] = 1
      next[a] = c
      prev[c] = a
      left--
      stuck = 0
      i = next[c]
    } else {
      stuck++
      i = c
    }
  }
  out.push(prev[i], i, next[i])
  return out
}
