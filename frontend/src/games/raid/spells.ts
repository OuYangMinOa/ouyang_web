// 玩家的法術：飛出去的彈（炎彈、冰稜、冰槍、光矢）、瞬間命中的電弧、持續照著準星的光束（焚天）。
// 每個人的瀏覽器都畫所有人的法術，但只有施法的人自己的那一份會判定打中（回報給伺服器），別人的只是畫面。
import { AdditiveBlending, Color, Mesh, MeshBasicMaterial, OctahedronGeometry, SphereGeometry, Sprite, SpriteMaterial, Vector3, type Scene } from 'three'
import type { RaidAudio } from './audio'
import type { Boss } from './boss'
import { Beam, rand, type Fx } from './fx'
import { BEAM_EVERY } from './spec'
import type { Adds } from './zones'

export type ShotKind = 'fire' | 'fireBig' | 'shard' | 'lance' | 'arrow'

const SHOTS: Record<ShotKind, { r: number; color: number; glow: number; scale: [number, number, number]; halo: number; boom: number; trail: number }> = {
  fire: { r: 0.3, color: 0xff6a1f, glow: 3.4, scale: [0.3, 0.3, 0.3], halo: 2.4, boom: 1.1, trail: 0xff8a30 },
  fireBig: { r: 0.6, color: 0xff7a22, glow: 4, scale: [0.62, 0.62, 0.62], halo: 5, boom: 2.5, trail: 0xffa040 },
  shard: { r: 0.22, color: 0x7fe0ff, glow: 3, scale: [0.11, 0.11, 0.62], halo: 1.3, boom: 0.6, trail: 0xbff4ff },
  lance: { r: 0.45, color: 0x7fe0ff, glow: 3.4, scale: [0.3, 0.3, 2.3], halo: 3.4, boom: 2.2, trail: 0xdffaff },
  arrow: { r: 0.25, color: 0xffe08a, glow: 3.2, scale: [0.11, 0.11, 0.85], halo: 1.8, boom: 0.8, trail: 0xfff3c0 },
}

type Shot = {
  kind: ShotKind
  mesh: Mesh
  pos: Vector3
  vel: Vector3
  life: number
  id: number
  local: boolean
  trail: number
}

type Channel = {
  seat: number
  id: number
  local: boolean
  left: number
  next: number
  beam: Beam
  pulse: number
}

/** 找目標用的：boss、星屑、每個座位法杖的位置和瞄準的方向 */
export type Targets = {
  boss: () => Boss | null
  adds: Adds
  tip: (seat: number, out: Vector3) => Vector3 | null
  aim: (seat: number, out: Vector3) => Vector3 | null
}

const FORWARD = new Vector3(0, 0, 1)
const a = new Vector3()
const b = new Vector3()
const hitA = new Vector3()
const hitB = new Vector3()
const dir = new Vector3()

export class Spells {
  /** 自己的法術打中了：`part` 是 boss 的部位、`add` 是星屑的 id（其中一個是 null） */
  onHit: ((id: number, part: number | null, add: number | null) => void) | null = null
  private readonly scene: Scene
  private readonly fx: Fx
  private readonly audio: RaidAudio
  private readonly targets: Targets
  private readonly shots: Shot[] = []
  private readonly free: Record<ShotKind, Mesh[]> = { fire: [], fireBig: [], shard: [], lance: [], arrow: [] }
  private readonly channels: Channel[] = []
  private readonly sphere = new SphereGeometry(1, 12, 8)
  private readonly gem = new OctahedronGeometry(1, 0)
  private readonly materials = new Map<ShotKind, MeshBasicMaterial>()
  private readonly halos = new Map<ShotKind, SpriteMaterial>()

  constructor(scene: Scene, fx: Fx, audio: RaidAudio, targets: Targets) {
    this.scene = scene
    this.fx = fx
    this.audio = audio
    this.targets = targets
    for (const kind of Object.keys(SHOTS) as ShotKind[]) {
      const s = SHOTS[kind]
      this.materials.set(kind, new MeshBasicMaterial({ color: new Color(s.color).lerp(new Color(0xffffff), 0.35).multiplyScalar(s.glow) }))
      this.halos.set(kind, new SpriteMaterial({ map: fx.texture, color: new Color(s.color).multiplyScalar(1.6), blending: AdditiveBlending, transparent: true, depthWrite: false }))
    }
  }

  /** 找線段 a→b 上最先碰到的：回傳 [boss 的部位或 -1, 星屑的 id 或 -1]，碰到的點寫進 `hitA` */
  private probe(from: Vector3, to: Vector3, r: number): [number, number] {
    const boss = this.targets.boss()
    const add = this.targets.adds.sweep(from, to, r, hitA)
    const part = boss ? boss.sweep(from, to, r, hitB) : -1
    if (add >= 0 && (part < 0 || this.targets.adds.hitT <= (boss?.hitT ?? Infinity))) return [-1, add]
    if (part >= 0) {
      hitA.copy(hitB)
      return [part, -1]
    }
    return [-1, -1]
  }

  private report(local: boolean, id: number, part: number, add: number) {
    if (part >= 0) this.targets.boss()?.flash(0.35)
    if (local) this.onHit?.(id, part >= 0 ? part : null, add >= 0 ? add : null)
  }

  /** 射出一發；`speed` 是公尺／秒，`local` 是自己放的（要判定打中） */
  shoot(kind: ShotKind, origin: Vector3, direction: Vector3, speed: number, id: number, local: boolean) {
    const s = SHOTS[kind]
    let mesh = this.free[kind].pop()
    if (!mesh) {
      mesh = new Mesh(kind === 'fire' || kind === 'fireBig' ? this.sphere : this.gem, this.materials.get(kind))
      mesh.scale.set(...s.scale)
      const halo = new Sprite(this.halos.get(kind))
      // 光暈的大小不要跟著彈體被拉長
      halo.scale.set(s.halo / s.scale[0], s.halo / s.scale[1], 1)
      mesh.add(halo)
    }
    mesh.position.copy(origin)
    mesh.quaternion.setFromUnitVectors(FORWARD, direction)
    mesh.visible = true
    this.scene.add(mesh)
    this.shots.push({ kind, mesh, pos: origin.clone(), vel: direction.clone().multiplyScalar(speed), life: 2.2, id, local, trail: 0 })
    this.fx.flash(origin, s.halo * 0.9, s.color, 0.12, 2.6)
  }

  /** 電弧：瞬間打到準星對著的地方 */
  zap(origin: Vector3, direction: Vector3, id: number, local: boolean) {
    const end = a.copy(origin).addScaledVector(direction, 70)
    // 往下打的話停在地面
    if (direction.y < -0.01) {
      const t = -origin.y / direction.y
      if (t < 70) end.copy(origin).addScaledVector(direction, t)
    }
    const [part, add] = this.probe(origin, end, 0.3)
    const hit = part >= 0 || add >= 0
    if (hit) end.copy(hitA)
    this.fx.bolt(origin, end, 0xb9a0ff, { width: 0.085, life: 0.16, jag: 0.6, fork: 1, glow: 3.6 })
    this.fx.flash(origin, 1.4, 0xb9a0ff, 0.1, 2.4)
    this.fx.flash(end, hit ? 2.4 : 1.2, 0xfff07a, 0.14, 2.6)
    this.fx.burst(end, hit ? 9 : 4, 0xfff07a, { speed: 7, size: 0.2, life: 0.3, gravity: 6 })
    if (hit) {
      this.fx.light(end, 0xb9a0ff, 60, 0.12, 14)
      this.report(local, id, part, add)
    }
  }

  /** 焚天：`seconds` 秒內法杖一直射出光束，照著那個人瞄準的方向 */
  channel(seat: number, id: number, local: boolean, seconds: number) {
    this.stop(seat)
    const beam = new Beam(0xff5a1a, 2.2)
    this.scene.add(beam.group)
    this.channels.push({ seat, id, local, left: seconds, next: 0.12, beam, pulse: 0 })
  }

  /** 停掉這個人的光束（倒下了） */
  stop(seat: number) {
    for (let i = this.channels.length - 1; i >= 0; i--) {
      if (this.channels[i].seat !== seat) continue
      this.channels[i].beam.dispose()
      this.channels.splice(i, 1)
    }
  }

  /** 有沒有人正在放光束（自己的話鏡頭會微微震動） */
  channeling(seat: number): boolean {
    return this.channels.some((c) => c.seat === seat)
  }

  clear() {
    for (const s of this.shots) {
      s.mesh.removeFromParent()
      this.free[s.kind].push(s.mesh)
    }
    this.shots.length = 0
    for (const c of this.channels) c.beam.dispose()
    this.channels.length = 0
  }

  update(dt: number, time: number) {
    const fx = this.fx
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i]
      const spec = SHOTS[s.kind]
      a.copy(s.pos)
      b.copy(s.pos).addScaledVector(s.vel, dt)
      const [part, add] = this.probe(a, b, spec.r)
      const hit = part >= 0 || add >= 0
      s.life -= dt
      const ground = !hit && b.y <= 0.08
      if (hit || ground || s.life <= 0 || b.lengthSq() > 110 * 110) {
        const at = hit ? hitA : b
        if (ground) at.y = 0.1
        if (hit || ground) this.impact(s.kind, at)
        if (hit) this.report(s.local, s.id, part, add)
        s.mesh.removeFromParent()
        this.free[s.kind].push(s.mesh)
        this.shots.splice(i, 1)
        continue
      }
      s.pos.copy(b)
      s.mesh.position.copy(b)
      if (s.kind === 'fire' || s.kind === 'fireBig') s.mesh.rotation.z += dt * 9
      // 尾巴
      s.trail += dt
      const every = s.kind === 'shard' ? 0.03 : 0.014
      while (s.trail > every) {
        s.trail -= every
        const k = spec.r * 1.3
        fx.spark(b.x + rand(-k, k), b.y + rand(-k, k), b.z + rand(-k, k), s.vel.x * 0.06, s.vel.y * 0.06 + rand(0, 0.8), s.vel.z * 0.06, spec.trail, spec.r * rand(1.2, 2.6), rand(0.18, 0.4), 0, 2, 1.8)
      }
    }

    for (let i = this.channels.length - 1; i >= 0; i--) {
      const c = this.channels[i]
      c.left -= dt
      const tip = this.targets.tip(c.seat, a)
      const aim = tip ? this.targets.aim(c.seat, dir) : null
      if (c.left <= 0 || !tip || !aim) {
        c.beam.dispose()
        this.channels.splice(i, 1)
        continue
      }
      const end = b.copy(tip).addScaledVector(aim, 64)
      if (aim.y < -0.01) {
        const t = -tip.y / aim.y
        if (t < 64) end.copy(tip).addScaledVector(aim, t)
      }
      const [part, add] = this.probe(tip, end, 0.5)
      const hit = part >= 0 || add >= 0
      if (hit) end.copy(hitA)
      const power = Math.min(1, (3.2 - c.left) / 0.2, c.left / 0.25)
      c.beam.set(tip, end, 0.55, Math.max(0, power), time)
      for (let n = 0; n < 3; n++) {
        fx.spark(end.x + rand(-0.6, 0.6), end.y + rand(-0.6, 0.6), end.z + rand(-0.6, 0.6), rand(-6, 6), rand(0, 9), rand(-6, 6), Math.random() < 0.4 ? 0xffd070 : 0xff5a1a, rand(0.3, 0.8), rand(0.25, 0.6), 8, 1.5, 2.2)
      }
      c.pulse += dt
      if (c.pulse > 0.09) {
        c.pulse = 0
        fx.light(end, 0xff6a20, 150, 0.14, 26)
        fx.flash(end, 3.4, 0xff7a2a, 0.14, 2.4)
        if (c.local) fx.shake(0.06)
      }
      c.next -= dt
      if (c.next <= 0) {
        c.next += BEAM_EVERY
        if (hit) this.report(c.local, c.id, part, add)
      }
    }
  }

  private impact(kind: ShotKind, at: Vector3) {
    const fx = this.fx
    const s = SHOTS[kind]
    const d = at.distanceTo(fx.listener)
    switch (kind) {
      case 'fire':
        fx.explode(at, s.color, s.boom, { sparks: 14 })
        break
      case 'fireBig':
        fx.explode(at, s.color, s.boom, { sparks: 40, smoke: true, shake: 0.22 })
        this.audio.boom(d, 1.3)
        break
      case 'shard':
        fx.flash(at, 1.6, s.color, 0.14, 2.6)
        fx.burst(at, 7, 0xdffaff, { speed: 7, size: 0.18, life: 0.35, gravity: 8 })
        break
      case 'lance':
        fx.explode(at, s.color, s.boom, { sparks: 34, shake: 0.2 })
        fx.burst(at, 20, 0xffffff, { speed: 11, size: 0.26, life: 0.7, gravity: 12, drag: 1.2 })
        fx.burst(at, 8, 0xcfeeff, { speed: 3, size: 1.6, life: 1, grow: 1.5, smoke: true })
        this.audio.boom(d, 1.2)
        break
      case 'arrow':
        fx.flash(at, 2.2, s.color, 0.16, 2.8)
        fx.burst(at, 10, 0xfff3c0, { speed: 6, size: 0.2, life: 0.5, up: 2 })
        fx.ring(at, 0.3, 1.6, 0.25, s.color, { face: true })
        break
    }
  }

  dispose() {
    this.clear()
    this.sphere.dispose()
    this.gem.dispose()
    for (const m of this.materials.values()) m.dispose()
    for (const m of this.halos.values()) m.dispose()
  }
}
