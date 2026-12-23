// 渾天巨像的模型：站在蓮座上的石頭神像。胸口是一顆蓮苞，裡面包著星核（花瓣張開時是弱點）；
// 外面一圈一圈是渾天儀的環，背後一輪日冕，頭上一對彎月角；肩、手臂、下襬都是浮著的石塊，靠能量連在一起。
// 這裡只管「長什麼樣子」：每個關節一塊料（`Clay`），站好時擺在哪裡；怎麼動在 `boss.ts`。
// 全部合成一個網格、一個材質，一次 draw call；遮蔽在開場時烘一次（`mecha/mechbake.ts`）。
import { MathUtils, Matrix4, Quaternion, Vector3, type BufferGeometry, type WebGLRenderer, type WebGLRenderTarget } from 'three'
import { bakeOcclusion, canBake, type BakePiece } from '../mecha/mechbake'
import { packCharts, type Chart } from '../mecha/mechgeo'
import { BossSkin } from './bossmat'
import { facePoint, FACE_H, FACE_W } from './face'
import { createOrnament } from './ornament'
import { assemble, bevel, chamfer, Clay, LOOK, mirrored, ORN, place, round, subdivide, type Fill, type Mark, type P2, type Stop } from './sculpt'
import type { StoneMaps } from './stone'

const { clamp, smoothstep } = MathUtils
const { basalt, stone, gold, glow } = LOOK
const PI = Math.PI
/** 往上擠的東西（底座、圓環）：剖面的 z 朝上 */
const UP = place(0, 0, 0, -PI / 2)
const v3 = (x: number, y: number, z: number) => new Vector3(x, y, z)

/** 站好時的一個關節：`at` 是相對上一層的位置，`set` 相同的烘遮蔽時互相擋光 */
export type Joint = { id: string; parent: string | null; at: Matrix4; clay: Clay | null; set?: string }

/** 花苞的半徑、上下各幾片 */
const BUD = 3.65
export const PETALS = 6
/** 渾天儀的環：半徑（最後一圈最後階段才有） */
export const RINGS = [5.5, 6.15, 6.85, 9.6]
export const ROBES = 8

/** 圓切成幾段、板子切多細的倍數（低、中畫質少一點） */
let fineness = 1
const circle = (r: number, n: number) => round(r, Math.max(12, Math.round(n * fineness)))
const split = (outline: P2[], max: number) => subdivide(outline, max / fineness)

/** 以身體的軸為中心，把剛剛加的東西繞一圈複製成 `n` 份 */
function around(c: Clay, from: Mark, n: number) {
  const to = c.mark()
  for (let i = 1; i < n; i++) c.copy(from, new Matrix4().makeRotationY((i / n) * PI * 2), to)
}

/** 鑲邊的板子：正面在 z = 0，外圈一道邊、中間往下凹 `lip` 再鋪上 `field` */
function plate(
  c: Clay,
  outline: P2[],
  o: { thick: number; trim: number; field: Fill; lip?: number; orn?: number; edge?: number; rim?: number; soft?: number; warp?: (p: Vector3) => void; at?: Matrix4 },
) {
  const { thick, trim, lip = 0.09, edge = basalt, rim = gold } = o
  const stops: Stop[] = [
    { d: thick * 0.3, z: -thick },
    { d: 0, z: -thick * 0.72, look: edge },
    { d: 0, z: 0, look: rim === gold ? gold : edge },
    { d: trim, z: 0, look: rim, orn: o.orn },
    { d: trim + lip * 0.6, z: -lip, look: rim },
  ]
  c.turn({ outline, stops: bevel(stops, o.soft ?? Math.min(0.07, trim * 0.3)), front: o.field, back: { look: edge, rings: o.field.rings }, warp: o.warp, at: o.at })
}

/** 一根切面的刃：長菱形，中間一道稜 */
function blade(c: Clay, w: number, up: number, down: number, thick: number, look: number, at: Matrix4) {
  const outline: P2[] = [[0, -down], [w / 2, 0], [0, up], [-w / 2, 0]]
  c.turn({ outline, stops: [{ d: 0, z: -0.02 }, { d: 0, z: 0.02, look }], front: { look, dome: thick / 2 }, back: { look, dome: thick / 2 }, at })
}

/** 鑲在金座上的寶石；朝 `at` 的 +z */
function jewel(c: Clay, r: number, at: Matrix4, sides = 8) {
  c.turn({ outline: circle(r * 1.42, 16), stops: bevel([{ d: 0, z: -r * 0.3 }, { d: 0, z: r * 0.2, look: gold }, { d: r * 0.34, z: r * 0.26, look: gold }, { d: r * 0.44, z: 0, look: gold }], 0.04), front: { look: basalt }, at })
  c.gem(r * 0.98, r * 0.62, r * 0.98, sides, glow, at.clone().multiply(place(0, 0, r * 0.12, PI / 2)))
}

/** 蓮瓣的外框：底邊窄、中間鼓、頂端尖；底邊中間是原點 */
function lotus(w: number, h: number, base = 0.5): P2[] {
  const n = Math.round(9 * fineness)
  const half: P2[] = []
  for (let i = 0; i <= n; i++) {
    const t = i / n
    // 寬度：從底邊鼓出去，到頂端收成一個往上翹的尖
    const swell = Math.sin(PI * Math.min(1, 0.16 + t * 0.84)) ** 0.75
    const x = (w / 2) * Math.max(base * (1 - t) ** 3, swell) * (t > 0.8 ? 1 - ((t - 0.8) / 0.2) ** 2 * 0.35 : 1)
    half.push([i === n ? 0 : x, t * h])
  }
  return mirrored([[0, 0], ...half])
}

// ───────────────────────── 底座、下襬 ─────────────────────────

function makeBase(c: Clay) {
  c.turn({
    outline: circle(8.6, 72),
    squash: 0.16,
    stops: bevel(
      [
        { d: 0.06, z: -0.3 },
        { d: 0, z: 0.36, look: basalt },
        { d: 0.3, z: 0.46, look: gold },
        { d: 0.36, z: 0.4, look: gold },
        { d: 1.22, z: 0.4, look: stone, orn: ORN.ticks },
        { d: 1.28, z: 0.46, look: gold },
        { d: 1.5, z: 0.46, look: gold },
        { d: 1.56, z: 0.98, look: basalt, orn: ORN.meander },
        { d: 1.78, z: 1.06, look: gold },
        { d: 1.84, z: 1, look: gold },
        { d: 2.9, z: 1, look: stone, orn: ORN.cloud },
        { d: 2.96, z: 1.06, look: gold },
        { d: 3.14, z: 1.06, look: gold },
        { d: 3.2, z: 1.5, look: basalt },
        { d: 3.4, z: 1.58, look: gold },
        { d: 5.4, z: 1.58, look: basalt },
        { d: 5.5, z: 1.44, look: gold },
      ],
      0.05,
    ),
    front: { look: basalt, orn: ORN.sigil, size: 5.6 },
    at: UP,
  })
  // 蓮座：三層花瓣，外層往外翻、越裡面越直
  for (const [n, r, w, h, lean, y, turn, look] of [
    [12, 5.25, 2.95, 2.5, 0.62, 1.42, 0, stone],
    [12, 4.6, 2.6, 2.75, 0.36, 1.5, 0.5, basalt],
    [12, 3.95, 2.15, 2.75, 0.16, 1.5, 0, stone],
  ] as const) {
    const petal = c.mark()
    plate(c, split(lotus(w, h), 0.5), {
      thick: 0.3,
      trim: 0.15,
      lip: 0.08,
      edge: look,
      field: { look, rings: 4, dome: 0.05, orn: ORN.cloud, size: 1.05 },
      // 左右往裡包、肚子鼓出來、尖端往外翻
      warp: (p) => {
        const t = p.y / h
        p.z += -0.17 * p.x * p.x + 0.55 * t ** 3 - 0.34 * Math.sin(Math.min(1, t * 1.15) * PI) * -0.6
      },
      at: new Matrix4().makeRotationY((turn / n) * PI * 2).multiply(place(0, y, r, lean)),
    })
    around(c, petal, n)
  }
}

/** 下襬的長板：軸在上緣，往下掛 */
function makeRobe(c: Clay) {
  const outline = split(chamfer(mirrored([[0, -5.05], [1.24, -4.05], [1.14, -3.2], [0.56, 0]]), 0.16), 0.8)
  plate(c, outline, {
    thick: 0.42,
    trim: 0.2,
    lip: 0.1,
    field: { look: stone, rings: 3, dome: 0.03, orn: ORN.glyphs, size: 0.86 },
    warp: (p) => {
      p.z += -0.13 * p.x * p.x + 0.055 * (p.y + 1.6) ** 2 * (p.y < -1.6 ? 1 : 0)
    },
  })
}

/** 短的一層：蓋在長板的縫上 */
function makeTasset(c: Clay) {
  plate(c, split(chamfer(mirrored([[0, -2.75], [0.95, -2.0], [0.56, 0]]), 0.14), 0.7), {
    thick: 0.34,
    trim: 0.17,
    lip: 0.08,
    field: { look: basalt, rings: 3, dome: 0.1, orn: ORN.cloud, size: 1.2 },
    warp: (p) => {
      p.z -= 0.2 * p.x * p.x
    },
  })
  c.turn({ outline: circle(0.34, 14), stops: bevel([{ d: 0, z: -0.05 }, { d: 0, z: 0.14, look: gold }, { d: 0.1, z: 0.2, look: gold }], 0.03), front: { look: gold, dome: 0.08 }, at: place(0, -0.42, 0.02) })
}

function makeWaist(c: Clay) {
  c.turn({
    outline: circle(2.75, 56),
    squash: 0.3,
    stops: bevel(
      [
        { d: 0.6, z: -0.75 },
        { d: 0.16, z: -0.7, look: basalt },
        { d: 0, z: -0.5, look: gold },
        { d: 0, z: -0.34, look: gold },
        { d: 0.12, z: -0.28, look: gold },
        { d: 0.12, z: 0.3, look: basalt, orn: ORN.meander },
        { d: 0, z: 0.36, look: gold },
        { d: 0, z: 0.54, look: gold },
        { d: 0.3, z: 0.74, look: gold },
        { d: 0.62, z: 0.74, look: basalt },
      ],
      0.05,
    ),
    front: { look: basalt },
    back: { look: basalt },
    at: UP,
  })
  // 前後左右四面獸首
  const buckle = c.mark()
  c.turn({
    outline: circle(0.98, 28),
    stops: bevel([{ d: 0.05, z: -0.3 }, { d: 0, z: 0.1, look: gold }, { d: 0.16, z: 0.2, look: gold }, { d: 0.22, z: 0.12, look: gold }], 0.04),
    front: { look: gold, orn: ORN.beast, dome: 0.16, rings: 3 },
    at: place(0, 0, 2.86),
  })
  around(c, buckle, 4)
}

// ───────────────────────── 身體 ─────────────────────────

/** 身體的骨架：立著的子午圈、花苞上面的護頸 */
function makeFrame(c: Clay) {
  c.turn({
    outline: circle(5.0, 96),
    loop: true,
    squash: 0.2,
    stops: bevel(
      [
        { d: 0, z: -0.3, look: gold },
        { d: 0, z: 0.3, look: basalt },
        { d: 0.1, z: 0.36, look: gold },
        { d: 0.14, z: 0.3, look: gold },
        { d: 0.62, z: 0.3, look: stone, orn: ORN.ticks },
        { d: 0.66, z: 0.36, look: gold },
        { d: 0.76, z: 0.3, look: gold },
        { d: 0.76, z: -0.3, look: basalt },
        { d: 0.66, z: -0.36, look: gold },
        { d: 0.62, z: -0.3, look: gold },
        { d: 0.14, z: -0.3, look: stone, orn: ORN.ticks },
        { d: 0.1, z: -0.36, look: gold },
      ],
      0.03,
      true,
    ),
  })
  for (const a of [0.42, PI - 0.42, -0.42, PI + 0.42]) {
    for (const back of [0, PI]) jewel(c, 0.36, new Matrix4().makeRotationY(back).multiply(place(Math.cos(a) * 4.62, Math.sin(a) * 4.62, 0.34)))
  }
  // 護頸：往外翻的兩層
  c.turn({
    outline: circle(3.15, 56),
    squash: 0.3,
    stops: bevel(
      [
        { d: 0.7, z: 3.0 },
        { d: 0.05, z: 3.05, look: basalt },
        { d: 0, z: 3.28, look: gold },
        { d: 0.12, z: 3.42, look: gold },
        { d: 1.02, z: 3.95, look: stone, orn: ORN.cloud },
        { d: 1.02, z: 4.12, look: gold },
        { d: 1.14, z: 4.24, look: gold },
        { d: 1.26, z: 4.16, look: basalt },
        { d: 1.3, z: 4.75, look: basalt, orn: ORN.meander },
        { d: 1.16, z: 4.92, look: gold },
        { d: 1.28, z: 5.04, look: gold },
        { d: 1.5, z: 4.94, look: gold },
        { d: 1.6, z: 4.1, look: basalt },
      ],
      0.05,
    ),
    front: { look: basalt },
    back: { look: basalt },
    // 前面壓低、後面立起來（y 朝後），脖子才露得出來
    warp: (p) => {
      p.z += clamp((p.z - 3.4) / 1.5, 0, 1) * (p.y * 0.36 - 0.18) + 0.1 * p.y
    },
    at: UP,
  })
}

/** 花苞不是正圓的：胸口寬、往腰收進去 */
function chest(p: Vector3): Vector3 {
  const k = 0.84 + 0.2 * smoothstep(p.y, -BUD * 0.95, BUD * 0.5)
  p.x *= k * 1.04
  p.z *= k * 0.96
  return p
}

/** 花苞的一片：從極點沿著球面往上包；`lower` 是下面那一層 */
function makePetal(c: Clay, lower: boolean) {
  const R = lower ? BUD : BUD + 0.28
  const from = 0.42
  const to = lower ? 2.12 : 1.78
  const half: P2[] = []
  const n = Math.round(12 * fineness)
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const w = 0.505 * Math.min(1, 0.72 + t * 1.6) * (t < 0.5 ? 1 : Math.cos(((t - 0.5) / 0.5) ** 1.5 * PI * 0.5) ** 0.72)
    half.push([i === n ? 0 : w * R, (from + (to - from) * t) * R])
  }
  const outline = split(mirrored([[0, from * R], ...half]), 0.75)
  const dir = lower ? -1 : 1
  const hinge = petalHinge(lower)
  plate(c, outline, {
    thick: 0.3,
    trim: 0.2,
    lip: 0.09,
    orn: ORN.none,
    field: lower ? { look: stone, rings: 5, orn: ORN.beast, size: 3.3 } : { look: basalt, rings: 5, orn: ORN.stars, size: 4.4 },
    warp: (p) => {
      // 上面那一層是倒過來的：左右也要反過來，正面才會朝外
      const phi = (lower ? p.x : -p.x) / R
      const theta = p.y / R
      const t = (theta - from) / (to - from)
      // 尖端往外翹一點，中間一道稜
      const r = R + p.z + 0.5 * Math.max(0, t - 0.72) ** 1.5 + 0.1 * Math.max(0, 1 - Math.abs(phi) / 0.12) * Math.min(1, t * 4)
      p.set(Math.sin(theta) * Math.sin(phi) * r, dir * Math.cos(theta) * r, Math.sin(theta) * Math.cos(phi) * r)
      chest(p)
      p.sub(hinge)
    },
  })
}

/** 花瓣的軸在哪裡（身體的座標，正面那一片） */
export function petalHinge(lower: boolean): Vector3 {
  const R = lower ? BUD : BUD + 0.28
  return chest(v3(0, (lower ? -1 : 1) * Math.cos(0.42) * R, Math.sin(0.42) * R))
}

/** 渾天儀的環：寬扁的帶子，外面刻著刻度、嵌著星 */
function makeRing(c: Clay, i: number) {
  c.bake = false
  const r = RINGS[i]
  const wide = [0.27, 0.24, 0.3, 0.3][i]
  const thick = 0.2
  c.turn({
    outline: circle(r + thick / 2, 104),
    loop: true,
    stops: bevel(
      [
        { d: 0.05, z: -wide + 0.08, look: gold },
        { d: 0.05, z: wide - 0.08, look: i % 2 ? stone : basalt, orn: ORN.ticks },
        { d: 0, z: wide - 0.06, look: gold },
        { d: 0, z: wide, look: gold },
        { d: thick, z: wide, look: gold },
        { d: thick, z: -wide, look: i % 2 ? basalt : gold, orn: ORN.meander },
        { d: 0, z: -wide, look: gold },
        { d: 0, z: -wide + 0.06, look: gold },
      ],
      0.02,
      true,
    ),
    at: UP,
  })
  const n = 3 + i
  const node = c.mark()
  jewel(c, i === 3 ? 0.46 : 0.3, place(0, 0, r + 0.14))
  // 珠子兩旁一對小翅膀
  for (const side of [1, -1]) blade(c, 0.3, 1.05, 0.3, 0.14, gold, place(side * 0.5, 0, r + 0.02, 0, side * 0.1, (-side * PI) / 2))
  around(c, node, n)
}

// ───────────────────────── 肩、手臂 ─────────────────────────

/** 肩甲：獸首的大護肩、往上揚的三片羽、底下疊著的兩層甲片（左肩，x 是往外） */
function makeShoulder(c: Clay) {
  const bend = (p: Vector3) => {
    const R = 3.5
    const d = Math.hypot(p.x, p.y)
    const a = d / R
    const r = R + p.z
    const k = d > 1e-6 ? (Math.sin(a) * r) / d : 0
    p.set(p.x * k, p.y * k, Math.cos(a) * r - R)
  }
  const cap = place(0.35, 0.35, 0.15, -0.86, 0.9, 0)
  plate(c, split(chamfer(mirrored([[0, -2.75], [1.75, -2.05], [2.7, -0.2], [2.1, 1.7], [0, 2.4]]), 0.34), 0.6), {
    thick: 0.46,
    trim: 0.32,
    lip: 0.13,
    orn: ORN.meander,
    field: { look: stone, rings: 6, dome: 0.42, orn: ORN.beast, size: 4.3 },
    warp: bend,
    at: cap,
  })
  jewel(c, 0.5, cap.clone().multiply(place(0, 1.25, 0.12, -0.36)))
  // 底下兩層
  for (const [k, w] of [[1, 1], [2, 0.84]] as const) {
    plate(c, split(chamfer(mirrored([[0, -1.05], [2.1 * w, -0.5], [2.3 * w, 0.5], [0, 0.85]]), 0.2), 0.6), {
      thick: 0.32,
      trim: 0.19,
      field: { look: basalt, rings: 3, orn: ORN.cloud, size: 1 },
      warp: bend,
      at: place(1.0 + k * 0.22, -0.55 - k * 1.08, 0.15, -0.16 + 0.1 * k, 1.26, 0),
    })
  }
  // 羽：三片鑲金邊的刃，一片比一片短，往外散開
  for (const [k, h] of [[0, 4.7], [1, 3.7], [2, 2.7]] as const) {
    const w = 0.62 - k * 0.07
    plate(c, [[0, -0.7], [w, h * 0.24], [0.1, h], [-0.1, h], [-w, h * 0.24]], {
      thick: 0.24,
      trim: 0.13,
      lip: 0.05,
      field: { look: basalt, dome: 0.17 },
      at: place(-0.5 + k * 0.66, 1.2 - k * 0.42, -0.55 - k * 0.22, -0.06, 0.3 + k * 0.12, -0.1 - k * 0.42),
    })
  }
}

/** 上臂：從肩膀往下掛（軸在上端） */
function makeArm(c: Clay) {
  c.turn({
    outline: chamfer(round(1.16, 8, PI / 8), 0.14),
    stops: bevel(
      [
        { d: 0.7, z: 0.3 },
        { d: 0.42, z: 0.42, look: basalt },
        { d: 0.3, z: 0.62, look: gold },
        { d: 0.22, z: 0.7, look: gold },
        { d: 0, z: 1.3, look: stone },
        { d: 0, z: 2.5, look: stone, orn: ORN.glyphs },
        { d: 0.08, z: 2.62, look: gold },
        { d: 0.08, z: 2.86, look: gold },
        { d: 0.3, z: 3.0, look: gold },
        { d: 0.42, z: 3.5, look: basalt },
        { d: 0.75, z: 3.62, look: gold },
      ],
      0.05,
    ),
    front: { look: basalt, orn: ORN.sigil },
    back: { look: basalt, orn: ORN.sigil },
    at: place(0, 0, 0, PI / 2),
  })
}

/** 手肘：一顆兩面嵌著寶石的石鼓（軸是左右） */
function makeElbow(c: Clay) {
  c.turn({
    outline: circle(1.02, 24),
    stops: bevel(
      [
        { d: 0.5, z: -0.6 },
        { d: 0.2, z: -0.56, look: gold },
        { d: 0, z: -0.3, look: gold },
        { d: 0.08, z: -0.22, look: gold },
        { d: 0.08, z: 0.22, look: basalt, orn: ORN.meander },
        { d: 0, z: 0.3, look: gold },
        { d: 0.2, z: 0.56, look: gold },
        { d: 0.5, z: 0.6, look: basalt },
      ],
      0.05,
    ),
    front: { look: basalt },
    back: { look: basalt },
    at: place(0, 0, 0, 0, PI / 2),
  })
  for (const side of [1, -1]) jewel(c, 0.34, place(side * 0.6, 0, 0, 0, (side * PI) / 2))
}

/** 前臂：手腕是原點，往 −z 伸出去；手腕那一頭張開 */
function makeForearm(c: Clay) {
  c.turn({
    outline: chamfer(round(1.62, 8, PI / 8), 0.18),
    stops: bevel(
      [
        { d: 1.1, z: -5.0 },
        { d: 0.86, z: -4.9, look: basalt },
        { d: 0.62, z: -4.55, look: gold },
        { d: 0.62, z: -4.3, look: gold },
        { d: 0.72, z: -4.2, look: gold },
        { d: 0.42, z: -2.4, look: basalt },
        { d: 0.3, z: -2.3, look: gold },
        { d: 0.26, z: -2.02, look: gold },
        { d: 0.36, z: -1.95, look: gold },
        { d: 0.12, z: -1.15, look: basalt, orn: ORN.cloud },
        { d: 0, z: -1.05, look: gold },
        { d: -0.2, z: -0.62, look: gold },
        { d: 0.05, z: -0.5, look: gold },
        { d: 0.5, z: -0.8, look: basalt },
      ],
      0.05,
    ),
    front: { look: basalt, orn: ORN.sigil },
    back: { look: basalt },
  })
  // 臂甲：背面一大片、兩側各一片
  const outline = split(chamfer(mirrored([[0, -2.0], [0.78, -1.5], [1.02, 0.9], [0.5, 1.75], [0, 1.95]]), 0.16), 0.7)
  for (const [a, s] of [[0, 1], [1.45, 0.72], [-1.45, 0.72]] as const) {
    plate(c, outline.map(([x, y]) => [x * s, y * (s < 1 ? 0.8 : 1)] as const), {
      thick: 0.34,
      trim: 0.16,
      field: { look: stone, rings: 3, dome: 0.1, orn: s === 1 ? ORN.glyphs : ORN.none, size: 0.9 },
      warp: (p) => {
        p.z -= 0.2 * p.x * p.x
      },
      at: new Matrix4().makeRotationZ(a).multiply(place(0, 1.36, -2.75, -PI / 2 + 0.07)),
    })
  }
}

// ───────────────────────── 手 ─────────────────────────

/** 手指的根部在手掌的哪裡、往旁邊張開多少、長短 */
export const FINGERS = [
  { x: -1.42, z: 1.62, splay: -0.09, long: 0.92 },
  { x: -0.48, z: 1.76, splay: -0.03, long: 1.06 },
  { x: 0.47, z: 1.74, splay: 0.03, long: 1.02 },
  { x: 1.38, z: 1.55, splay: 0.1, long: 0.84 },
] as const
/** 三節手指、兩節拇指各多長 */
export const BONES = [1.36, 1.08, 0.98]
export const THUMB = [1.45, 1.25]

/** 手掌：手心朝下（−y）、手指往前（+z）、拇指在 −x 那一邊；背上一塊甲 */
function makePalm(c: Clay) {
  c.turn({
    outline: split(chamfer(mirrored([[0, -1.72], [1.92, -1.6], [2.0, 0.1], [1.42, 1.7], [0, 1.82]]), 0.32), 1),
    stops: bevel(
      [
        { d: 0.42, z: -0.62 },
        { d: 0.1, z: -0.5, look: stone },
        { d: 0, z: -0.16, look: basalt },
        { d: -0.05, z: -0.1, look: gold },
        { d: -0.05, z: 0.1, look: gold },
        { d: 0, z: 0.16, look: gold },
        { d: 0.14, z: 0.5, look: basalt },
        { d: 0.5, z: 0.64, look: basalt },
      ],
      0.05,
    ),
    front: { look: basalt, dome: 0.06 },
    back: { look: stone, orn: ORN.sigil, size: 2.7 },
    at: UP,
  })
  plate(c, split(chamfer(mirrored([[0, -1.72], [1.35, -1.28], [1.6, -0.1], [1.05, 1.35], [0, 1.95]]), 0.22), 0.6), {
    thick: 0.36,
    trim: 0.22,
    lip: 0.1,
    orn: ORN.meander,
    field: { look: stone, rings: 4, dome: 0.26, orn: ORN.cloud, size: 1.3 },
    warp: (p) => {
      p.z -= 0.1 * p.x * p.x
    },
    at: place(0, 0.98, 0, -PI / 2),
  })
  jewel(c, 0.5, place(0, 1.2, -0.1, -PI / 2))
  // 手腕的球
  c.gem(0.62, 0.62, 0.62, 10, glow, place(0, 0, -2.2))
}

/** 一節手指：從原點往 +z；`tip` 是最末節，尖端收起來 */
function makeBone(c: Clay, len: number, w: number, tip: boolean, guard: boolean) {
  const h = w * 0.96
  const outline = chamfer([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]], w * 0.24)
  const end = tip ? 0.2 : 0.05
  c.turn({
    outline,
    stops: bevel(
      [
        { d: 0.2, z: 0.02 },
        { d: 0.05, z: 0.12, look: basalt },
        { d: 0, z: 0.16, look: gold },
        { d: 0, z: 0.34, look: gold },
        { d: 0.05, z: 0.38, look: gold },
        { d: end, z: len - 0.2, look: basalt },
        { d: end + 0.16, z: len - 0.03, look: tip ? gold : basalt },
      ],
      0.035,
    ),
    front: { look: tip ? gold : basalt, dome: tip ? 0.1 : 0 },
    back: { look: basalt },
  })
  // 關節裡的光、背上的甲片
  c.gem(w * 0.36, w * 0.36, w * 0.36, 8, glow, place(0, 0, 0))
  const wide = guard ? 0.94 : 0.78
  plate(c, chamfer(mirrored([[0, -len + (tip ? 0 : 0.14)], [(w * wide * (tip ? 0.7 : 0.9)) / 2, -len + 0.3], [(w * wide) / 2, -0.1], [0, 0.02]]), 0.08), {
    thick: 0.2,
    trim: 0.08,
    lip: 0.05,
    soft: 0.02,
    field: { look: stone, dome: guard ? 0.12 : 0.05, rings: guard ? 2 : 1 },
    at: place(0, h / 2 + (guard ? 0.14 : 0.06), guard ? 0.02 : 0.2, -PI / 2 + (tip ? 0.1 : 0.02)),
  })
}

// ───────────────────────── 頭、日冕 ─────────────────────────

const HEAD = 1.16

function makeHead(c: Clay) {
  const S = place(0, 0, 0, 0, 0, 0, HEAD)
  const at = (m: Matrix4) => S.clone().multiply(m)
  c.sheet(Math.round(72 * fineness), Math.round(96 * fineness), facePoint, { look: stone, w: FACE_W, h: FACE_H, orn: ORN.face, at: S })
  // 臉的外框：從左邊的額角繞過下巴到右邊
  const edge: Vector3[] = []
  const p = new Vector3()
  for (let i = 0; i <= 26; i++) {
    const t = i / 13 - 1
    const side = t < 0 ? 0 : 1
    const v = Math.abs(t) ** 1.15
    facePoint(0.5 + (side - 0.5) * Math.min(1, 0.25 + Math.abs(t) * 5), v, p)
    edge.push(p.clone().add(v3(p.x * 0.05, v < 0.1 ? -0.05 : 0, 0.02)))
  }
  c.sweep(edge, chamfer([[-0.13, -0.09], [0.13, -0.09], [0.13, 0.09], [-0.13, 0.09]], 0.05), 54, () => 1, () => gold, S)
  // 頭盔：從兩頰往後包，一條一條的稜
  c.sheet(
    44,
    20,
    (u, v, out) => {
      const a = (0.21 + u * 0.58) * PI * 2
      const lat = -0.72 + v * 2.1
      const rib = 1 + 0.035 * Math.abs(Math.cos(u * PI * 11)) ** 0.5 * Math.min(1, (1 - v) * 5)
      const r = Math.cos(Math.min(lat, 1.4)) ** 0.62
      out.set(Math.sin(a) * 1.36 * r * rib, 0.28 + Math.sin(lat) * 1.95, -0.28 + Math.cos(a) * 1.42 * r * rib)
    },
    { look: basalt, w: 7, h: 4, at: S },
  )
  // 額箍
  c.turn({
    outline: circle(1.36, 44).map(([x, y]) => [x, y * 1.04] as const),
    stops: bevel(
      [
        { d: 0.3, z: -0.32 },
        { d: 0.03, z: -0.3, look: gold },
        { d: 0, z: -0.22, look: gold },
        { d: 0.06, z: -0.17, look: gold },
        { d: 0.06, z: 0.2, look: basalt, orn: ORN.meander },
        { d: 0, z: 0.26, look: gold },
        { d: 0.03, z: 0.4, look: gold },
        { d: 0.4, z: 0.44, look: gold },
      ],
      0.03,
    ),
    front: { look: basalt, dome: 0.5, rings: 4 },
    back: { look: basalt },
    at: at(place(0, 1.42, -0.2, -0.1)).multiply(UP),
  })
  // 額頭正中的星，和一排往上散開的冠
  jewel(c, 0.34, at(place(0, 1.36, 1.24, -0.12)), 8)
  for (const [k, up] of [[0, 1.75], [1, 1.25], [-1, 1.25], [2, 0.92], [-2, 0.92], [3, 0.68], [-3, 0.68]] as const) {
    const a = k * 0.36
    blade(c, 0.46, up, 0.36, 0.2, gold, at(place(Math.sin(a) * 1.34, 1.86, -0.2 + Math.cos(a) * 1.38, -0.16, a, 0)))
  }
  // 彎月角：從兩側往外、往上，尖端往裡收
  const section = round(1, 8).map(([x, y]) => [x * 0.36, y * 0.25] as const)
  for (const side of [1, -1]) {
    c.sweep(
      [v3(side * 1.12, 0.55, -0.35), v3(side * 1.95, 0.62, -0.6), v3(side * 2.75, 1.35, -0.72), v3(side * 2.95, 2.55, -0.6), v3(side * 2.45, 3.75, -0.3), v3(side * 1.75, 4.45, 0)],
      section,
      26,
      (t) => (0.72 + 0.6 * Math.sin(PI * Math.min(1, t * 1.6)) ** 0.8) * (1 - t ** 3 * 0.96),
      (t) => (t < 0.1 || (t > 0.3 && t < 0.35) || t > 0.66 ? gold : basalt),
      S,
    )
    // 耳墜
    blade(c, 0.5, 0.42, 1.35, 0.18, gold, at(place(side * 1.36, -0.42, 0.12, 0, side * 1.15, 0)))
    jewel(c, 0.2, at(place(side * 1.44, -0.05, 0.14, 0, side * 1.15, 0)), 6)
  }
  // 脖子
  c.turn({
    outline: circle(0.95, 28),
    stops: bevel([{ d: 0.3, z: -2.5 }, { d: 0.1, z: -2.45, look: gold }, { d: 0.1, z: -2.25, look: gold }, { d: 0.24, z: -2.2, look: basalt }, { d: 0.2, z: -1.2, look: basalt }], 0.04),
    front: { look: basalt },
    back: { look: basalt },
    at: at(place(0, 0, -0.35)).multiply(UP),
  })
}

/** 日冕：外圈是刻度環和一圈長短交錯的光芒 */
function makeCorona(c: Clay) {
  c.bake = false
  const R = 5.35
  c.turn({
    outline: circle(R, 104),
    loop: true,
    stops: bevel(
      [
        { d: 0, z: -0.12, look: gold },
        { d: 0, z: 0.12, look: gold },
        { d: 0.1, z: 0.16, look: gold },
        { d: 0.14, z: 0.1, look: gold },
        { d: 0.72, z: 0.1, look: basalt, orn: ORN.ticks },
        { d: 0.76, z: 0.16, look: gold },
        { d: 0.88, z: 0.1, look: gold },
        { d: 0.88, z: -0.1, look: gold },
        { d: 0.14, z: -0.1, look: basalt, orn: ORN.meander },
      ],
      0.025,
      true,
    ),
  })
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * PI * 2
    const long = i % 4 === 0 ? 2.5 : i % 2 === 0 ? 1.75 : 1.05
    const put = new Matrix4().makeRotationZ(-a).multiply(place(0, R + 0.1, 0))
    blade(c, i % 4 === 0 ? 0.72 : 0.5, long, 0.3, 0.26, gold, put)
    if (i % 4 === 0) for (const back of [0, PI]) jewel(c, 0.34, new Matrix4().makeRotationZ(-a).multiply(place(0, R - 0.43, 0, 0, back, 0)).multiply(place(0, 0, 0.18)))
  }
}

/** 日冕的內圈：反著轉的星盤 */
function makeAstrolabe(c: Clay) {
  c.bake = false
  const ring = (R: number, w: number, look: number, orn: number) =>
    c.turn({
      outline: circle(R, 80),
      loop: true,
      stops: bevel([{ d: 0, z: -0.08, look: gold }, { d: 0, z: 0.08, look: gold }, { d: w, z: 0.08, look, orn }, { d: w, z: -0.08, look: gold }], 0.025, true),
    })
  ring(3.95, 0.34, basalt, ORN.glyphs)
  ring(2.75, 0.18, gold, ORN.none)
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * PI * 2
    blade(c, i % 3 ? 0.16 : 0.34, 0.56, 0.62, 0.12, gold, new Matrix4().makeRotationZ(-a).multiply(place(0, 3.2, 0)))
  }
}

// ───────────────────────── 組起來 ─────────────────────────

/** 右邊的關節是左邊的鏡射（一樣的格子、一樣的遮蔽） */
function skeleton(charts: Chart[], detail: number): Joint[] {
  fineness = detail
  const make = (build: (c: Clay) => void) => {
    const c = new Clay(charts)
    build(c)
    return c
  }
  const joints: Joint[] = []
  const add = (id: string, parent: string | null, at: Matrix4, clay: Clay | null = null, set?: string) => joints.push({ id, parent, at, clay, set })

  add('base', null, new Matrix4(), make(makeBase), 'base')
  add('hips', null, place(0, 7.45, 0))
  add('waist', 'hips', new Matrix4(), make(makeWaist), 'robe')
  const robe = make(makeRobe)
  const tasset = make(makeTasset)
  for (let i = 0; i < ROBES; i++) {
    const a = (i / ROBES) * PI * 2
    add(`robe${i}`, 'hips', new Matrix4().makeRotationY(a).multiply(place(0, -0.35, 1.95, -0.38)), robe, 'robe')
    add(`tasset${i}`, 'hips', new Matrix4().makeRotationY(a + PI / ROBES).multiply(place(0, -0.2, 2.5, -0.46)), tasset, 'robe')
  }

  add('torso', null, place(0, 11.4, 0))
  add('frame', 'torso', new Matrix4(), make(makeFrame), 'frame')
  for (const lower of [true, false]) {
    const petal = make((c) => makePetal(c, lower))
    const hinge = petalHinge(lower)
    for (let i = 0; i < PETALS; i++) {
      const a = ((i + (lower ? 0.5 : 0)) / PETALS) * PI * 2
      add(`${lower ? 'lower' : 'upper'}${i}`, 'torso', new Matrix4().makeRotationY(a).multiply(place(hinge.x, hinge.y, hinge.z)), petal, i ? undefined : `petal${lower}`)
    }
  }
  RINGS.forEach((_, i) => add(`ring${i}`, 'torso', place(0, 0, 0, 0.2 * i - 0.3), make((c) => makeRing(c, i))))
  add('corona', 'torso', place(0, 6.6, -2.7), make(makeCorona))
  add('astrolabe', 'torso', place(0, 6.6, -2.45), make(makeAstrolabe))
  add('head', 'torso', place(0, 6.95, 0.35), make(makeHead), 'head')

  const pair = (build: (c: Clay) => void) => {
    const left = make(build)
    return [left, left.reflect()] as const
  }
  const shoulder = pair(makeShoulder)
  const arm = pair(makeArm)
  const elbow = pair(makeElbow)
  const forearm = pair(makeForearm)
  const palm = pair(makePalm)
  const fingers = BONES.map((len, k) => pair((c) => makeBone(c, len, [0.88, 0.8, 0.72][k], k === 2, k === 0)))
  const thumb = THUMB.map((len, k) => pair((c) => makeBone(c, len, [1, 0.88][k], k === 1, k === 0)))
  for (let i = 0; i < 2; i++) {
    const s = i ? -1 : 1
    const set = (name: string) => (i ? undefined : name)
    add(`shoulder${i}`, 'torso', place(s * 6.0, 3.5, -0.2), shoulder[i], set('shoulder'))
    add(`arm${i}`, null, place(s * 7.9, 13.6, 0), arm[i], set('arm'))
    add(`elbow${i}`, null, place(s * 8.6, 9.4, 0), elbow[i], set('elbow'))
    add(`forearm${i}`, null, place(s * 8, 7.6, 3), forearm[i], set('hand'))
    add(`palm${i}`, null, place(s * 8, 7.6, 5.4), palm[i], set('hand'))
    FINGERS.forEach((f, k) => {
      let parent = `palm${i}`
      BONES.forEach((_, n) => {
        const id = `finger${i}${k}${n}`
        add(id, parent, n ? place(0, 0, BONES[n - 1] * f.long + 0.05, 0.22, 0, 0) : place(s * f.x, 0.05, f.z, 0.16, s * f.splay, 0), fingers[n][i], set('hand'))
        parent = id
      })
    })
    add(`thumb${i}0`, `palm${i}`, place(-s * 1.62, -0.12, -0.35, 0.25, -s * 0.78, 0), thumb[0][i], set('hand'))
    add(`thumb${i}1`, `thumb${i}0`, place(0, 0, THUMB[0] + 0.05, 0.2, s * 0.3, 0), thumb[1][i], set('hand'))
  }
  return joints
}

/** 遮蔽貼圖多大、從幾個方向打光、每個方向的深度圖多大；`fine` 是石頭上多一層細節和裂縫、`mesh` 是切多細 */
export type Detail = { size: number; directions: number; depth: number; fine: boolean; mesh: number }

/** 模型、材質、烘好的貼圖：開場做一次，之後每一場共用 */
export class Colossus {
  readonly joints: Joint[]
  readonly geometry: BufferGeometry
  readonly skin: BossSkin
  /** 有東西的關節（網格的骨頭照這個順序） */
  readonly bones: string[]
  private readonly ornament: WebGLRenderTarget
  private readonly occlusion: WebGLRenderTarget | null

  constructor(renderer: WebGLRenderer, maps: StoneMaps, d: Detail) {
    const charts: Chart[] = []
    this.joints = skeleton(charts, d.mesh)
    const density = packCharts(charts, d.size)
    const solid = this.joints.filter((j) => j.clay)
    this.bones = solid.map((j) => j.id)
    this.geometry = assemble(
      solid.map((j) => j.clay!),
      d.size,
      density,
    )
    this.ornament = createOrnament(renderer)
    this.occlusion = canBake(renderer) ? this.bake(renderer, d, density) : null
    this.skin = new BossSkin(maps, this.ornament.texture, this.occlusion?.texture ?? null, d.fine)
  }

  private bake(renderer: WebGLRenderer, d: Detail, density: number): WebGLRenderTarget {
    // 站好時每個關節在哪裡
    const world = new Map<string, Matrix4>()
    for (const j of this.joints) world.set(j.id, j.parent ? new Matrix4().multiplyMatrices(world.get(j.parent)!, j.at) : j.at)
    const sets = new Map<string, BakePiece[]>()
    const shapes = new Map<Clay, ReturnType<Clay['bakeGeometry']>>()
    for (const j of this.joints) {
      if (!j.clay || !j.set) continue
      const pieces = sets.get(j.set) ?? []
      sets.set(j.set, pieces)
      const again = shapes.has(j.clay)
      const shape = shapes.get(j.clay) ?? j.clay.bakeGeometry(j.clay.uv1(d.size, density))
      shapes.set(j.clay, shape)
      const at = world.get(j.id)!
      // 同一塊料擺好幾份的話只烘第一份，其他的拿來擋光
      if (shape.own) pieces.push({ geo: shape.own, world: at, blocker: again })
      if (shape.shared) pieces.push({ geo: shape.shared, world: at, blocker: true })
    }
    const out = bakeOcclusion(renderer, [...sets.values()], d.size, d.directions, d.depth)
    for (const s of shapes.values()) {
      s.own?.dispose()
      s.shared?.dispose()
    }
    return out
  }

  dispose() {
    this.geometry.dispose()
    this.skin.dispose()
    this.ornament.dispose()
    this.occlusion?.dispose()
  }
}

/** 拆開一個矩陣（關節站好時的位置和方向） */
export function unpack(m: Matrix4): { pos: Vector3; quat: Quaternion } {
  const pos = new Vector3()
  const quat = new Quaternion()
  m.decompose(pos, quat, new Vector3())
  return { pos, quat }
}
