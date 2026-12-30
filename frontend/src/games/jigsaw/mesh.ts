/**
 * 拼片的三角網格。每一片有兩圈頂點：外圈在切線上，內圈往裡縮一點點，中間那一圈是斜邊（受光的倒角）。
 * 內圈縮多少、影子往外暈多少都在著色器裡算（`painter.ts`），所以網格做一次就好，縮放、移動都不用重做。
 */

import type { Cut } from './cut'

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
    /** 往外張開多寬會跟旁邊的撞在一起：凹進去的急彎，影子只能到彎的圓心 */
    const room = (i: number) => {
      const [a, b] = [normal(i - 1, i), normal(i, i + 1)]
      const turn = a[0] * b[1] - a[1] * b[0]
      if (turn > -0.01) return 15
      const step = (j: number) => Math.hypot((px(j + 1) - px(j)) * ax, (py(j + 1) - py(j)) * ay)
      return Math.min(15, Math.floor((Math.min(step(i - 1), step(i)) / -turn) * 128))
    }
    const body: number[] = []
    const halo: number[] = []
    /** 外框第 i 點的外圈頂點編號；內圈是它加一 */
    const ring = new Array<number>(n)
    const ends = sides.map(({ from, head, tail }, s) => {
      return { from, to: sides[s + 1]?.from ?? n, head: outward(...head), tail: outward(...tail) }
    })
    ends.forEach(({ from, to, head, tail }, s) => {
      const before = ends[(s + 3) % 4].tail
      const after = ends[(s + 1) % 4].head
      for (let i = from; i <= to; i++) {
        let [nx, ny] = i === from ? head : tail
        // 角上往內縮要同時離開兩條邊，斜邊才會在對角線上接起來
        let [ix, iy] = i === from ? [head[0] + before[0], head[1] + before[1]] : [tail[0] + after[0], tail[1] + after[1]]
        if (i > from && i < to) {
          const [a, b] = [normal(i - 1, i), normal(i, i + 1)]
          const len = Math.hypot(a[0] + b[0], a[1] + b[1]) || 1
          nx = ix = (a[0] + b[0]) / len
          ny = iy = (a[1] + b[1]) / len
        }
        const outer = vertex(piece, px(i), py(i), nx, ny, -ix, -iy, 0, 1 << s)
        vertex(piece, px(i), py(i), nx, ny, -ix, -iy, 1, (1 << s) | ((i > from && i < to ? room(i) : 15) << 4))
        if (i < to) {
          ring[i] = outer
          const strip = [outer, outer + 2, outer + 3, outer, outer + 3, outer + 1]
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
