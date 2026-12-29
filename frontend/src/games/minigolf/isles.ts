// 跳島的海：會分開的海（第 10 洞）、看得到底的潟湖（第 11 洞）、碰到會亮的藍眼淚（第 13 洞）、燒著的引線（第 14 洞）。
// 怎麼畫在 `look.ts` 的 ISLES，這裡每一格把時間和位置交給它。
import { BufferAttribute, BufferGeometry, DoubleSide, GLSL3, Mesh, ShaderMaterial, Vector3, type IUniform } from 'three'
import type { Mark, WorldHead } from './assets'
import { COMMON, RINGS, SPARKS, type Shared } from './look'
import { HZ, type Lit } from './physics'

/** 這張地圖有沒有跳島的海 */
export const hasIsles = (marks: Mark[]): boolean => marks.some((m) => m.kind === 'sea' || m.kind === 'lagoon' || m.kind === 'tears')

/** 問物理：第幾洞的開關現在怎樣 */
export type Ask = (hole: number) => Lit[]

/** 這一洞第 `n` 個 `fx` 是第幾個開關 */
export const cueOf = (head: WorldHead, hole: number, fx: string, n = 0): number => {
  const cues = head.holes[hole]?.cues ?? []
  const all = cues.flatMap((c, i) => (c.fx === fx ? [i] : []))
  return all[n] ?? -1
}

/** 會分開的海：一段一段的，照開關的時間往兩邊推高、再合起來 */
export class Tides {
  private readonly u: Shared
  readonly parts: { hole: number; cue: number; at: Vector3; way: Vector3; size: number; rise: number; stay: number; back: number; on: number; off: number }[]

  constructor(u: Shared, head: WorldHead) {
    this.u = u
    const seen = new Map<number, number>()
    this.parts = head.marks
      .filter((m) => m.kind === 'sea')
      .slice(0, 2)
      .map((m, i) => {
        const hole = m.hole ?? 0
        const n = seen.get(hole) ?? 0
        seen.set(hole, n + 1)
        const [rise, stay, back] = m.clock ?? [0.75, 6, 1.1]
        const way = new Vector3(...(m.face ?? [0, 0, -1])).setY(0).normalize()
        u.tideAt.value[i].set(...m.at, m.size ?? 10)
        u.tideWay.value[i].set(way.x, way.z, -1, -1)
        return { hole, cue: cueOf(head, hole, 'sea', n), at: new Vector3(...m.at), way, size: m.size ?? 10, rise, stay, back, on: -1, off: -1 }
      })
  }

  update(ask: Ask, tick: number) {
    this.parts.forEach((p, i) => {
      const lit = ask(p.hole)[p.cue]
      const t = tick / HZ
      p.on = lit && lit.count > 0 ? t - lit.from / HZ : -1
      p.off = p.on < 0 ? -1 : t - lit.last / HZ - p.rise - p.stay
      const way = this.u.tideWay.value[i]
      way.z = p.on
      way.w = p.off
    })
  }
}

const SURFACE = /* glsl */ `
precision highp float;
precision highp sampler2DArray;
in vec3 vPos;
in float vEdge;
uniform sampler2DArray bump;
uniform int slot[21];
uniform float time;
out vec4 outColor;
${COMMON}
vec4 relief(vec2 uv) { return texture(bump, vec3(uv, float(slot[1]))); }
void main() {
  vec3 eye = normalize(cameraPosition - vPos);
  vec2 q = vPos.xz;
  vec2 a = relief(q * 0.23 + time * vec2(0.031, 0.019)).xy * 2.0 - 1.0;
  vec2 b = relief(q.yx * 0.51 + time * vec2(-0.027, 0.036)).xy * 2.0 - 1.0;
  float far = length(cameraPosition - vPos);
  if (cameraPosition.y >= lagoon.y) {
    vec3 n = normalize(vec3(a.x + b.x, 3.2 + far * 0.10, a.y + b.y));
    float f = 0.03 + 0.97 * edge5(max(dot(n, eye), 0.0));
    vec3 c = mirror(vPos, reflect(-eye, n), 0.05);
    vec3 h = normalize(eye + sunWay);
    float glint = min(ggx(max(dot(n, h), 0.0), 0.05), 30.0) * 0.05;
    float foam = smoothstep(0.60, 0.80, smoothstep(0.80, 1.0, vEdge) * 0.62 + (relief(q * 0.62 + a * 0.05).y - 0.5) * 0.9 + 0.05 * sin(time * 0.9 + q.x * 0.8));
    c = c + sunColor * glint / max(f, 0.05) * 0.4;
    float cover = clamp(f + 0.045, 0.0, 1.0);
    outColor = vec4(haze(mix(c, vec3(0.62, 0.74, 0.82), foam), vPos), mix(cover, 0.75, foam));
    return;
  }
  // 從水底往上看：頭頂一圈看得到天光，旁邊像鏡子一樣映著海底的藍綠色，亮亮的波紋一直在動
  vec3 n = normalize(vec3(a.x + b.x, 2.4, a.y + b.y));
  float up = clamp(-dot(eye, n), 0.0, 1.0);
  float window = smoothstep(0.62, 0.80, up);
  float web = pow(clamp(1.0 - abs(a.x + b.y) * 1.5, 0.0, 1.0), 5.0) + 0.6 * pow(clamp(1.0 - abs(a.y - b.x) * 1.6, 0.0, 1.0), 6.0);
  vec3 sky = mix(fogNear, vec3(0.55, 0.62, 0.86), 0.45);
  vec3 c = mix(vec3(0.014, 0.150, 0.190), sky * vec3(0.55, 0.95, 1.0), window * 0.85) + vec3(0.18, 0.55, 0.60) * web * (0.25 + 0.75 * up);
  outColor = vec4(mix(vec3(0.010, 0.115, 0.150), c, exp(-far * 0.075)), 1.0);
}`

/** 潟湖的水面：從上面看得到海底，從水裡看上去是一片晃動的光 */
export class Lagoon {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>
  readonly hole: number
  readonly level: number
  private readonly u: Shared
  private readonly at: Vector3
  private readonly way: Vector3
  private readonly size: [number, number]

  constructor(u: Shared, mark: Mark) {
    this.u = u
    this.hole = mark.hole ?? 0
    this.at = new Vector3(...mark.at)
    this.way = new Vector3(...(mark.face ?? [0, 0, -1])).setY(0).normalize()
    this.size = [mark.size ?? 10, mark.reach ?? 10]
    this.level = mark.at[1]
    u.lagoon.value.set(...mark.at, 1)
    u.lagoonWay.value.set(this.way.x, this.way.z, ...this.size)
    const rings = 14
    const sides = 72
    const p: number[] = []
    const edge: number[] = []
    const index: number[] = []
    for (let r = 0; r <= rings; r++) {
      for (let s = 0; s < sides; s++) {
        const k = r / rings
        const q = (s / sides) * Math.PI * 2
        const [v, w] = [Math.cos(q) * k * this.size[0], Math.sin(q) * k * this.size[1]]
        p.push(this.at.x + this.way.x * v - this.way.z * w, this.at.y, this.at.z + this.way.z * v + this.way.x * w)
        edge.push(k)
        if (r === rings) continue
        const [i, j] = [r * sides + s, r * sides + ((s + 1) % sides)]
        index.push(i, j, i + sides, j, j + sides, i + sides)
      }
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3))
    g.setAttribute('edge', new BufferAttribute(new Float32Array(edge), 1))
    g.setIndex(index)
    this.mesh = new Mesh(
      g,
      new ShaderMaterial({
        glslVersion: GLSL3,
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        uniforms: u as Record<string, IUniform>,
        vertexShader: `in float edge; uniform float time; out vec3 vPos; out float vEdge;
void main() {
  vec3 p = position;
  p.y += (sin(p.x * 0.9 + time * 1.1) + sin(p.z * 1.1 - time * 0.9)) * 0.022 * (1.0 - edge);
  vPos = p; vEdge = edge;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`,
        fragmentShader: SURFACE,
      }),
    )
    this.mesh.renderOrder = 8
  }

  /** 這一點在潟湖的水裡（`rise`：水面往上多算一點） */
  holds(p: Vector3, rise = 0): boolean {
    if (p.y > this.level + rise) return false
    const [x, z] = [p.x - this.at.x, p.z - this.at.z]
    const v = (x * this.way.x + z * this.way.z) / this.size[0]
    const w = (-x * this.way.z + z * this.way.x) / this.size[1]
    return v * v + w * w < 1
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
    this.u.lagoon.value.w = 0
  }
}

/** 藍眼淚的光多久暗下來、光圈一秒擴多快、多久看不見、沒有人碰的時候洞口自己幾秒亮一圈 */
const FADE = 1.7
const SPREAD = 6.5
const RING = 2.6
const IDLE = 7

/** 地圖上會照亮別人的小東西。藍眼淚：球滾過的地方慢慢暗下來，撞到東西就亮一大圈 */
export class Tears {
  readonly hole: number
  readonly at: Vector3
  private readonly u: Shared
  private readonly way: Vector3
  private readonly size: [number, number]
  private readonly cup: Vector3 | null
  private trail: { at: Vector3; born: number; power: number }[] = []
  private waves: { at: Vector3; born: number; power: number }[] = []
  private idle = 0
  private readonly last = new Vector3(1e9, 0, 0)

  constructor(u: Shared, mark: Mark, cup: Mark | undefined) {
    this.u = u
    this.hole = mark.hole ?? 0
    this.at = new Vector3(...mark.at)
    this.way = new Vector3(...(mark.face ?? [0, 0, -1])).setY(0).normalize()
    this.size = [mark.size ?? 10, mark.reach ?? 5]
    this.cup = cup ? new Vector3(...cup.at) : null
  }

  /** 在坑道裡，而且貼著地 */
  holds(p: Vector3): boolean {
    const [x, z] = [p.x - this.at.x, p.z - this.at.z]
    return Math.abs(x * this.way.x + z * this.way.z) < this.size[0] && Math.abs(-x * this.way.z + z * this.way.x) < this.size[1] && Math.abs(p.y - this.at.y) < 0.5
  }

  /** 打出去、撞到東西：從這裡亮一圈出去 */
  wave(at: Vector3, power: number, now: number) {
    if (this.waves.length >= RINGS) this.waves.shift()
    this.waves.push({ at: at.clone(), born: now, power: Math.min(1.5, power) })
  }

  /** `speeds`：每一顆多快，看不到的是負的；`first` 是鏡頭跟著的那一顆，只有它留下一路的光 */
  update(balls: readonly { at: Vector3 }[], speeds: readonly number[], first: number, now: number) {
    const u = this.u
    this.trail = this.trail.filter((t) => now - t.born < FADE * 3)
    this.waves = this.waves.filter((w) => now - w.born < RING)
    if (this.cup && now - this.idle > IDLE) {
      this.idle = now
      this.wave(this.cup, 0.55, now)
    }
    const all: [Vector3, number][] = this.cup ? [[this.cup, 0.42 + 0.10 * Math.sin(now * 1.7)]] : []
    // 鏡頭跟著的那一顆排在最後，接在它自己一路的光後面（著色器把前後兩點連成一段）
    const head: [Vector3, number][] = []
    balls.forEach((b, i) => {
      const speed = speeds[i] ?? -1
      if (speed < 0 || !this.holds(b.at)) return
      const list = i === first ? head : all
      list.push([b.at, 0.35 + 0.65 * Math.min(1, speed / 3)])
      if (i !== first || speed < 0.25 || this.last.distanceTo(b.at) < 0.55) return
      this.last.copy(b.at)
      this.trail.push({ at: b.at.clone(), born: now, power: 0.45 + 0.55 * Math.min(1, speed / 4) })
    })
    const room = SPARKS - all.length - head.length
    if (room > 0) for (const t of this.trail.slice(-room)) all.push([t.at, t.power * Math.exp(-(now - t.born) / FADE)])
    all.push(...head)
    u.sparks.value.forEach((s, i) => {
      const it = all[i]
      if (it) s.set(it[0].x, this.at.y + 0.12, it[0].z, it[1])
      else s.w = 0
    })
    u.rings.value.forEach((r, i) => {
      const w = this.waves[i]
      const age = w ? now - w.born : RING
      r.set(w?.at.x ?? 0, w?.at.z ?? 0, SPREAD * age, w ? w.power * (1 - age / RING) ** 1.5 : 0)
    })
    u.sparkColor.value.set(0.05, 0.42, 1.0)
    u.sparkArea.value.set(this.at.x, this.at.y, this.at.z, Math.hypot(...this.size) + 1.5)
  }
}

/** 引線：從火柴燒到煙火筒。`burn` 是燒完要幾秒 */
export class Fuse {
  readonly hole: number
  readonly burn: number
  /** 煙火筒的中心、多大 */
  readonly drum: Vector3
  readonly reach: number
  readonly way: Vector3
  private readonly path: Vector3[]
  private readonly long: number[] = [0]
  readonly cue: number
  readonly tip = new Vector3()

  constructor(head: WorldHead, mark: Mark) {
    this.hole = mark.hole ?? 0
    this.burn = mark.size ?? 10
    this.drum = new Vector3(...mark.at)
    this.reach = mark.reach ?? 2.5
    this.way = new Vector3(...(mark.face ?? [0, 0, -1])).setY(0).normalize()
    this.path = (mark.path ?? [mark.at]).map((p) => new Vector3(...p))
    this.path.slice(1).forEach((p, i) => this.long.push(this.long[i] + p.distanceTo(this.path[i])))
    this.cue = cueOf(head, this.hole, 'fuse')
  }

  /** 燒了 `t` 秒：火花在哪裡；沒有在燒是 null */
  spark(t: number): Vector3 | null {
    if (t < 0 || t >= this.burn) return null
    const s = (t / this.burn) * this.long[this.long.length - 1]
    let i = 1
    while (i < this.long.length - 1 && this.long[i] < s) i++
    const k = (s - this.long[i - 1]) / Math.max(1e-6, this.long[i] - this.long[i - 1])
    return this.tip.lerpVectors(this.path[i - 1], this.path[Math.min(i, this.path.length - 1)], Math.min(1, k))
  }

  /** 火花照亮旁邊 */
  light(u: Shared, power: number) {
    u.sparks.value.forEach((s, i) => (i === 0 ? s.set(this.tip.x, this.tip.y + 0.12, this.tip.z, power) : (s.w = 0)))
    for (const r of u.rings.value) r.w = 0
    u.sparkColor.value.set(1.0, 0.48, 0.12)
    u.sparkArea.value.set(this.tip.x, this.tip.y, this.tip.z, 6)
  }
}
