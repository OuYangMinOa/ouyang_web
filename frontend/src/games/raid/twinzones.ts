// 參商的招式畫在場上的樣子（巨像的在 `zones.ts`）：
//   - 預告和打下去的特效：照伺服器給的預告區（`sync`、`update`）
//   - 每一招自己的節奏：起手聚光、撲下去的拖尾、此起彼落、最後的相見（`stage`）
//   - 伺服器說的事：破掌、打到彼此、星碎了、燈擋住了沒、同輝落下（`parry`、`clash`…）
// 商的招式是火、參的是冰。紅圈一律是「會痛」，金環縮到圈上是「就是現在」，琥珀色的是燈下。
import { Color, DynamicDrawUsage, Group, InstancedMesh, LatheGeometry, Matrix4, Mesh, OctahedronGeometry, Quaternion, Vector2, Vector3, type BufferGeometry, type Scene } from 'three'
import type { RaidAudio } from './audio'
import type { Body, BossInput } from './body'
import { ISLAND } from './floor'
import { Beam, Fx, rand, type Trail } from './fx'
import { theMagic } from './magic'
import { clamp, type BossAttack, type Zone } from './online'
import type { Post } from './post'
import { iceMaterial } from './props'
import { ARENA, LYING, PART } from './spec'
import { KIND } from './twinmat'
import { TWINS_FADE, type Twins } from './twins'
import { DUST, FIRE, FROST, ICE, LIGHT, LOOK, ROCK, STEAM, type Look, type Palette, type Vfx } from './vfx'
import { join, SIZE, type Part } from './well'
import { drop, Kit, nearness, setAlpha, type AttackInfo, type Perils, type Shape, type Tele } from './zones'

type Of<K extends Zone['k']> = Extract<Zone, { k: K }>

const DANGER = new Color(0xff3a1c)
const COLD = new Color(0x4aa4ff)
const GOLD = new Color(0xffc04a)
const AMBER = 0xffa63c
/** 破掌的金環：最後幾毫秒開始縮、縮到圈上的時候離打下來還有幾毫秒（衝刺算數的那一段的正中間） */
const RING_FROM = 1000
const RING_AT = 90
/** 往中心吸的光、往上飄的光：不往下掉 */
const DRAWN: Look = { ...LOOK.streak, gravity: 0, drag: 0, stretch: 0.055 }
const MOTE: Look = { ...LOOK.ember, gravity: -1.2, drag: 0.5 }

const A = new Vector3()
const B = new Vector3()
const C = new Vector3()
const D = new Vector3()
const UP = new Vector3(0, 1, 0)

type Vis = {
  zone: Zone
  atk: AttackInfo | null
  shapes: Shape[]
  beams: Beam[]
  meshes: Mesh[]
  faller: Group | null
  ribbon: Trail | null
  fired: boolean
  heard: boolean
  /** 粒子還欠幾秒、上一次留下痕跡是多久以前 */
  trail: number
  tick: number
  /** 震波、劍掃過自己腳下了沒 */
  felt: boolean
  /** 追著人跑的光：畫在這裡（伺服器一秒說 20 次，中間順過去） */
  at: Vector3
}

// ───────────────────────── 水晶牆 ─────────────────────────

/** 一根水晶：離起點多遠、偏多少、多高多粗、朝哪裡、多亮 */
type Bit = { far: number; off: number; len: number; wid: number; quat: Quaternion; tint: number }
type Wall = { zone: Of<'strip'>; t2: number; bits: Bit[]; broken: boolean }
const BITS = 640

/** 星脈長出來的水晶：一道一道的牆，擋得住人、也擋得住曳光一下子 */
class Walls {
  readonly mesh: InstancedMesh
  private readonly material = iceMaterial({ near: [3.2, 8.5], frost: 0.5, bright: 0.95 })
  private readonly list = new Map<number, Wall>()
  private readonly vfx: Vfx
  private readonly audio: RaidAudio
  private readonly m = new Matrix4()
  private readonly tint = new Color()

  constructor(vfx: Vfx, audio: RaidAudio) {
    this.vfx = vfx
    this.audio = audio
    this.mesh = new InstancedMesh(theMagic().props.shard, this.material, BITS)
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage)
    this.mesh.setColorAt(0, this.tint.setRGB(1, 1, 1))
    this.mesh.count = 0
    this.mesh.frustumCulled = false
  }

  put(zone: Of<'strip'>) {
    const old = this.list.get(zone.id)
    if (old) {
      old.zone = zone
      return
    }
    const bits: Bit[] = []
    const cos = Math.cos(zone.yaw)
    const sin = Math.sin(zone.yaw)
    const add = (far: number, off: number, len: number, wid: number, lean: number, out: number) => {
      // 往兩旁和場外斜一點
      const dir = A.set(cos * lean + sin * out, 1, -sin * lean + cos * out).normalize()
      const quat = new Quaternion().setFromUnitVectors(UP, dir).multiply(new Quaternion().setFromAxisAngle(UP, Math.random() * 6.283))
      bits.push({ far, off, len, wid, quat, tint: rand(0.75, 1.15) })
    }
    const n = Math.floor(zone.len / 1.45)
    for (let i = 0; i < n; i++) {
      const far = 0.7 + i * 1.45 + rand(-0.25, 0.25)
      const tall = 0.8 + 0.35 * Math.sin((far / zone.len) * Math.PI)
      const side = i % 2 ? 1 : -1
      add(far, side * rand(0, 0.35), rand(2.3, 3.3) * tall, rand(1.5, 1.9), side * rand(0, 0.22), rand(-0.05, 0.25))
      add(far + rand(-0.4, 0.4), -side * rand(0.7, 1.05), rand(1, 1.9) * tall, rand(0.9, 1.3), -side * rand(0.3, 0.6), rand(0, 0.3))
    }
    this.list.set(zone.id, { zone, t2: zone.t2, bits, broken: false })
  }

  /** 沿著這道牆有沒有水晶擋著（光打在上面的時候要亮） */
  update(clock: number) {
    let n = 0
    for (const [id, w] of this.list) {
      const z = w.zone
      if (clock >= z.t2) {
        if (clock < z.t2 + 400) this.shatter(w)
        this.list.delete(id)
        continue
      }
      // 被光烤著、提早要碎的：越來越白
      const hot = z.t2 < w.t2 ? clamp(1 - (z.t2 - clock) / 1500, 0, 1) : 0
      const sin = Math.sin(z.yaw)
      const cos = Math.cos(z.yaw)
      for (const b of w.bits) {
        if (n >= BITS) break
        // 從井邊往外一路竄出去：最中間的剛好在打下去的那一刻長滿
        const t = (clock - (z.t1 - 80 + b.far * 4.5)) / 130
        if (t <= 0) continue
        const e = t < 1 ? 1 + 1.9 * (t - 1) ** 3 + 0.9 * (t - 1) ** 2 : 1
        const x = z.x + sin * b.far + cos * b.off
        const zz = z.z + cos * b.far - sin * b.off
        const shake = hot * 0.05
        this.m.compose(A.set(x + rand(-shake, shake), -0.15, zz + rand(-shake, shake)), b.quat, B.set(b.wid, b.len * Math.max(0.001, e), b.wid))
        this.mesh.setMatrixAt(n, this.m)
        const glow = b.tint * (1 + Math.max(0, 1 - t / 5) * 0.8)
        this.mesh.setColorAt(n++, this.tint.setRGB(glow * (1 + hot * 2.6), glow * (1 + hot * 1.4), glow * (1 + hot * 0.5)))
      }
    }
    this.mesh.count = n
    if (n > 0) {
      this.mesh.instanceMatrix.needsUpdate = true
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
    }
  }

  private shatter(w: Wall) {
    if (w.broken) return
    w.broken = true
    const { zone: z, bits } = w
    const sin = Math.sin(z.yaw)
    const cos = Math.cos(z.yaw)
    bits.forEach((b, i) => {
      const x = z.x + sin * b.far + cos * b.off
      const zz = z.z + cos * b.far - sin * b.off
      for (let k = 0; k < 2; k++) {
        const y = b.len * rand(0.15, 0.9)
        this.vfx.sprite(LOOK.shard, x + rand(-0.4, 0.4), y, zz + rand(-0.4, 0.4), rand(-3, 3), rand(1, 5), rand(-3, 3), rand(0.24, 0.5), 0.1, rand(0.5, 0.9), FROST.hot, FROST.mid)
      }
      if (i % 5 === 0) this.vfx.smoke(A.set(x, 0.8, zz), 1, 1.1, STEAM, 0.6, 0.8, 0, LOOK.mist)
    })
    this.audio.crystal(A.set(z.x + sin * z.len * 0.45, 1, z.z + cos * z.len * 0.45))
  }

  clear() {
    this.list.clear()
    this.mesh.count = 0
  }

  dispose() {
    this.material.dispose()
    this.mesh.removeFromParent()
    this.mesh.dispose()
  }
}

// ───────────────────────── 燈 ─────────────────────────

/** 今夕何夕的燈：一根細高的銅燈，頂上一朵蓮座。人就站在它旁邊，所以很細、燈芯在頭上 */
const LAMP_TOP = 4.3
function lampShape(): BufferGeometry {
  const s = 1 / SIZE
  const gold: Part['look'] = [KIND.metal, 0.24 * 255, 0, 0]
  const tint: Part['tint'] = [226, 168, 86, 235]
  const turned = (rows: number[][], n: number) => new LatheGeometry(rows.map(([r, y]) => new Vector2(r * s, y * s)), n)
  const parts: Part[] = [
    { geometry: turned([[0, 0], [0.82, 0], [0.84, 0.1], [0.6, 0.2], [0.34, 0.3], [0.17, 0.62], [0.11, 1.2], [0.2, 1.28], [0.2, 1.4], [0.11, 1.5], [0.095, 2.9], [0.2, 3.0], [0.2, 3.1], [0.1, 3.2]], 20), tint, look: gold },
    { geometry: turned([[0.1, 3.18], [0.42, 3.34], [0.78, 3.62], [0.9, 3.92], [0.8, 3.88], [0.42, 3.62], [0, 3.58]], 20), tint, look: gold },
  ]
  // 蓮座的一圈花瓣、垂下來的珠子
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2
    const petal = new OctahedronGeometry(0.34 * s, 1)
    petal.scale(0.62, 1.25, 0.2)
    petal.rotateX(0.62)
    petal.translate(0, 3.78 * s, 0.86 * s)
    petal.rotateY(a)
    parts.push({ geometry: petal, tint: [240, 188, 104, 235], look: gold })
    const bead = new OctahedronGeometry(0.06 * s)
    bead.scale(1, 1.8, 1)
    bead.translate(Math.sin(a) * 0.66 * s, 3.2 * s, Math.cos(a) * 0.66 * s)
    parts.push({ geometry: bead, tint: [255, 176, 74, 255], look: [KIND.glow, (2.4 / 8) * 255, 0, 0] })
  }
  return join(parts)
}

// ───────────────────────── 全部的招式 ─────────────────────────

export class TwinHazards implements Perils {
  humming = 0
  onNova: (() => void) | null = null
  private readonly scene: Scene
  private readonly tele: Tele
  private readonly fx: Fx
  private readonly vfx: Vfx
  private readonly post: Post
  private readonly audio: RaidAudio
  private readonly kit: Kit
  private readonly walls: Walls
  private readonly lampGeometry = lampShape()
  private readonly lamps: Mesh[] = []
  private readonly live = new Map<number, Vis>()
  private readonly retired = new Set<number>()
  /** 每一招演到第幾秒（`beat` 用）；`dead` 是倒下之後 */
  private readonly acts = new Map<number, { t: number; seen: number; ribbons: Trail[] }>()
  private dead = -1
  /** 開場演到哪（比賽時間，毫秒；還沒開始是 null） */
  private woke: number | null = null

  constructor(scene: Scene, tele: Tele, fx: Fx, vfx: Vfx, post: Post, audio: RaidAudio) {
    this.scene = scene
    this.tele = tele
    this.fx = fx
    this.vfx = vfx
    this.post = post
    this.audio = audio
    this.kit = new Kit(fx)
    this.walls = new Walls(vfx, audio)
    scene.add(this.walls.mesh)
  }

  /** 燈架跟井緣用同一份材質：換一尊新的參商（換畫質）時也要換 */
  wear(twins: Twins) {
    for (const l of this.lamps) l.removeFromParent()
    this.lamps.length = 0
    for (let i = 0; i < 4; i++) {
      const lamp = new Mesh(this.lampGeometry, twins.well.material)
      lamp.scale.setScalar(SIZE)
      lamp.visible = false
      this.scene.add(lamp)
      this.lamps.push(lamp)
    }
  }

  sync(zones: Zone[], info: (attack: number) => AttackInfo | null, clock: number) {
    const here = new Set<number>()
    for (const zone of zones) {
      here.add(zone.id)
      const old = this.live.get(zone.id)
      if (old) {
        old.zone = zone
        continue
      }
      if (!this.retired.has(zone.id)) this.live.set(zone.id, this.make(zone, info(zone.a), clock))
    }
    // 換階段的時候伺服器會把出到一半的招式收掉：還沒打下去的拿掉，正在打的從現在開始淡掉
    for (const v of [...this.live.values()]) {
      if (here.has(v.zone.id)) continue
      if (clock < v.zone.t1 - 150) this.remove(v)
      else if (clock < v.zone.t2) v.zone = { ...v.zone, t2: clock }
    }
    if (this.retired.size > 500) this.retired.clear()
  }

  private make(zone: Zone, atk: AttackInfo | null, clock: number): Vis {
    const v: Vis = { zone, atk, shapes: [], beams: [], meshes: [], faller: null, ribbon: null, fired: false, heard: false, trail: 0, tick: 0, felt: false, at: new Vector3() }
    if (clock > zone.t1 + 300) v.fired = v.heard = true
    const add = (mesh: Mesh) => {
      this.scene.add(mesh)
      v.meshes.push(mesh)
      return mesh
    }
    const circle = (x: number, z: number, r: number, color = DANGER) => {
      const shape = this.tele.shape(0, color)
      shape.mesh.position.set(x, 0, z)
      shape.mesh.scale.setScalar(r)
      shape.u.uA.value.set(0.22 / r, r * 3.2, 0, 0)
      v.shapes.push(shape)
      return shape
    }
    switch (zone.k) {
      case 'circle': {
        circle(zone.x, zone.z, zone.r)
        if (zone.p) {
          const ring = this.tele.shape(2, GOLD)
          ring.mesh.position.set(zone.x, 0, zone.z)
          ring.mesh.scale.setScalar(zone.r * 2.5)
          v.shapes.push(ring)
        }
        if (atk?.kind === 'rain') {
          v.faller = this.kit.meteor(FIRE, 1.45, this.slant(atk, A).multiplyScalar(-1).normalize())
          this.scene.add(v.faller)
        }
        break
      }
      case 'ring': {
        const color = atk?.kind === 'palms' ? COLD : DANGER
        const shape = this.tele.shape(2, color)
        shape.mesh.position.set(zone.x, 0, zone.z)
        shape.mesh.scale.setScalar(zone.max)
        v.shapes.push(shape)
        add(this.kit.curtain(color, 2.2)).position.set(zone.x, 0, zone.z)
        break
      }
      case 'strip': {
        // 一條框、一條從井邊往外長的（長到底就是打下去的時候）
        for (let i = 0; i < 2; i++) {
          const shape = this.tele.shape(3, DANGER)
          shape.mesh.rotation.y = zone.yaw
          v.shapes.push(shape)
        }
        break
      }
      case 'blade': {
        const arc = this.tele.shape(1, DANGER)
        arc.mesh.scale.setScalar(zone.r1)
        arc.mesh.rotation.y = (zone.yaw0 + zone.yaw1) / 2
        arc.u.uA.value.set(Math.abs(zone.yaw1 - zone.yaw0) / 2, zone.r0 / zone.r1, 0, 0)
        const edge = this.tele.shape(3, COLD)
        edge.u.uA.value.x = 1
        v.shapes.push(arc, edge)
        break
      }
      case 'spot': {
        circle(zone.x, zone.z, zone.r)
        v.at.set(zone.x, 0, zone.z)
        v.beams.push(new Beam(0xff8a2a, 2, true), new Beam(0xffc45a, 1.6, false, true))
        break
      }
      case 'pool': {
        circle(zone.x, zone.z, zone.r)
        break
      }
      case 'pillar': {
        circle(zone.x, zone.z, zone.r)
        // 它要走的路：一路到場邊
        const speed = Math.hypot(zone.vx, zone.vz) || 1
        const ux = zone.vx / speed
        const uz = zone.vz / speed
        const b = zone.x * ux + zone.z * uz
        const long = -b + Math.sqrt(Math.max(0, b * b + ARENA * ARENA - zone.x ** 2 - zone.z ** 2))
        const lane = this.tele.shape(3, DANGER)
        lane.mesh.position.set(zone.x + (ux * long) / 2, 0, zone.z + (uz * long) / 2)
        lane.mesh.rotation.y = Math.atan2(ux, uz)
        lane.mesh.scale.set(zone.r, 1, long / 2)
        v.shapes.push(lane)
        v.beams.push(new Beam(0x4aa0ff, 2.1, false, true))
        const wall = add(this.kit.curtain(COLD, 1.5))
        wall.scale.set(zone.r, 11, zone.r)
        break
      }
      case 'lamp': {
        const dark = this.tele.shape(4, DANGER)
        dark.mesh.scale.setScalar(ISLAND)
        dark.u.uA.value.set(zone.x / ISLAND, zone.z / ISLAND, zone.r / ISLAND, 0)
        const ring = this.tele.shape(5, AMBER)
        ring.mesh.position.set(zone.x, 0, zone.z)
        ring.mesh.scale.setScalar(zone.r)
        ring.u.uA.value.x = 16
        v.shapes.push(dark, ring)
        const dome = add(this.kit.domeMesh(AMBER, 1.3))
        dome.position.set(zone.x, 0, zone.z)
        dome.scale.setScalar(zone.r)
        const beacon = add(this.kit.curtain(AMBER, 1))
        beacon.position.set(zone.x, 0, zone.z)
        beacon.scale.set(1.3, 34, 1.3)
        break
      }
    }
    for (const b of v.beams) this.scene.add(b.group)
    return v
  }

  /** 流火從哪個方向落下來（從目標往天上看，沒有正規化）：順著那一排掃過去的方向 */
  private slant(atk: AttackInfo, out: Vector3): Vector3 {
    const side = atk.hand === 1 ? 25 : -25
    return out.set(Math.cos(atk.yaw) * side - Math.sin(atk.yaw) * 7, 54, -Math.sin(atk.yaw) * side - Math.cos(atk.yaw) * 7)
  }

  private remove(v: Vis) {
    for (const s of v.shapes) s.dispose()
    for (const m of v.meshes) drop(m)
    for (const b of v.beams) b.dispose()
    v.faller?.removeFromParent()
    v.ribbon?.end()
    if (v.zone.k === 'lamp') for (const l of this.lamps) l.visible = false
    this.live.delete(v.zone.id)
    this.retired.add(v.zone.id)
  }

  clear() {
    for (const v of [...this.live.values()]) this.remove(v)
    this.walls.clear()
    for (const a of this.acts.values()) for (const r of a.ribbons) r.end()
    this.acts.clear()
    this.dead = -1
    this.woke = null
  }

  cancel(clock: number) {
    for (const v of [...this.live.values()]) if (clock < v.zone.t1 || v.zone.k === 'spot' || v.zone.k === 'pillar' || v.zone.k === 'blade') this.remove(v)
  }

  update(clock: number, dt: number, time: number, boss: Body | null) {
    const twins = boss as Twins | null
    this.kit.tick(time)
    this.humming = 0
    for (const v of [...this.live.values()]) {
      const z = v.zone
      const p = clamp((clock - z.t0) / Math.max(1, z.t1 - z.t0), 0, 1)
      const fadeIn = clamp((clock - z.t0) / 160, 0, 1)
      const since = clock - z.t1
      for (const s of v.shapes) s.u.uTime.value = time
      switch (z.k) {
        case 'circle':
          this.circle(v, z, p, fadeIn, since, dt, time)
          break
        case 'ring':
          this.ring(v, z, p, fadeIn, since, clock, dt, time)
          break
        case 'strip':
          this.strip(v, z, p, fadeIn, since, clock)
          break
        case 'blade':
          this.blade(v, z, p, fadeIn, since, clock, dt, twins)
          break
        case 'spot':
          this.spot(v, z, p, fadeIn, since, clock, dt, time, twins)
          break
        case 'pool':
          this.pool(v, z, p, fadeIn, since, clock, dt)
          break
        case 'pillar':
          this.pillar(v, z, p, fadeIn, since, clock, dt, time, twins)
          break
        case 'lamp':
          this.lampLit(v, z, p, fadeIn, since, clock, dt, time)
          break
        default:
          this.remove(v)
      }
    }
    this.walls.update(clock)
  }

  // ───────────────────────── 圓：流火、墜星、交掌、日尋干戈 ─────────────────────────

  private circle(v: Vis, z: Of<'circle'>, p: number, fadeIn: number, since: number, dt: number, time: number) {
    const { fx, vfx } = this
    const [red, gold] = v.shapes
    red.u.uProgress.value = p
    red.u.uFlash.value = since >= 0 ? Math.max(0, 1 - since / 380) : 0
    red.u.uAlpha.value = since >= 0 ? red.u.uFlash.value : fadeIn
    if (gold) {
      // 金環從外面縮進來：碰到紅圈的那一刻就是衝刺的時機
      const left = clamp((-since - RING_AT) / (RING_FROM - RING_AT), 0, 1)
      const max = z.r * 2.5
      const on = since < 0 ? clamp((RING_FROM + 120 + since) / 160, 0, 1) : clamp(1 - since / 200, 0, 1)
      const now = left <= 0 ? 1 : 0
      gold.u.uA.value.set((z.r * (1 + 1.4 * left)) / max, (0.16 + now * 0.12) / max, 0, 0)
      gold.u.uB.value.set(0, 1, 0, 0)
      gold.u.uAlpha.value = on * (1 + now * 0.9)
    }
    if (v.faller && v.atk) {
      const k = 1 - clamp(-since / 800, 0, 1)
      v.faller.visible = since < 0 && k > 0
      if (v.faller.visible) {
        const e = k * k
        const q = this.slant(v.atk, v.faller.position).multiplyScalar(1 - e)
        q.set(q.x + z.x, q.y + 0.5, q.z + z.z)
        v.faller.children[0].rotation.set(time * 5, time * 3, 0)
        if (!v.ribbon) v.ribbon = fx.trail(2.8, 0xff8a1c, 1.4, 0.3, 0.12)
        v.ribbon.move(q)
        v.trail += dt
        while (v.trail > 0.03) {
          v.trail -= 0.03
          vfx.sprite(LOOK.boom, q.x + rand(-0.5, 0.5), q.y + rand(1.4, 2.6), q.z + rand(-0.5, 0.5), rand(-1, 1), rand(-3, 0), rand(-1, 1), rand(1.6, 2.2), rand(2.6, 3.4), rand(0.35, 0.55), FIRE.hot, FIRE.mid)
          fx.spark(q.x, q.y, q.z, rand(-1, 1), rand(0, 2), rand(-1, 1), 0xffa04a, rand(0.5, 1.1), rand(0.3, 0.6), 0, 1, 2)
        }
      }
    }
    if (since < 0 && !v.heard) {
      const at = A.set(z.x, 2, z.z)
      if (v.atk?.kind === 'rain') {
        if (since > -800) {
          v.heard = true
          this.audio.fall(at, -since / 1000)
        }
      } else if (since > -420) {
        v.heard = true
        this.audio.whoosh(at, -since / 1000)
      }
    }
    if (since >= 0 && !v.fired) {
      v.fired = true
      v.ribbon?.move(A.set(z.x, 0.3, z.z))
      v.ribbon?.end()
      v.ribbon = null
      this.land(v, z)
    }
    if (since > 400) this.remove(v)
  }

  /** 打在圓裡的那一下 */
  private land(v: Vis, z: Of<'circle'>) {
    const { fx, vfx, post, audio } = this
    const at = new Vector3(z.x, 0.3, z.z)
    const near = nearness(fx, at, 20)
    const kind = v.atk?.kind
    if (kind === 'rain') {
      vfx.blast(B.set(z.x, 0.9, z.z), z.r * 0.56, FIRE, { ground: true, pillar: false, smoke: false, shake: 0.22 })
      vfx.pillar(B.set(z.x, 0, z.z), { r0: z.r * 0.36, r1: z.r * 0.6, h0: 4, h1: 9, life: 0.55, pal: FIRE, pow: 1, rag: 1, cut: 0.4, tile: [2, 1], scroll: [0.3, 2.6], top: 0.5, ends: [0.02, 0.35], occlude: 0.85, crisp: 1, lick: 1, sway: 0.4 })
      vfx.decal('crack', z.x, z.z, z.r * 0.95, 5, FIRE.mid, FIRE.dark, { sides: 7, heat: 1.4 })
      fx.ring(at, 1, z.r * 1.25, 0.4, 0xff8a3a, { width: 0.28 })
      fx.debris(at, 6, 8, { size: 1 })
      post.jolt(0.24 * near, 0.2 * near, at)
      audio.boom(at, 1.6, 'meteor', 8)
      return
    }
    if (kind === 'fall') {
      this.crash(at, z.r, FIRE, near)
      return
    }
    if (kind === 'palms') {
      this.chill(at, z.r, near, z.r > 6)
      return
    }
    if (z.p === 2) {
      // 兩尊從兩邊撲到同一個地方：一半火、一半冰
      vfx.blast(B.set(z.x, 1.4, z.z), z.r * 0.5, FIRE, { ground: true, smoke: false, debris: false })
      this.chill(at, z.r * 0.9, near, true)
      return
    }
    // 沒有站在中間：商先撲、參再撲一次
    const first = v.atk ? (z.t1 - v.atk.t0) / v.atk.w < 4800 : true
    if (first) this.crash(at, z.r * 0.85, FIRE, near)
    else this.chill(at, z.r * 0.95, near, true)
  }

  /** 商整個人砸下來：岩刺、火柱、往外推的火牆 */
  private crash(at: Vector3, r: number, pal: Palette, near: number) {
    const { fx, vfx, post, audio } = this
    vfx.decal('crack', at.x, at.z, r * 1.5, 10, pal.mid, pal.dark, { sides: 11, heat: 1.9 })
    vfx.blast(B.set(at.x, 1.2, at.z), r * 0.66, pal, { ground: true, pillar: true, shake: 0.5 })
    vfx.spikeRing(ROCK, at.x, at.z, r * 0.95, 15, 3.8, 1.35, { wave: 0.1, hold: 1.6, lean: 0.7 })
    vfx.spikeRing(ROCK, at.x, at.z, r * 0.55, 8, 2.2, 1, { wave: 0.06, hold: 1.2, lean: 0.5 })
    vfx.wave(at, r * 0.3, r * 2.4, 0.7, pal, { height: 5 })
    vfx.dust(at, r * 0.55, 14)
    vfx.later(0.12, () => vfx.flames(at, 14, 2.4, pal, r * 0.9, 7, 1))
    fx.ring(at, 1.5, r * 2, 0.55, 0xffc070, { width: 0.3, glow: 3 })
    fx.burst(at, 60, 0xffb060, { speed: 19, size: 0.42, life: 0.9, gravity: 13, drag: 1.2, up: 8 })
    fx.debris(at, 34, 14, { size: 1.6 })
    fx.light(at, 0xff9a50, 420, 0.5, 44)
    fx.shake(1, at)
    fx.quake(0.6, 0.9, at)
    post.ripple(at, r * 3, 0.55, 0.6 + near * 0.4)
    post.jolt(0.65 * near, 0.5 * near, at)
    if (near > 0.42) {
      fx.freeze(0.08)
      post.impact(0xff7a3a)
    }
    audio.slam(at)
    audio.boom(at, 2.2, 'meteor')
  }

  /** 參拍下來：冰晶從掌緣一圈竄出去，地上結霜；`big` 是兩掌一起、整個人撲下來 */
  private chill(at: Vector3, r: number, near: number, big: boolean) {
    const { fx, vfx, post, audio } = this
    vfx.decal('crack', at.x, at.z, r * 1.45, 9, FROST.mid, FROST.dark, { sides: 9, heat: 1.5 })
    vfx.frost(B.set(at.x, 0.4, at.z), r * (big ? 0.5 : 0.42), { ground: true, spikes: big ? 10 : 6, hold: 0.7 })
    vfx.spikeRing(ICE, at.x, at.z, r * 0.92, big ? 22 : 15, big ? 4.2 : 3.2, 0.7, { wave: 0.09, hold: big ? 1.3 : 0.9, lean: 0.75 })
    vfx.wave(at, r * 0.35, r * (big ? 2.3 : 1.8), 0.6, FROST, { height: big ? 5 : 4 })
    vfx.dust(at, r * 0.55, big ? 14 : 9, STEAM)
    fx.ring(at, 1.5, r * 1.7, 0.5, 0x9fd4ff, { width: 0.3, glow: 2.8 })
    fx.burst(at, big ? 46 : 28, 0xbfe4ff, { speed: 17, size: 0.34, life: 0.7, gravity: 13, drag: 1.3, up: 6 })
    fx.debris(at, big ? 26 : 16, 12, { size: 1.4 })
    fx.light(at, 0x5ab0ff, big ? 380 : 260, 0.4, 38)
    fx.shake(big ? 1 : 0.8, at)
    fx.quake(big ? 0.55 : 0.4, big ? 0.9 : 0.6, at)
    post.ripple(at, r * 2.6, 0.5, 0.45 + near * 0.45)
    post.jolt((big ? 0.6 : 0.45) * near, 0.4 * near, at)
    if (near > 0.5) fx.freeze(0.06)
    if (big && near > 0.42) post.impact(0x58b4ff)
    audio.slam(at)
    audio.crystal(at)
  }

  // ───────────────────────── 往外擴的環 ─────────────────────────

  private ring(v: Vis, z: Of<'ring'>, p: number, fadeIn: number, since: number, clock: number, dt: number, time: number) {
    const { fx, vfx } = this
    const cold = v.atk?.kind === 'palms'
    const shape = v.shapes[0]
    const wall = v.meshes[0]
    const active = since >= 0 && clock <= z.t2
    const r = Math.min(z.max, (z.v * Math.max(0, since)) / 1000)
    const fade = active ? clamp((z.max - r) / 3, 0, 1) : 0
    shape.u.uProgress.value = p
    shape.u.uA.value.set(r / z.max, z.w / 2 / z.max, 0, 0)
    // 還沒開始的時候不用另外預告：同一個地方已經有一個紅圈了
    shape.u.uB.value.set(0.001, active ? 1 : 0, 0, 0)
    shape.u.uAlpha.value = active ? fade : fadeIn
    wall.visible = active
    wall.scale.set(r, 3, r)
    setAlpha(wall, fade * 0.9, time)
    if (active) fx.spill.ring(z.x, z.z, r, 1.6, cold ? COLD : DANGER, fade * 0.5)
    if (active && r > 0.5 && fade > 0.05) {
      v.trail += dt
      while (v.trail > 0.028) {
        v.trail -= 0.028
        for (let i = 0; i < 2; i++) {
          const a = Math.random() * Math.PI * 2
          const sin = Math.sin(a)
          const cos = Math.cos(a)
          A.set(z.x + sin * r, 0, z.z + cos * r)
          if (cold) {
            vfx.spike(ICE, A, B.set(sin * 0.7, 1, cos * 0.7).normalize(), rand(1.1, 2) * fade, rand(0.24, 0.4), 0, 0.07, 0.12, 0.3)
            if (i === 0) vfx.sprite(LOOK.mist, A.x, 0.5, A.z, sin * 4, rand(0.5, 1.5), cos * 4, 1, 2.2, rand(0.5, 0.8), STEAM.hot, STEAM.mid)
          } else {
            vfx.sprite(LOOK.flame, A.x, 0.1, A.z, sin * 2, rand(3, 5), cos * 2, rand(1.3, 2), rand(2.4, 3.2), rand(0.3, 0.5), FIRE.hot, FIRE.mid)
            if (i === 0) vfx.spike(ROCK, A, B.set(sin * 0.6, 1, cos * 0.6).normalize(), rand(1, 1.9) * fade, rand(0.5, 0.8), 0, 0.07, 0.16, 0.3)
          }
          fx.spark(A.x, 0.15, A.z, sin * 2, rand(1, 4), cos * 2, cold ? 0x9fd4ff : 0xff8a3a, rand(0.25, 0.5), 0.5, 4, 1, 1.6)
        }
      }
      const gap = Math.hypot(fx.listener.x - z.x, fx.listener.z - z.z) - r
      if (!v.felt && gap < 0.5) {
        v.felt = true
        if (gap > -3) {
          A.copy(fx.listener).setY(0.3)
          fx.shake(0.4, A)
          this.post.jolt(0.2, 0.2, A)
          this.audio.tremor()
        }
      }
    }
    if (clock > z.t2 + 150) this.remove(v)
  }

  // ───────────────────────── 長條：星脈、伐的直劈 ─────────────────────────

  private strip(v: Vis, z: Of<'strip'>, p: number, fadeIn: number, since: number, clock: number) {
    const sin = Math.sin(z.yaw)
    const cos = Math.cos(z.yaw)
    const lay = (shape: Shape, long: number) => {
      shape.mesh.position.set(z.x + (sin * long) / 2, 0, z.z + (cos * long) / 2)
      shape.mesh.scale.set(z.w / 2, 1, Math.max(0.01, long / 2))
    }
    const flash = since >= 0 ? Math.max(0, 1 - since / 320) : 0
    const [box, fill] = v.shapes
    lay(box, z.len)
    lay(fill, z.len * (since >= 0 ? 1 : p))
    box.u.uAlpha.value = since >= 0 ? flash : fadeIn
    fill.u.uAlpha.value = since >= 0 ? flash : fadeIn * (0.7 + 0.5 * p)
    fill.u.uA.value.x = since >= 0 ? 1 : 0
    if (z.wall && since > -100) this.walls.put(z)
    if (since >= 0 && !v.fired) {
      v.fired = true
      if (z.wall) this.vein(z, sin, cos)
      else this.cut(z, sin, cos)
    }
    // 牆還在的時候要一直收得到新的 `t2`（被砸碎、被光烤壞）
    if (clock > (z.wall ? z.t2 : z.t1) + 420) this.remove(v)
  }

  /** 一道星脈竄出來 */
  private vein(z: Of<'strip'>, sin: number, cos: number) {
    const { fx, vfx, audio } = this
    const mid = new Vector3(z.x + sin * z.len * 0.4, 0.3, z.z + cos * z.len * 0.4)
    for (let i = 0; i < 6; i++) {
      const far = (i + 0.5) * (z.len / 6)
      const at = new Vector3(z.x + sin * far, 0.4, z.z + cos * far)
      vfx.later(far * 0.0045, () => {
        vfx.decal('frost', at.x, at.z, 3.4, 7, FROST.hot, FROST.mid)
        vfx.smoke(at, 2, 1.6, STEAM, 1, 1.4, 0, LOOK.mist)
        fx.burst(at, 7, 0xbfe4ff, { speed: 9, size: 0.26, life: 0.6, gravity: 11, up: 7 })
        if (i % 2 === 0) fx.debris(at, 4, 8, { size: 1 })
      })
    }
    fx.shake(0.3, mid)
    this.post.ripple(mid, 12, 0.4, 0.3)
    audio.vein(mid)
  }

  /** 大劍劈在地上：一條裂痕、兩排往外倒的冰晶 */
  private cut(z: Of<'strip'>, sin: number, cos: number) {
    const { fx, vfx, post, audio } = this
    const near = nearness(fx, A.set(z.x + sin * 12, 0.3, z.z + cos * 12), 22)
    for (let i = 0; i < 9; i++) {
      const far = 1.2 + i * 3
      const at = new Vector3(z.x + sin * far, 0.3, z.z + cos * far)
      const delay = far * 0.004
      for (const s of [-1, 1]) {
        A.set(at.x + cos * s * rand(0.9, 1.7), 0, at.z - sin * s * rand(0.9, 1.7))
        vfx.spike(ICE, A, B.set(cos * s * 0.8 + sin * 0.3, 1, -sin * s * 0.8 + cos * 0.3).normalize(), rand(2.4, 4), rand(0.5, 0.75), delay, 0.08, rand(0.6, 1))
      }
      if (i % 2 === 0) {
        vfx.decal('crack', at.x, at.z, 3.6, 8, FROST.mid, FROST.dark, { sides: 6, heat: 1.6 })
        vfx.dust(at, 1.8, 4, STEAM)
        fx.debris(at, 7, 11, { size: 1.4 })
      }
      fx.burst(at, 8, 0xd6eeff, { speed: 13, size: 0.3, life: 0.6, gravity: 12, up: 8 })
    }
    const from = new Vector3(z.x, 0.6, z.z)
    const to = new Vector3(z.x + sin * z.len, 0.6, z.z + cos * z.len)
    fx.bolt(from, to, 0xa8d8ff, { width: 0.7, life: 0.3, jag: 0.12, glow: 3.6 })
    const at = A.lerpVectors(from, to, 0.4).clone()
    vfx.wave(at, 2, 13, 0.5, FROST, { height: 4 })
    fx.light(at, 0x6ab8ff, 380, 0.4, 42)
    fx.shake(0.95, at)
    fx.quake(0.5, 0.8, at)
    post.ripple(at, 24, 0.5, 0.5 + near * 0.4)
    post.jolt(0.6 * near, 0.5 * near, at)
    if (near > 0.45) {
      fx.freeze(0.07)
      post.impact(0x58b4ff)
    }
    audio.slam(at)
    audio.sword(at, true)
  }

  // ───────────────────────── 伐：貼著地掃過去的劍 ─────────────────────────

  private blade(v: Vis, z: Of<'blade'>, p: number, fadeIn: number, since: number, clock: number, dt: number, twins: Twins | null) {
    const { fx, vfx } = this
    const [arc, edge] = v.shapes
    const out = clamp((z.t2 + 260 - clock) / 260, 0, 1)
    const k = clamp(since / Math.max(1, z.t2 - z.t1), 0, 1)
    const yaw = z.yaw0 + (z.yaw1 - z.yaw0) * k
    arc.u.uProgress.value = z.r0 / z.r1 + (1 - z.r0 / z.r1) * p
    arc.u.uAlpha.value = fadeIn * out * (since >= 0 ? 0.55 : 0.8)
    const sin = Math.sin(yaw)
    const cos = Math.cos(yaw)
    const mid = (z.r0 + z.r1) / 2
    const on = since >= 0 && clock <= z.t2
    edge.mesh.position.set(sin * mid, 0, cos * mid)
    edge.mesh.rotation.y = yaw
    edge.mesh.scale.set(0.55, 1, (z.r1 - z.r0) / 2)
    edge.u.uAlpha.value = on ? 1 : since >= 0 ? out : 0
    if (since > -260 && !v.heard) {
      v.heard = true
      this.audio.whoosh(twins ? twins.handPos(v.atk?.hand ?? 1) : A.set(sin * 10, 2, cos * 10), 0.4)
      this.audio.sword(A.set(sin * 12, 2, cos * 12), true)
    }
    if (on) {
      // 劍尖貼著地：冰屑往前噴、後面留一道霜
      const way = Math.sign(z.yaw1 - z.yaw0)
      v.trail += dt
      while (v.trail > 0.006) {
        v.trail -= 0.006
        const r = z.r0 + (z.r1 - z.r0) * Math.sqrt(Math.random())
        const x = sin * r
        const zz = cos * r
        fx.spark(x, 0.4, zz, cos * way * rand(6, 16), rand(1, 7), -sin * way * rand(6, 16), 0xbfe4ff, rand(0.3, 0.6), rand(0.3, 0.6), 8, 1, 2)
        if (Math.random() < 0.4) vfx.sprite(LOOK.mist, x, 0.5, zz, cos * way * 3, rand(0.5, 1.5), -sin * way * 3, 1.2, 2.6, rand(0.5, 0.9), STEAM.hot, STEAM.mid)
        if (Math.random() < 0.25) vfx.sprite(LOOK.shard, x, 0.4, zz, cos * way * rand(4, 10), rand(2, 7), -sin * way * rand(4, 10), 0.3, 0.1, rand(0.4, 0.7), FROST.hot, FROST.mid)
      }
      v.tick += dt
      if (v.tick > 0.055) {
        v.tick = 0
        vfx.decal('frost', sin * mid * 0.8, cos * mid * 0.8, 4.6, 3.5, FROST.hot, FROST.mid)
        vfx.decal('frost', sin * z.r1 * 0.88, cos * z.r1 * 0.88, 4.6, 3.5, FROST.hot, FROST.mid)
      }
      fx.rumble = Math.max(fx.rumble, 0.16)
      // 從自己身邊掃過去的那一下
      const me = fx.listener
      if (!v.felt && Math.sin(Math.atan2(me.x, me.z) - yaw) * way < 0 && Math.cos(Math.atan2(me.x, me.z) - yaw) > 0) {
        v.felt = true
        this.post.jolt(0.22, 0.24)
        fx.shake(0.35, me)
      }
    }
    if (since >= 0 && !v.fired) v.fired = true
    if (clock > z.t2 + 260) this.remove(v)
  }

  // ───────────────────────── 曳光 ─────────────────────────

  private spot(v: Vis, z: Of<'spot'>, p: number, fadeIn: number, since: number, clock: number, dt: number, time: number, twins: Twins | null) {
    const { fx, vfx } = this
    v.at.lerp(A.set(z.x, 0, z.z), 1 - Math.exp(-dt * 14))
    const at = v.at
    const firing = since >= 0 && clock <= z.t2
    const out = clamp((z.t2 + 260 - clock) / 260, 0, 1)
    const circle = v.shapes[0]
    circle.mesh.position.set(at.x, 0, at.z)
    circle.u.uProgress.value = p
    circle.u.uAlpha.value = fadeIn * out * (firing ? 1.3 : 1)
    const from = twins ? twins.focus : B.set(0, 15, 4)
    const to = C.set(at.x, 0.1, at.z)
    const power = firing ? clamp(since / 130, 0, 1) * out : since >= 0 ? out * out : 0
    v.beams[0].set(from, to, firing || since >= 0 ? 0.3 + 0.62 * power : 0.06, since >= 0 ? power : fadeIn * 0.5, time, fx.spill)
    v.beams[1].set(from, to, 0.36 * power, power * 0.9, time, fx.spill)
    if (since >= 0 && !v.fired) {
      v.fired = true
      vfx.pop(from, 6, FIRE, 0.36)
      fx.ring(from, 0.6, 7, 0.4, 0xffb04a, { face: true, width: 0.3, glow: 3 })
      vfx.blast(D.set(at.x, 0.8, at.z), 1.9, FIRE, { ground: true, smoke: false, pillar: false, shake: 0.3 })
      this.audio.boom(at, 1.6, 'fire')
    }
    if (firing) {
      this.humming = Math.max(this.humming, power)
      fx.rumble = Math.max(fx.rumble, 0.2 * nearness(fx, at, 12))
      v.trail += dt
      while (v.trail > 0.022) {
        v.trail -= 0.022
        const a = Math.random() * 6.283
        const r = Math.sqrt(Math.random()) * z.r
        const x = at.x + Math.cos(a) * r
        const zz = at.z + Math.sin(a) * r
        vfx.sprite(LOOK.flame, x, 0.05, zz, Math.cos(a) * 2, rand(3, 7), Math.sin(a) * 2, rand(1.1, 1.8), rand(2.2, 3.4), rand(0.35, 0.6), FIRE.hot, FIRE.mid)
        fx.spark(x, 0.3, zz, Math.cos(a) * rand(3, 9), rand(4, 12), Math.sin(a) * rand(3, 9), 0xffb050, rand(0.3, 0.6), rand(0.4, 0.8), 12, 1, 2)
        if (Math.random() < 0.3) vfx.sprite(LOOK.smoke, x, 1, zz, rand(-1, 1), rand(2, 4), rand(-1, 1), 1, 2.4, rand(0.6, 1), DUST.hot, DUST.dark)
      }
      v.tick += dt
      if (v.tick > 0.13) {
        v.tick = 0
        vfx.decal('scorch', at.x, at.z, z.r * 1.05, 4.5, FIRE.mid, FIRE.dark, { heat: 2 })
        fx.light(D.set(at.x, 1.6, at.z), 0xff8a3a, 170, 0.22, 24)
        fx.shake(0.08, at)
      }
    }
    if (clock > z.t2 + 260) this.remove(v)
  }

  /** 光走過的地方還在燒 */
  private pool(v: Vis, z: Of<'pool'>, p: number, fadeIn: number, since: number, clock: number, dt: number) {
    const left = clamp((z.t2 - clock) / 500, 0, 1)
    const shape = v.shapes[0]
    shape.u.uProgress.value = p
    shape.u.uAlpha.value = fadeIn * left * 0.42
    if (since >= 0 && left > 0) {
      v.trail += dt
      while (v.trail > 0.085) {
        v.trail -= 0.085
        const a = Math.random() * 6.283
        const r = Math.sqrt(Math.random()) * z.r * 0.85
        this.vfx.sprite(LOOK.flame, z.x + Math.cos(a) * r, 0.02, z.z + Math.sin(a) * r, rand(-0.4, 0.4), rand(1.2, 2.6), rand(-0.4, 0.4), rand(0.8, 1.3) * left, rand(1.3, 2) * left, rand(0.45, 0.75), FIRE.hot, FIRE.mid)
      }
    }
    if (clock > z.t2) this.remove(v)
  }

  // ───────────────────────── 三星在天 ─────────────────────────

  private pillar(v: Vis, z: Of<'pillar'>, p: number, fadeIn: number, since: number, clock: number, dt: number, time: number, twins: Twins | null) {
    const { fx, vfx } = this
    const [circle, lane] = v.shapes
    const walk = Math.max(0, since - z.go) / 1000
    const x = z.x + z.vx * walk
    const zz = z.z + z.vz * walk
    // 走出場外：淡掉
    const edge = clamp((ARENA + 1.5 - Math.hypot(x, zz)) / 3, 0, 1)
    const out = clamp((z.t2 + 260 - clock) / 260, 0, 1) * edge
    const on = since >= 0
    circle.mesh.position.set(x, 0, zz)
    circle.u.uProgress.value = p
    circle.u.uFlash.value = on ? Math.max(0, 1 - since / 300) : 0
    circle.u.uAlpha.value = fadeIn * out
    lane.u.uAlpha.value = fadeIn * 0.55 * out * (on ? clamp(1 - walk / 1.2, 0, 1) : 1)
    const star = twins ? twins.partPos(PART.star + z.star, A) : A.set(x * 0.8, 24, zz * 0.7)
    const foot = B.set(x, 0, zz)
    const power = on ? clamp(since / 110, 0, 1) * out : 0
    v.beams[0].set(star, foot, on ? 0.5 + 1.1 * power : 0.07, on ? power * 0.8 : fadeIn * p * 0.6, time, fx.spill)
    const wall = v.meshes[0]
    wall.visible = on && out > 0
    wall.position.set(x, 0, zz)
    // 自己站在裡面的時候淡掉，看得到外面
    const inside = 0.3 + 0.7 * clamp(Math.hypot(fx.listener.x - x, fx.listener.z - zz) / z.r - 0.9, 0, 1)
    setAlpha(wall, power * 0.55 * inside, time)
    if (on && !v.fired) {
      v.fired = true
      const at = new Vector3(x, 0.3, zz)
      vfx.frost(at, z.r * 0.55, { ground: true, spikes: 8, hold: 0.5 })
      vfx.wave(at, z.r * 0.6, z.r * 2.6, 0.5, FROST, { height: 3.6 })
      fx.debris(at, 10, 9, { size: 1.1 })
      fx.shake(0.45, at)
      this.audio.boom(at, 1.7, 'storm')
      this.audio.crystal(at)
    }
    if (on && out > 0.05) {
      this.humming = Math.max(this.humming, 0.4 * power * nearness(fx, foot, 16))
      v.trail += dt
      while (v.trail > 0.03) {
        v.trail -= 0.03
        const a = Math.random() * 6.283
        const r = z.r * Math.sqrt(Math.random())
        fx.spark(x + Math.cos(a) * r, 0.1, zz + Math.sin(a) * r, 0, rand(5, 13), 0, 0xa8d8ff, rand(0.25, 0.5), rand(0.5, 0.9), 0, 0.3, 2)
        if (Math.random() < 0.35) vfx.sprite(LOOK.mist, x + Math.cos(a) * z.r, 0.4, zz + Math.sin(a) * z.r, Math.cos(a) * 3, rand(0.4, 1.2), Math.sin(a) * 3, 1, 2.2, rand(0.5, 0.9), STEAM.hot, STEAM.mid)
      }
      v.tick += dt
      if (v.tick > 0.24) {
        v.tick = 0
        vfx.decal('frost', x, zz, z.r * 1.15, 4, FROST.hot, FROST.mid)
        fx.light(C.set(x, 2, zz), 0x5ab0ff, 130, 0.3, 22)
      }
    }
    if (clock > z.t2 + 260 || (on && edge <= 0)) this.remove(v)
  }

  // ───────────────────────── 今夕何夕 ─────────────────────────

  private lampLit(v: Vis, z: Of<'lamp'>, p: number, fadeIn: number, since: number, clock: number, dt: number, time: number) {
    const { fx, vfx } = this
    const [dark, ring] = v.shapes
    dark.u.uProgress.value = p
    dark.u.uFlash.value = since >= 0 ? Math.max(0, 1 - since / 700) : 0
    dark.u.uAlpha.value = since >= 0 ? dark.u.uFlash.value : fadeIn * (0.45 + 0.55 * p)
    const hold = since < 0 ? fadeIn : Math.max(0, 1 - since / 1200)
    ring.u.uAlpha.value = hold * 1.5
    const inside = 0.25 + 0.75 * clamp((Math.hypot(fx.listener.x - z.x, fx.listener.z - z.z) / z.r - 0.9) / 0.5, 0, 1)
    setAlpha(v.meshes[0], hold * 0.7 * inside, time)
    setAlpha(v.meshes[1], hold * 0.5 * inside, time)
    // 四盞燈：先全部亮著，三盞一盞一盞熄掉，剩下的那一盞才是真的
    const stands = [[z.x, z.z], ...z.dark]
    this.lamps.forEach((lamp, i) => {
      const at = stands[i]
      lamp.visible = at !== undefined && hold > 0.02
      if (!at) return
      const grow = clamp((clock - z.t0 - i * 90) / 380, 0, 1)
      lamp.position.set(at[0], -((1 - grow) ** 2) * 4.6 - (since > 700 ? ((since - 700) / 500) * 4.6 : 0), at[1])
      const dies = z.t0 + 900 + i * 420
      const lit = i === 0 ? since < 900 : clock < dies
      if (lit && grow >= 1 && Math.random() < dt * 34) {
        const s = i === 0 ? 1 + 0.35 * p : 0.8
        vfx.sprite(LOOK.flame, at[0] + rand(-0.12, 0.12), LAMP_TOP - 0.55, at[1] + rand(-0.12, 0.12), rand(-0.2, 0.2), rand(1.2, 2.2), rand(-0.2, 0.2), 0.95 * s, 1.35 * s, rand(0.35, 0.55), LIGHT.hot, FIRE.mid)
        fx.spark(at[0], LAMP_TOP, at[1], rand(-0.6, 0.6), rand(1, 3), rand(-0.6, 0.6), 0xffc060, rand(0.15, 0.3), rand(0.7, 1.3), -0.4, 0.4, 2)
      }
      if (i > 0 && clock >= dies && clock - dt * 1000 < dies) {
        A.set(at[0], LAMP_TOP, at[1])
        vfx.smoke(A, 5, 0.9, DUST, 0.4, 1.6)
        fx.burst(A, 12, 0xffa040, { speed: 4, size: 0.2, life: 0.7, gravity: 5 })
        this.audio.whoosh(A, 0.5)
      }
    })
    if (since < 0) {
      v.tick += dt
      if (v.tick > 0.24) {
        v.tick = 0
        fx.light(C.set(z.x, LAMP_TOP + 0.4, z.z), 0xffa850, 130, 0.36, 24)
      }
      // 場上的光被兩尊吸走，越接近收攏吸得越快；燈下的光點往上飄
      v.trail += dt
      const every = 0.05 / (0.3 + p * 1.6)
      while (v.trail > every) {
        v.trail -= every
        const a = Math.random() * 6.283
        const r = rand(10, ARENA)
        const x = Math.cos(a) * r
        const zz = Math.sin(a) * r
        const life = rand(0.7, 1.1)
        const pal = x < 0 ? FIRE : FROST
        vfx.sprite(DRAWN, x, 0.3, zz, ((x < 0 ? -3.5 : 3.5) - x) / life, 17 / life, (-4 - zz) / life, 0.3, 0.1, life, pal.spark, pal.mid)
        const b = Math.random() * 6.283
        const q = Math.sqrt(Math.random()) * z.r
        if (Math.random() < 0.5) fx.spark(z.x + Math.cos(b) * q, 0.1, z.z + Math.sin(b) * q, 0, rand(1, 3), 0, AMBER, rand(0.15, 0.35), rand(0.9, 1.6), 0, 0.3, 2)
      }
      fx.rumble = Math.max(fx.rumble, p * p * 0.2)
    }
    if (since >= 0 && !v.fired) {
      v.fired = true
      this.tide(z)
    }
    if (since > 1250) this.remove(v)
  }

  /** 黑潮收攏：左半邊是火、右半邊是冰，只有燈下擋得住 */
  private tide(z: Of<'lamp'>) {
    const { fx, vfx, post, audio } = this
    const ground = new Vector3(0, 0.5, 0)
    vfx.wave(ground, 4, 64, 1.25, FIRE, { height: 11, alpha: 0.75 })
    vfx.later(0.16, () => vfx.wave(ground, 4, 58, 1.2, FROST, { height: 8, alpha: 0.75 }))
    for (const [x, pal] of [[-9, FIRE], [9, FROST]] as const) {
      vfx.pillar(A.set(x, 0, 0), { r0: 5, r1: 10, h0: 40, h1: 84, life: 1.6, pal, pow: 1.1, rag: 0.9, cut: 0.4, tile: [3, 1.5], scroll: [1.2, 2.4], top: 1.6, ends: [0, 0.6], alpha: 0.5 })
      vfx.decal('crack', x * 1.4, 0, 24, 12, pal.mid, pal.dark, { sides: 11, heat: 1.4 })
      vfx.sparks(A.set(x, 10, 0), 34, 30, pal, 0.32, 0.2)
    }
    fx.debris(ground, 46, 18, { size: 1.5 })
    fx.ring(A.set(0, 0.4, 0), 4, 70, 1.1, 0xffb080, { width: 0.2, glow: 4 })
    fx.ring(A.set(0, 0.5, 0), 2, 60, 1.5, 0x5ab0ff, { width: 0.4, glow: 3 })
    // 燈擋下來了：罩子亮一下
    A.set(z.x, 0.2, z.z)
    vfx.shock(A, { r0: z.r * 0.98, r1: z.r * 1.14, life: 0.8, pal: LIGHT, rim: 1.7, dome: true, tile: 6 })
    vfx.sparks(A.setY(2), 22, 12, LIGHT, 0.2, 0.6)
    post.ripple(ground, 90, 1.2, 1)
    post.jolt(0.9, 0.7, ground)
    post.impact(0xffffff)
    post.white(0.35)
    fx.shake(1)
    fx.freeze(0.13)
    fx.quake(0.9, 2)
    audio.nova()
    this.onNova?.()
  }

  // ───────────────────────── 伺服器說的事 ─────────────────────────

  /** 一顆星碎了 */
  star(at: Vector3) {
    const { fx, vfx } = this
    vfx.frost(at, 1.8, { ground: false, spikes: 9, hold: 0.12 })
    vfx.pop(at, 6, FROST, 0.36)
    fx.ring(at, 0.5, 8, 0.5, 0xbfe4ff, { face: true, width: 0.24, glow: 3.4 })
    fx.burst(at, 46, 0xd6eeff, { speed: 15, size: 0.3, life: 1, gravity: 7, drag: 1.4 })
    vfx.glints(at, 10, 4, FROST, 1.3)
    fx.light(at, 0x8ac8ff, 320, 0.45, 34)
    fx.shake(0.4)
    this.post.ripple(at, 16, 0.45, 0.6)
    this.audio.crystal(at)
    this.audio.shockwave(at, 0.7)
  }

  /** 破掌：迎著掌心衝進去，把祂震開 */
  parry(x: number, z: number, boss: Body) {
    const { fx, vfx, post } = this
    const at = new Vector3(x, 1.6, z)
    fx.flash(at, 13, 0xffffff, 0.09, 5)
    vfx.pop(at, 9, LIGHT, 0.4)
    vfx.shock(at, { r0: 1.5, r1: 7.5, life: 0.5, pal: LIGHT, rim: 1.6, tile: 5 })
    vfx.wave(at, 2, 17, 0.55, LIGHT, { height: 4 })
    fx.ring(at, 1, 13, 0.5, 0xffe0a0, { width: 0.26, glow: 4 })
    fx.ring(at, 0.6, 8, 0.42, 0xffffff, { face: true, width: 0.2, glow: 4 })
    fx.burst(at, 60, 0xffe0a0, { speed: 21, size: 0.36, life: 0.8, gravity: 8, drag: 1.4, up: 5 })
    vfx.sparks(at, 26, 20, LIGHT, 0.26, 0.6)
    // 掌心裂開：冰屑往回飛
    const palm = boss.handPos(0).distanceTo(at) < boss.handPos(1).distanceTo(at) ? boss.handPos(0) : boss.handPos(1)
    for (let i = 0; i < 18; i++) vfx.sprite(LOOK.shard, palm.x + rand(-1, 1), palm.y + rand(-0.5, 1), palm.z + rand(-1, 1), rand(-7, 7) - x * 0.3, rand(5, 14), rand(-7, 7) - z * 0.3, rand(0.4, 0.9), 0.15, rand(0.7, 1.2), FROST.hot, FROST.mid)
    boss.flash(1)
    boss.jolt(1.5, -x, -z)
    fx.light(at, 0xffd890, 460, 0.45, 44)
    fx.shake(0.7, at)
    fx.freeze(0.1)
    post.impact(0xffd890)
    post.jolt(0.5, 0.5, at)
    this.audio.parry(at)
  }

  /** 日尋干戈打到了彼此：火和冰撞在一起 */
  clash(x: number, z: number, boss: Body) {
    const { fx, vfx, post } = this
    const at = new Vector3(x, 3.2, z)
    vfx.blast(at, 5, FIRE, { ground: false, pillar: false })
    vfx.frost(at, 3.6, { ground: false, spikes: 18, hold: 0.5 })
    for (const [s, pal] of [[-1, FIRE], [1, FROST]] as const) {
      vfx.wave(at, 3, 26, 0.75 + s * 0.1, pal, { height: 6 })
      vfx.sparks(at, 30, 26, pal, 0.3, 0.4)
      fx.ring(at, 1, 20 + s * 3, 0.6, pal.hex, { face: true, width: 0.24, glow: 4 })
    }
    vfx.pillar(A.set(x, 0, z), { r0: 2.6, r1: 4.4, h0: 30, h1: 56, life: 1, pal: LIGHT, pow: 1.4, rag: 0.8, cut: 0.36, tile: [3, 1.5], scroll: [0.6, 3], top: 1.3, ends: [0, 0.6], alpha: 0.7 })
    boss.flash(1)
    fx.light(at, 0xffe8d0, 620, 0.6, 56)
    fx.shake(1)
    fx.freeze(0.18)
    fx.quake(0.8, 1.3)
    post.impact(0xffffff)
    post.white(0.3)
    post.jolt(0.85, 0.8, at)
    post.ripple(at, 60, 0.9, 1)
    this.audio.clash(at)
    this.onNova?.()
  }

  /** 黑潮收攏了：`all` 是大家都在燈下 */
  lamp(all: boolean) {
    if (all) this.audio.shockwave(null)
  }

  /** 時間到，眼睛沒有碎：同輝整個落下來 */
  dawn(boss: Body) {
    const { fx, vfx, post } = this
    const eye = boss.core
    vfx.blast(eye, 8, LIGHT, { ground: false, smoke: false, pillar: false })
    for (const pal of [LIGHT, FIRE, FROST]) vfx.wave(A.set(0, 0.4, 0), 4, 66, pal === LIGHT ? 1 : 1.3, pal, { height: 9, alpha: 0.7 })
    post.white(0.85)
    post.jolt(1, 0.9, eye)
    fx.shake(1)
    fx.quake(1, 2.4)
    this.audio.nova()
    this.onNova?.()
  }

  // ───────────────────────── 每一招自己的節奏 ─────────────────────────

  /** 每一格都叫：起手、撲下去的拖尾、換位、倒下 */
  stage(dt: number, time: number, s: BossInput, twins: Twins) {
    if (s.dead >= 0) {
      this.rest(s.dead, dt, twins)
      return
    }
    this.dead = -1
    if (!s.staggered) for (const atk of [s.atk, s.side]) if (atk) this.act(atk, s, dt, time, twins)
    for (const [id, a] of this.acts) {
      if (time - a.seen < 0.3) continue
      for (const r of a.ribbons) r.end()
      this.acts.delete(id)
    }
  }

  private act(atk: BossAttack, s: BossInput, dt: number, time: number, twins: Twins) {
    const { fx, vfx, audio } = this
    const t = (s.clock - atk.t0) / 1000 / atk.w
    let me = this.acts.get(atk.id)
    // 太晚才看到的（重新整理、剛連上）：前面的不補
    if (!me) this.acts.set(atk.id, (me = { t: t > 0.35 ? t : -1, seen: time, ribbons: [] }))
    const before = me.t
    me.t = t
    me.seen = time
    const beat = (x: number) => before < x && t >= x
    const during = (a: number, b: number) => t >= a && t < b
    const { shang, shen } = twins
    /** 手拖著一道光 */
    const streak = (on: boolean, spots: Vector3[], color: number, wide: number) => {
      if (on && me.ribbons.length === 0) for (let i = 0; i < spots.length; i++) me.ribbons.push(fx.trail(wide, color, 1.1, 0.26, 0.08))
      if (!on && me.ribbons.length) {
        for (const r of me.ribbons) r.end()
        me.ribbons = []
      }
      me.ribbons.forEach((r, i) => r.move(spots[i]))
    }
    /** 一秒灑 `n` 次 */
    const often = (n: number, run: () => void) => {
      if (Math.random() < dt * n) run()
      if (dt * n > 1 && Math.random() < dt * n - 1) run()
    }
    /** 四周的光往 `at` 聚過去 */
    const gather = (at: Vector3, pal: Palette, reach: number) => {
      const u = Math.random() * 2 - 1
      const a = Math.random() * 6.283
      const q = Math.sqrt(1 - u * u)
      const life = rand(0.3, 0.5)
      vfx.sprite(DRAWN, at.x + q * Math.cos(a) * reach, at.y + u * reach, at.z + q * Math.sin(a) * reach, (-q * Math.cos(a) * reach) / life, (-u * reach) / life, (-q * Math.sin(a) * reach) / life, 0.32, 0.1, life, pal.spark, pal.mid)
    }
    switch (atk.kind) {
      case 'rain':
        if (beat(0.05)) audio.charge(shang.head, 0.9)
        if (during(0, 0.95)) for (const h of shang.hands) often(34, () => gather(h, FIRE, 5))
        if (beat(0.95)) {
          for (const h of shang.hands) {
            vfx.pop(h, 4.5, FIRE, 0.32)
            fx.ring(h, 0.5, 6, 0.4, 0xffb04a, { face: true, width: 0.26, glow: 3 })
            vfx.sparks(h, 16, 18, FIRE, 0.26, 1.2)
          }
          fx.light(shang.head, 0xff8a3a, 260, 0.4, 40)
        }
        break
      case 'drag':
        if (beat(0.1)) audio.charge(twins.focus, 1.1)
        if (during(0.1, 1.25)) often(70, () => gather(twins.focus, FIRE, 7))
        break
      case 'fall': {
        const up = during(0.12, 0.8)
        const dive = during(1.3, 2)
        if (beat(0.15)) audio.launch(shang.waist)
        if (up || dive) {
          often(dive ? 90 : 45, () => {
            const from = Math.random() < 0.5 ? shang.waist : shang.heart
            vfx.sprite(LOOK.flame, from.x + rand(-1.4, 1.4), from.y + rand(-1, 1), from.z + rand(-1.4, 1.4), rand(-2, 2), dive ? rand(6, 14) : rand(-9, -4), rand(-2, 2), rand(1.4, 2.2), rand(0.6, 1), rand(0.35, 0.6), FIRE.hot, FIRE.mid)
            fx.spark(from.x + rand(-1.6, 1.6), from.y, from.z + rand(-1.6, 1.6), rand(-3, 3), dive ? rand(8, 18) : rand(-10, -3), rand(-3, 3), 0xffa84a, rand(0.3, 0.7), rand(0.4, 0.8), 0, 0.6, 2.2)
          })
        }
        if (beat(1.25)) audio.fall(shang.head, 0.75 * atk.w)
        streak(during(1.25, 2), shang.hands, 0xffa03a, 1.7)
        break
      }
      case 'palms':
        streak(t > 0.2 && t < (atk.t1 - atk.t0) / 1000 / atk.w - 1.1, shen.hands, 0x5ab0ff, 1.1)
        often(20, () => {
          const h = shen.hands[Math.random() < 0.5 ? 0 : 1]
          vfx.sprite(LOOK.mist, h.x + rand(-1, 1), h.y + rand(-1, 1), h.z + rand(-1, 1), 0, rand(-1, 0.4), 0, 0.9, 1.8, rand(0.4, 0.8), STEAM.hot, STEAM.mid)
        })
        break
      case 'ridges':
        if (beat(0.05)) audio.charge(shen.head, 0.8)
        streak(during(0.55, 1.05), shen.hands, 0x5ab0ff, 1.4)
        if (beat(0.95)) {
          for (const h of shen.hands) {
            A.set(h.x, 0.3, h.z)
            vfx.frost(A, 1.7, { ground: true, spikes: 6, hold: 1 })
            fx.debris(A, 10, 10, { size: 1.3 })
          }
          fx.shake(0.6, shen.heart)
          fx.quake(0.4, 1.2, shen.heart)
          audio.slam(shen.heart, 6)
        }
        if (during(1, 2.1))
          often(40, () => {
            const a = atk.yaw + rand(-1.1, 1.1)
            const r = rand(8, 30)
            fx.spark(Math.sin(a) * r, 0.1, Math.cos(a) * r, rand(-0.5, 0.5), rand(1, 4), rand(-0.5, 0.5), 0x9fd4ff, rand(0.15, 0.35), rand(0.4, 0.8), 1, 0.4, 2)
          })
        break
      case 'blade': {
        const h = twins.handPos(atk.hand === 1 ? 1 : 0)
        if (during(0.1, 0.6)) often(50, () => gather(h, FROST, 4.5))
        if (beat(0.5)) audio.charge(h, 0.5)
        if (beat(1.1)) {
          const long = twins.sword.long
          for (let i = 0; i < 7; i++) {
            A.copy(h).addScaledVector(twins.sword.way, (i / 6) * long)
            vfx.glints(A, 1, 0.4, FROST, 1.2)
            vfx.sparks(A, 3, 8, FROST, 0.2, 0.2)
          }
          fx.ring(h, 0.5, 7, 0.45, 0x9fd4ff, { face: true, width: 0.22, glow: 3 })
          fx.light(h, 0x6ab8ff, 260, 0.4, 36)
          audio.sword(h, true)
        }
        if (during(1.1, 4.7)) often(26, () => {
          A.copy(h).addScaledVector(twins.sword.way, rand(1, twins.sword.long))
          fx.spark(A.x, A.y, A.z, rand(-1, 1), rand(-2, 0.5), rand(-1, 1), 0xbfe4ff, rand(0.15, 0.35), rand(0.3, 0.6), 2, 0.6, 2)
        })
        if (beat(3.62)) audio.whoosh(h, 0.34)
        break
      }
      case 'stars':
        if (beat(0.42)) {
          for (const p of shen.stars) {
            vfx.pop(p, 3, FROST, 0.3)
            fx.ring(p, 0.3, 4, 0.35, 0xbfe4ff, { face: true, width: 0.24, glow: 3 })
          }
          audio.shine(shen.head)
        }
        if (beat(1.35)) for (const p of twins.stars) fx.ring(p, 1, 9, 0.5, 0x9fd4ff, { face: true, width: 0.18, glow: 3 })
        if (beat(2.55)) audio.whoosh(shen.hands[0], 0.4)
        break
      case 'swap':
        this.swap(beat, during, often, twins)
        break
      case 'clash': {
        if (beat(0.5)) audio.lock()
        if (during(0.4, 2.9)) for (const st of [shang, shen]) often(10, () => gather(st.hands[st === shang ? 0 : 1], st === shang ? FIRE : FROST, 4))
        // 撲過去的時候手拖著光
        streak(during(3.75, 4.5), [shang.hands[1], shen.hands[0]], 0xffd0a0, 1.6)
        if (beat(3.78)) audio.launch(shang.heart)
        break
      }
      case 'night':
        if (beat(0.1)) audio.howl()
        if (beat(1.5)) audio.shockwave(shang.head, 0.7)
        if (beat(7.4)) audio.implode()
        break
      case 'dawn': {
        const eye = twins.eye.mesh.position
        const span = s.twins?.dawn
        const k = span ? clamp((s.clock - span[0]) / (span[1] - span[0]), 0, 1) : 0
        // 要瞄的眼睛在正中間：圍著祂們的冰晶先碎掉
        if (beat(0.05)) vfx.thaw(17, 0.45)
        if (beat(0.75)) {
          vfx.pop(eye, 9, LIGHT, 0.5)
          fx.ring(eye, 1, 16, 0.7, 0xffe0c0, { face: true, width: 0.2, glow: 4 })
          this.post.ripple(eye, 40, 0.8, 0.8)
          fx.light(eye, 0xffe0c0, 420, 0.6, 50)
          audio.shockwave(eye)
          audio.howl(0.1)
          audio.howl(0.2, true)
        }
        // 兩邊的火和冰一直往眼睛裡流；時間越少流得越快，心跳也越快
        if (t > 0.8) {
          often(40 + 90 * k, () => gather(eye, Math.random() < 0.5 ? FIRE : FROST, rand(7, 15)))
          often(24, () => {
            const a = Math.random() * 6.283
            const r = rand(6, ARENA)
            const x = Math.cos(a) * r
            fx.spark(x, 0.1, Math.sin(a) * r, 0, rand(2, 6), 0, x < 0 ? 0xff9a4a : 0x7ac0ff, rand(0.2, 0.4), rand(0.8, 1.5), 0, 0.3, 2)
          })
          fx.rumble = Math.max(fx.rumble, 0.06 + 0.22 * k * k)
          const step = 1.25 - 0.95 * k
          if (Math.floor(t / step) !== Math.floor(before / step)) {
            fx.ring(eye, 2, 9 + 7 * k, 0.5, 0xffe0c8, { face: true, width: 0.2, glow: 1.4 + 2.4 * k })
            audio.pulse(k)
          }
        }
        break
      }
    }
  }

  /** 此起彼落：商的胸口被打穿、摔在井邊；參撐著站起來，吼一聲把人推開 */
  private swap(beat: (x: number) => boolean, during: (a: number, b: number) => boolean, often: (n: number, run: () => void) => void, twins: Twins) {
    const { fx, vfx, post, audio } = this
    const { shang, shen } = twins
    if (beat(0.46)) {
      vfx.blast(shang.heart, 3.4, FIRE, { ground: false, pillar: false })
      fx.ring(shang.heart, 1, 15, 0.6, 0xffb060, { face: true, width: 0.22, glow: 4 })
      vfx.sparks(shang.heart, 40, 24, FIRE, 0.3, 0.5)
      fx.shake(0.8)
      fx.freeze(0.12)
      post.impact(0xff7a3a)
      post.jolt(0.6, 0.6, shang.heart)
      audio.stagger()
    }
    if (during(0.46, 2.2)) {
      often(60, () => {
        vfx.sprite(LOOK.flame, shang.heart.x + rand(-0.8, 0.8), shang.heart.y + rand(-0.8, 0.8), shang.heart.z + rand(-0.8, 0.8), rand(-2, 2), rand(2, 7), rand(-2, 2), rand(1, 1.7), rand(0.6, 1), rand(0.35, 0.6), FIRE.hot, FIRE.mid)
        fx.spark(shang.heart.x, shang.heart.y, shang.heart.z, rand(-6, 6), rand(-2, 8), rand(-6, 6), 0xffa84a, rand(0.3, 0.6), rand(0.5, 1), 8, 0.8, 2.2)
      })
    }
    if (beat(1.75)) audio.fall(shang.head, 0.55)
    if (beat(2.33)) {
      const at = new Vector3(shang.heart.x, 0.3, shang.heart.z)
      const len = Math.hypot(at.x, at.z) || 1
      at.x *= (LYING.far + 1) / len
      at.z *= (LYING.far + 1) / len
      this.crash(at, 6, FIRE, nearness(fx, at, 24))
    }
    if (during(1.3, 3.6))
      often(34, () => {
        const a = Math.random() * 6.283
        vfx.sprite(LOOK.mist, Math.cos(a) * 8, 0.6, Math.sin(a) * 8, Math.cos(a) * 3, rand(1, 3), Math.sin(a) * 3, 1.4, 3.2, rand(0.7, 1.2), STEAM.hot, STEAM.mid)
      })
    if (beat(1.95)) {
      for (const h of shen.hands) vfx.frost(A.set(h.x, 0.3, h.z), 1.5, { ground: true, spikes: 6, hold: 1.2 })
      fx.shake(0.4)
      audio.crystal(shen.heart)
    }
    if (beat(3.2)) {
      // 冰從井裡竄上來，托著參升起來
      vfx.pillar(A.set(0, 0, 0), { r0: 5, r1: 8, h0: 14, h1: 40, life: 1.2, pal: FROST, pow: 1.1, rag: 0.9, cut: 0.4, tile: [3, 1.5], scroll: [0.8, 2.8], top: 1.4, ends: [0, 0.6], alpha: 0.6 })
      vfx.spikeRing(ICE, 0, 0, 9.4, 26, 4, 0.8, { wave: 0.3, hold: 1.4, lean: 0.8 })
    }
    if (beat(3.7)) {
      audio.howl(0, true)
      vfx.wave(A.set(0, 0.3, 0), 6, 52, 1.1, FROST, { height: 7, alpha: 0.7 })
      for (let i = 0; i < 3; i++) vfx.later(i * 0.16, () => fx.ring(shen.head, 2, 24, 0.55, 0x9fd4ff, { face: true, width: 0.2, glow: 3 }))
      vfx.sparks(shen.heart, 40, 26, FROST, 0.3, 0.4)
      fx.shake(0.9)
      fx.quake(0.6, 1.1)
      post.ripple(shen.head, 60, 0.9, 0.9)
      post.jolt(0.6, 0.5, shen.head)
    }
  }

  /** 癱瘓：天上那一尊撐不住了（最終階段是兩尊一起） */
  broken(twins: Twins, phase: number) {
    const { fx, vfx, post } = this
    const core = twins.core
    const sides = [[twins.shang.heart, FIRE], [twins.shen.heart, FROST]] as const
    for (const [at, pal] of phase >= 3 ? sides : [sides[phase === 2 ? 1 : 0]]) {
      vfx.pop(at, 11, pal, 0.45)
      vfx.sparks(at, 34, 22, pal, 0.3, 0.4)
      vfx.glints(at, 8, 5, pal, 1.4)
      fx.ring(at, 2, 18, 0.6, pal.hex, { face: true, width: 0.24, glow: 3.6 })
      for (let i = 0; i < 5; i++) fx.bolt(at, twins.randomPoint(A), pal.hex, { width: 0.13, life: 0.4, jag: 1.1, fork: 1, glow: 3.4 })
    }
    vfx.blast(core, 5, LIGHT, { ground: false, smoke: false, pillar: false })
    fx.debris(core, 34, 15, { color: phase === 2 ? 0x2a3050 : 0xc8bcb0, size: 1.5 })
    vfx.wave(A.set(0, 0.4, 0), 3, 36, 0.9, LIGHT, { height: 6, alpha: 0.7 })
    vfx.dust(A.set(0, 0.3, 0), 6, 10)
    post.ripple(core, 44, 0.85, 1)
    post.jolt(0.7, 0.5, core)
    if (!post.impact(0xffe9a8)) post.white(0.45)
    fx.shake(0.8)
    fx.freeze(0.5, 0.2)
    fx.quake(0.5, 1.3)
    twins.jolt(1.4, 0.3, 1)
  }

  /** 開場：閉著眼睛、手快碰到 → 睜開眼 → 被扯開，參摔到井邊、商升到正中間。`lay` 是參摔下去的方向 */
  wake(dt: number, clock: number, twins: Twins, lay: number) {
    const { fx, vfx, post, audio } = this
    const { shang, shen } = twins
    const before = this.woke ?? clock
    this.woke = clock
    const beat = (x: number) => before < x && clock >= x
    const mid = C.addVectors(shang.head, shen.head).multiplyScalar(0.5)
    if (clock < -3450) {
      // 睡著的時候只有井裡的光，兩邊的火星和雪慢慢往上飄
      if (Math.random() < dt * 26) {
        const s = Math.random() < 0.5 ? -1 : 1
        const pal = s < 0 ? FIRE : FROST
        vfx.sprite(MOTE, s * rand(0.5, 9), rand(0.2, 4), rand(-6, 6), rand(-0.3, 0.3), rand(1, 2.4), rand(-0.3, 0.3), rand(0.16, 0.3), 0.06, rand(1.6, 2.6), pal.hot, pal.mid)
      }
    }
    if (beat(-4050)) {
      audio.stir()
      for (const [st, color] of [[shang, 0xffb060], [shen, 0x7ac4ff]] as const) fx.light(D.copy(st.head).addScaledVector(st.front, 3), color, 90, 1, 18)
    }
    if (clock > -4000 && clock < -3450 && Math.random() < dt * 60) {
      const s = Math.random() < 0.5 ? shang : shen
      const pal = s === shang ? FIRE : FROST
      D.lerpVectors(s.heart, mid, rand(0.4, 1))
      vfx.sprite(MOTE, D.x, D.y + rand(-1, 1), D.z + 1, (mid.x - D.x) * 2, rand(-0.5, 1), 0, rand(0.2, 0.36), 0.08, 0.5, pal.hot, pal.mid)
    }
    if (beat(-3450)) {
      // 就差那麼一點：中間炸開，兩尊被扯向兩邊
      vfx.pop(mid, 13, LIGHT, 0.42)
      for (const [s, pal] of [[-1, FIRE], [1, FROST]] as const) {
        vfx.sparks(D.set(mid.x + s * 1.5, mid.y, mid.z), 34, 26, pal, 0.3, 0.3)
        fx.ring(mid, 1, 22 + s * 3, 0.65, pal.hex, { face: true, width: 0.2, glow: 4 })
      }
      vfx.wave(D.set(0, 0.3, 0), 4, 44, 1, LIGHT, { height: 6, alpha: 0.6 })
      fx.light(mid, 0xffe8d0, 420, 0.5, 46)
      fx.shake(0.8)
      fx.quake(0.5, 1.2)
      post.ripple(mid, 46, 0.8, 1)
      if (!post.impact(0xffffff)) post.white(0.4)
      audio.clash(null)
    }
    if (beat(-2450)) this.chill(new Vector3(Math.sin(lay) * LYING.far, 0.3, Math.cos(lay) * LYING.far), 5, 0.4, false)
    if (beat(-1050 + 260)) {
      vfx.wave(D.set(0, 0.3, 0), 5, 46, 1, FIRE, { height: 6, alpha: 0.65 })
      vfx.sparks(shang.heart, 34, 22, FIRE, 0.26, 0.4)
      vfx.dust(D.set(0, 0.3, 0), 7, 12)
      post.ripple(shang.head, 60, 1, 0.9)
      post.jolt(0.5, 0.45, shang.head)
      fx.shake(0.6)
      fx.quake(0.45, 1.2)
    }
  }

  /** 打贏：眼睛碎掉、額頭靠著額頭，一起化成光升上去 */
  private rest(dead: number, dt: number, twins: Twins) {
    const { fx, vfx, post, audio } = this
    // 打完了才進來看的人：前面的不補
    const before = this.dead < 0 && dead > 0.4 ? dead : this.dead
    this.dead = dead
    const beat = (x: number) => before < x && dead >= x
    const { shang, shen } = twins
    if (beat(0)) {
      const eye = twins.eye.mesh.position
      vfx.pop(eye, 13, LIGHT, 0.5)
      vfx.shock(eye, { r0: 2, r1: 15, life: 0.7, pal: LIGHT, rim: 1.6, tile: 5 })
      for (const pal of [FIRE, FROST]) vfx.sparks(eye, 60, 30, pal, 0.34, 0.2)
      fx.ring(eye, 2, 34, 0.9, 0xffe8d0, { face: true, width: 0.2, glow: 4 })
      vfx.wave(A.set(0, 0.3, 0), 5, 50, 1.1, LIGHT, { height: 6 })
      fx.light(eye, 0xffe8d0, 640, 0.7, 60)
      fx.shake(1)
      post.white(0.5)
      post.impact(0xffffff)
      post.ripple(eye, 70, 1, 1)
      audio.shatterEye()
    }
    if (beat(1.05)) audio.reunion()
    if (dead > TWINS_FADE[0] - 0.5 && dead < TWINS_FADE[1] + 0.6) {
      // 花瓣和星星往上飄
      const n = dt * 150
      for (let i = 0; i < n || (i < 1 && Math.random() < n); i++) {
        const st = Math.random() < 0.5 ? shang : shen
        const pal = st === shang ? FIRE : FROST
        A.lerpVectors(st.waist, st.head, rand(-0.6, 1.05))
        const a = Math.random() * 6.283
        const r = rand(0.4, 2.6)
        vfx.sprite(Math.random() < 0.4 ? LOOK.petal : MOTE, A.x + Math.cos(a) * r, A.y, A.z + Math.sin(a) * r, Math.cos(a) * rand(0.4, 2.4), rand(2, 7), Math.sin(a) * rand(0.4, 2.4), rand(0.3, 0.6), 0.1, rand(1.4, 2.6), pal.hot, pal.mid)
      }
    }
  }

  dispose() {
    this.clear()
    this.kit.dispose()
    this.walls.dispose()
    for (const l of this.lamps) l.removeFromParent()
    this.lampGeometry.dispose()
  }
}
