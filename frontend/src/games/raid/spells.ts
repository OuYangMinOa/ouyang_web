// 玩家的法術：飛出去的彈（炎彈、冰稜、冰槍、光矢）、瞬間命中的電弧、持續照著準星的光束（焚天）。
// 每個人的瀏覽器都畫所有人的法術，但只有施法的人自己的那一份會判定打中（回報給伺服器），別人的只是畫面。
//
// 每一種彈都有自己的樣子：炎彈是一顆拖著火舌的火球（蓄滿的是一顆彗星）、冰稜和冰槍是切面會反光的冰晶、
// 光矢後面拉著一道光。飛的時候後面有拖尾（fx.ts 的光帶），打中時的爆炸在 vfx.ts。
import { AdditiveBlending, Color, Group, Mesh, MeshBasicMaterial, OctahedronGeometry, ShaderMaterial, SphereGeometry, Sprite, SpriteMaterial, Vector3, type Material, type Scene } from 'three'
import type { RaidAudio } from './audio'
import type { Boss } from './boss'
import { Beam, rand, type Fx, type Trail } from './fx'
import type { Post } from './post'
import { BEAM_EVERY } from './spec'
import { FIRE, FROST, ICE, LIGHT, LOOK, SMOKE, STEAM, STORM, type Vfx } from './vfx'
import type { Adds } from './zones'

export type ShotKind = 'fire' | 'fireBig' | 'shard' | 'lance' | 'arrow'

/** 判定的半徑、光暈的大小和顏色、拖尾（寬度、顏色、亮度、留多久） */
const SHOTS: Record<ShotKind, { r: number; halo: number; color: number; trail: [number, number, number, number] }> = {
  fire: { r: 0.3, halo: 2.6, color: 0xff6a1f, trail: [0.6, 0xff7a22, 2.6, 0.2] },
  fireBig: { r: 0.6, halo: 6, color: 0xff7a22, trail: [1.7, 0xff8a2a, 2.8, 0.34] },
  shard: { r: 0.22, halo: 2, color: 0x58d0ff, trail: [0.5, 0x58d0ff, 2.6, 0.22] },
  lance: { r: 0.45, halo: 3.6, color: 0x7fe0ff, trail: [1.1, 0xa8ecff, 2.6, 0.3] },
  arrow: { r: 0.25, halo: 2.6, color: 0xffc83a, trail: [0.62, 0xffc83a, 2.8, 0.28] },
}

type Shot = {
  kind: ShotKind
  node: Group
  pos: Vector3
  vel: Vector3
  dir: Vector3
  life: number
  id: number
  local: boolean
  ribbon: Trail
  /** 幾種東西各自多久噴一次的計時 */
  a: number
  b: number
  c: number
  spin: number
}

type Channel = {
  seat: number
  id: number
  local: boolean
  left: number
  total: number
  next: number
  beam: Beam
  fresh: boolean
  pulse: number
  ring: number
  sigil: number
  puff: number
  ball: number
  scorch: number
  seed: number
  readonly last: Vector3
}

/** 找目標用的：boss、星屑、每個座位法杖的位置和瞄準的方向 */
export type Targets = {
  boss: () => Boss | null
  adds: Adds
  tip: (seat: number, out: Vector3) => Vector3 | null
  aim: (seat: number, out: Vector3) => Vector3 | null
}

const gemVertex = /* glsl */ `
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    vN = normalize( normalMatrix * normal );
    vec4 mv = modelViewMatrix * vec4( position, 1.0 );
    vV = normalize( -mv.xyz );
    gl_Position = projectionMatrix * mv;
  }
`
const gemFragment = /* glsl */ `
  uniform vec3 uDeep;
  uniform vec3 uTint;
  uniform vec3 uRim;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    vec3 n = normalize( vN );
    float f = pow( clamp( 1.0 - abs( dot( n, normalize( vV ) ) ), 0.0, 1.0 ), 2.0 );
    float facet = 0.5 + 0.5 * dot( n, normalize( vec3( 0.35, 0.8, 0.5 ) ) );
    gl_FragColor = vec4( mix( uDeep, uTint, facet * facet ) + uRim * f, 1.0 );
  }
`

const FORWARD = new Vector3(0, 0, 1)
const UP = new Vector3(0, 1, 0)
const a = new Vector3()
const b = new Vector3()
const c = new Vector3()
const hitA = new Vector3()
const hitB = new Vector3()
const dir = new Vector3()
const side = new Vector3()

export class Spells {
  /** 自己的法術打中了：`part` 是 boss 的部位、`add` 是星屑的 id（其中一個是 null） */
  onHit: ((id: number, part: number | null, add: number | null) => void) | null = null
  private readonly scene: Scene
  private readonly fx: Fx
  private readonly vfx: Vfx
  private readonly post: Post
  private readonly audio: RaidAudio
  private readonly targets: Targets
  private readonly shots: Shot[] = []
  private readonly free: Record<ShotKind, Group[]> = { fire: [], fireBig: [], shard: [], lance: [], arrow: [] }
  private readonly channels: Channel[] = []
  private readonly sphere = new SphereGeometry(1, 20, 14)
  private readonly gem = new OctahedronGeometry(1, 0)
  private readonly materials: Material[] = []
  private readonly fireShell: ShaderMaterial
  private readonly fireWisp: ShaderMaterial
  private readonly fireCore: MeshBasicMaterial
  private readonly ice: ShaderMaterial
  private readonly gold: MeshBasicMaterial
  private readonly halos = new Map<ShotKind, SpriteMaterial>()

  constructor(scene: Scene, fx: Fx, vfx: Vfx, post: Post, audio: RaidAudio, targets: Targets) {
    this.scene = scene
    this.fx = fx
    this.vfx = vfx
    this.post = post
    this.audio = audio
    this.targets = targets
    this.fireShell = vfx.orb(FIRE, { tile: 2, rise: 2.6, bump: 0.5, dissolve: 0.2 })
    this.fireWisp = vfx.orb(FIRE, { tile: 3, rise: 3.4, bump: 0.9, dissolve: 0.5, occlude: 0.8 })
    this.fireCore = new MeshBasicMaterial({ color: new Color(2.6, 1.9, 0.7) })
    this.ice = new ShaderMaterial({
      vertexShader: gemVertex,
      fragmentShader: gemFragment,
      uniforms: {
        uDeep: { value: new Color(0x0a48c8).multiplyScalar(0.9) },
        uTint: { value: new Color(0x2aa8ff).multiplyScalar(1.3) },
        uRim: { value: new Color(0xb8eeff).multiplyScalar(1.6) },
      },
    })
    this.gold = new MeshBasicMaterial({ color: new Color(2.6, 1.9, 0.6) })
    this.materials.push(this.fireCore, this.ice, this.gold)
    for (const kind of Object.keys(SHOTS) as ShotKind[]) {
      const material = new SpriteMaterial({ map: fx.texture, color: new Color(SHOTS[kind].color).multiplyScalar(0.7), blending: AdditiveBlending, transparent: true, depthWrite: false })
      this.halos.set(kind, material)
      this.materials.push(material)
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

  /** 一發彈的樣子：整個朝 +z 飛 */
  private build(kind: ShotKind): Group {
    const node = new Group()
    const part = (geometry: SphereGeometry | OctahedronGeometry, material: Material, x: number, y: number, z: number, back = 0) => {
      const mesh = new Mesh(geometry, material)
      mesh.scale.set(x, y, z)
      mesh.position.z = -back
      node.add(mesh)
      return mesh
    }
    if (kind === 'fire' || kind === 'fireBig') {
      const k = kind === 'fire' ? 1 : 2.15
      // 火焰的紋路沿著球自己的 +y 流：把 +y 轉到後面，火就往後燒；整顆往後拉長成一滴
      part(this.sphere, this.fireShell, 0.46 * k, 0.95 * k, 0.46 * k, 0.32 * k).rotation.x = -Math.PI / 2
      if (kind === 'fireBig') part(this.sphere, this.fireWisp, 0.72 * k, 1.5 * k, 0.72 * k, 0.75 * k).rotation.x = -Math.PI / 2
      part(this.sphere, this.fireCore, 0.2 * k, 0.2 * k, 0.24 * k)
    } else if (kind === 'shard') {
      // 冰稜：一根尖的，後面兩片小的像箭羽
      part(this.gem, this.ice, 0.2, 0.2, 1.3)
      part(this.gem, this.ice, 0.42, 0.1, 0.4, 0.7)
      part(this.gem, this.ice, 0.1, 0.42, 0.4, 0.7)
    } else if (kind === 'lance') {
      part(this.gem, this.ice, 0.42, 0.42, 3.3)
      part(this.gem, this.ice, 0.62, 0.62, 0.7, 1.6)
    } else {
      part(this.gem, this.gold, 0.15, 0.15, 1.9)
      part(this.gem, this.gold, 0.4, 0.4, 0.4, -0.9)
      part(this.gem, this.gold, 0.5, 0.07, 0.3, 0.9)
      part(this.gem, this.gold, 0.07, 0.5, 0.3, 0.9)
    }
    const halo = new Sprite(this.halos.get(kind))
    halo.scale.set(SHOTS[kind].halo, SHOTS[kind].halo, 1)
    node.add(halo)
    return node
  }

  /** 射出一發；`speed` 是公尺／秒，`local` 是自己放的（要判定打中） */
  shoot(kind: ShotKind, origin: Vector3, direction: Vector3, speed: number, id: number, local: boolean) {
    const s = SHOTS[kind]
    const fx = this.fx
    const vfx = this.vfx
    const node = this.free[kind].pop() ?? this.build(kind)
    node.position.copy(origin)
    node.quaternion.setFromUnitVectors(FORWARD, direction)
    this.scene.add(node)
    const ribbon = fx.trail(s.trail[0], s.trail[1], s.trail[2], s.trail[3], 1)
    ribbon.move(origin)
    this.shots.push({ kind, node, pos: origin.clone(), vel: direction.clone().multiplyScalar(speed), dir: direction.clone(), life: 2.2, id, local, ribbon, a: 0, b: 0, c: 0, spin: Math.random() * 6.283 })

    // 出手的那一下
    fx.flash(origin, s.halo * 0.6, s.color, 0.1, 2.8)
    switch (kind) {
      case 'fire':
        fx.ring(origin, 0.2, 1.2, 0.18, s.color, { normal: direction, width: 0.3, glow: 2.6 })
        vfx.sparks(origin, 4, 8, FIRE, 0.16, 0)
        break
      case 'fireBig':
        vfx.sprite(LOOK.burst, origin.x, origin.y, origin.z, 0, 0, 0, 2.4, 4.6, 0.22, FIRE.hot, FIRE.mid)
        fx.ring(origin, 0.4, 3.4, 0.3, s.color, { normal: direction, width: 0.3, glow: 3 })
        vfx.flames(origin, 9, 1, FIRE, 0.3, 5, 0)
        vfx.sparks(origin, 14, 13, FIRE, 0.22, 0.1)
        fx.light(origin, s.color, 150, 0.25, 18)
        if (local) fx.recoil(0.4, 0.32)
        break
      case 'shard':
        fx.ring(origin, 0.15, 1.3, 0.18, s.color, { normal: direction, width: 0.3, glow: 2.6 })
        vfx.sprite(LOOK.flare, origin.x, origin.y, origin.z, 0, 0, 0, 1.3, 2, 0.14, FROST.hot, FROST.mid)
        for (let i = 0; i < 3; i++) vfx.sprite(LOOK.shard, origin.x, origin.y, origin.z, direction.x * 6 + rand(-3, 3), direction.y * 6 + rand(-1, 4), direction.z * 6 + rand(-3, 3), rand(0.12, 0.2), 0.05, rand(0.3, 0.5), FROST.hot, FROST.mid)
        break
      case 'lance':
        // 出手：一圈斜斜的寒氣、一圈往外刺的冰芒，碎冰往後噴（順著槍的方向排的圓圈從背後看是同心圓，像泡泡）
        fx.ring(origin, 0.3, 3, 0.28, s.color, { face: true, width: 0.34, glow: 2.8 })
        vfx.pop(origin, 2.6, FROST, 0.22)
        vfx.sprite(LOOK.flare, origin.x, origin.y, origin.z, 0, 0, 0, 2.6, 4, 0.2, FROST.hot, FROST.mid)
        vfx.smoke(origin, 4, 0.8, STEAM, 0.4, 0.6, 0, LOOK.mist)
        for (let i = 0; i < 10; i++) vfx.sprite(LOOK.shard, origin.x, origin.y, origin.z, -direction.x * 5 + rand(-6, 6), rand(0, 7), -direction.z * 5 + rand(-6, 6), rand(0.16, 0.32), 0.06, rand(0.4, 0.8), FROST.hot, FROST.mid)
        fx.light(origin, s.color, 110, 0.25, 16)
        if (local) fx.recoil(0.32, 0.26)
        break
      case 'arrow':
        fx.ring(origin, 0.15, 1.5, 0.2, s.color, { normal: direction, width: 0.3, glow: 2.8 })
        vfx.sprite(LOOK.flare, origin.x, origin.y, origin.z, 0, 0, 0, 2, 3.2, 0.18, LIGHT.hot, LIGHT.mid)
        vfx.sparks(origin, 4, 7, LIGHT, 0.16, 0.2)
        break
    }
  }

  /** 電弧：瞬間打到準星對著的地方 */
  zap(origin: Vector3, direction: Vector3, id: number, local: boolean) {
    const fx = this.fx
    const vfx = this.vfx
    const end = a.copy(origin).addScaledVector(direction, 70)
    // 往下打的話停在地面
    if (direction.y < -0.01) {
      const t = -origin.y / direction.y
      if (t < 70) end.copy(origin).addScaledVector(direction, t)
    }
    const [part, add] = this.probe(origin, end, 0.3)
    const hit = part >= 0 || add >= 0
    if (hit) end.copy(hitA)
    fx.bolt(origin, end, 0xa888ff, { width: 0.11, life: 0.2, jag: 0.75, fork: 2, glow: 3.6 })
    fx.bolt(origin, end, 0xffffff, { width: 0.045, life: 0.1, jag: 0.4, glow: 4 })
    fx.flash(origin, 1.6, 0xb9a0ff, 0.1, 2.6)
    vfx.sprite(LOOK.zap, origin.x, origin.y, origin.z, 0, 0, 0, 1.3, 2.1, 0.14, STORM.hot, STORM.mid)
    fx.flash(end, hit ? 3 : 1.4, 0xfff07a, 0.14, 2.8)
    vfx.sprite(LOOK.zap, end.x, end.y, end.z, 0, 0, 0, hit ? 2.4 : 1.2, hit ? 4.2 : 2, 0.2, STORM.hot, STORM.mid)
    if (hit) vfx.sprite(LOOK.burst, end.x, end.y, end.z, 0, 0, 0, 1.6, 3.4, 0.18, STORM.hot, STORM.mid)
    vfx.sparks(end, hit ? 7 : 3, 10, STORM, 0.16, 0.2)
    fx.burst(end, hit ? 8 : 4, 0xfff07a, { speed: 7, size: 0.2, life: 0.3, gravity: 6 })
    if (hit) {
      fx.ring(end, 0.2, 1.8, 0.22, 0xb9a0ff, { face: true, width: 0.3, glow: 2.6 })
      fx.light(end, 0xb9a0ff, 70, 0.12, 14)
      this.report(local, id, part, add)
    } else if (end.y < 0.2) {
      vfx.decal('crack', end.x, end.z, 0.9, 3, STORM.mid, STORM.dark, { sides: 4, heat: 1 })
    }
  }

  /** 焚天：`seconds` 秒內法杖一直射出光束，照著那個人瞄準的方向 */
  channel(seat: number, id: number, local: boolean, seconds: number) {
    this.stop(seat)
    const beam = new Beam(0xff4a00, 2.4, true)
    this.scene.add(beam.group)
    this.channels.push({ seat, id, local, left: seconds, total: seconds, next: 0.12, beam, fresh: true, pulse: 0, ring: 0, sigil: 0, puff: 0, ball: 0, scorch: 0, seed: Math.random() * 10, last: new Vector3(0, -99, 0) })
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

  private retire(s: Shot) {
    s.ribbon.end()
    s.node.removeFromParent()
    this.free[s.kind].push(s.node)
  }

  clear() {
    for (const s of this.shots) this.retire(s)
    this.shots.length = 0
    for (const c of this.channels) c.beam.dispose()
    this.channels.length = 0
  }

  update(dt: number, time: number) {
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
        if (hit || ground) {
          s.ribbon.move(at)
          this.impact(s, at, ground)
        }
        if (hit) this.report(s.local, s.id, part, add)
        this.retire(s)
        this.shots.splice(i, 1)
        continue
      }
      s.pos.copy(b)
      s.node.position.copy(b)
      s.ribbon.move(b)
      this.wake(s, dt)
    }
    for (let i = this.channels.length - 1; i >= 0; i--) this.beam(this.channels[i], i, dt, time)
  }

  /** 飛的時候後面留下的東西 */
  private wake(s: Shot, dt: number) {
    const fx = this.fx
    const vfx = this.vfx
    const p = s.pos
    const v = s.vel
    s.a += dt
    s.b += dt
    s.c += dt
    switch (s.kind) {
      case 'fire':
        while (s.a > 0.018) {
          s.a -= 0.018
          vfx.sprite(LOOK.flame, p.x + rand(-0.12, 0.12) - s.dir.x * 0.3, p.y + rand(-0.25, 0) - s.dir.y * 0.3, p.z + rand(-0.12, 0.12) - s.dir.z * 0.3, v.x * 0.1 + rand(-1, 1), v.y * 0.1 + rand(0, 1.5), v.z * 0.1 + rand(-1, 1), rand(0.4, 0.6), 0.2, rand(0.18, 0.32), FIRE.hot, FIRE.mid)
        }
        if (s.b > 0.03) {
          s.b = 0
          fx.spark(p.x + rand(-0.2, 0.2), p.y + rand(-0.2, 0.2), p.z + rand(-0.2, 0.2), rand(-1.5, 1.5), rand(0, 2), rand(-1.5, 1.5), 0xffc46b, rand(0.14, 0.3), rand(0.3, 0.6), 4, 1, 2.4)
        }
        break
      case 'fireBig': {
        while (s.a > 0.012) {
          s.a -= 0.012
          const back = rand(0.4, 1.4)
          vfx.sprite(LOOK.flame, p.x + rand(-0.4, 0.4) - s.dir.x * back, p.y + rand(-0.7, 0) - s.dir.y * back, p.z + rand(-0.4, 0.4) - s.dir.z * back, v.x * 0.12 + rand(-2, 2), v.y * 0.12 + rand(0, 3), v.z * 0.12 + rand(-2, 2), rand(1.1, 1.7), 0.6, rand(0.28, 0.5), FIRE.hot, FIRE.mid)
        }
        if (s.b > 0.055) {
          s.b = 0
          vfx.sprite(LOOK.smoke, p.x - s.dir.x * 1.6, p.y - s.dir.y * 1.6, p.z - s.dir.z * 1.6, rand(-0.6, 0.6), rand(0.4, 1.2), rand(-0.6, 0.6), 0.8, 2, rand(0.8, 1.2), SMOKE.hot, SMOKE.dark)
        }
        // 繞著飛的兩顆火星
        s.spin += dt * 20
        side.crossVectors(s.dir, UP)
        if (side.lengthSq() < 1e-4) side.set(1, 0, 0)
        side.normalize()
        c.crossVectors(side, s.dir)
        for (let k = 0; k < 2; k++) {
          const ang = s.spin + k * Math.PI
          const cx = Math.cos(ang) * 1.05
          const sy = Math.sin(ang) * 1.05
          fx.spark(p.x + side.x * cx + c.x * sy, p.y + side.y * cx + c.y * sy, p.z + side.z * cx + c.z * sy, v.x * 0.3, v.y * 0.3, v.z * 0.3, 0xffd070, 0.34, 0.3, 0, 2, 2.8)
        }
        while (s.c > 0.02) {
          s.c -= 0.02
          vfx.sprite(LOOK.streak, p.x, p.y, p.z, v.x * 0.2 + rand(-5, 5), v.y * 0.2 + rand(-2, 6), v.z * 0.2 + rand(-5, 5), 0.2, 0.06, rand(0.3, 0.6), FIRE.spark, FIRE.mid)
        }
        break
      }
      case 'shard':
        // 後面拖著一串冰屑和一點寒氣
        while (s.a > 0.016) {
          s.a -= 0.016
          vfx.sprite(LOOK.shard, p.x + rand(-0.12, 0.12), p.y + rand(-0.12, 0.12), p.z + rand(-0.12, 0.12), v.x * 0.08 + rand(-1.2, 1.2), v.y * 0.08 + rand(-0.6, 1.4), v.z * 0.08 + rand(-1.2, 1.2), rand(0.1, 0.18), 0.04, rand(0.25, 0.45), FROST.hot, FROST.mid)
        }
        if (s.b > 0.04) {
          s.b = 0
          vfx.sprite(LOOK.mist, p.x - s.dir.x * 0.5, p.y - s.dir.y * 0.5, p.z - s.dir.z * 0.5, v.x * 0.04, v.y * 0.04, v.z * 0.04, 0.4, 0.9, rand(0.25, 0.4), STEAM.hot, FROST.mid)
          vfx.sprite(LOOK.flare, p.x, p.y, p.z, 0, 0, 0, 0.7, 0.25, 0.14, FROST.hot, FROST.mid)
        }
        break
      case 'lance':
        if (s.a > 0.045) {
          // 沿路甩出去的冰芒（一圈圈套在槍上的光環從背後看是同心圓，像泡泡）
          s.a = 0
          vfx.sprite(LOOK.burst, p.x, p.y, p.z, 0, 0, 0, 1.1, 2.6, 0.2, FROST.hot, FROST.mid)
        }
        while (s.b > 0.02) {
          s.b -= 0.02
          vfx.sprite(LOOK.mist, p.x + rand(-0.3, 0.3) - s.dir.x, p.y + rand(-0.3, 0.3) - s.dir.y, p.z + rand(-0.3, 0.3) - s.dir.z, v.x * 0.05, v.y * 0.05, v.z * 0.05, 0.8, 1.7, rand(0.35, 0.6), STEAM.hot, FROST.mid)
          vfx.sprite(LOOK.shard, p.x + rand(-0.4, 0.4), p.y + rand(-0.4, 0.4), p.z + rand(-0.4, 0.4), v.x * 0.15 + rand(-2, 2), v.y * 0.15 + rand(-1, 3), v.z * 0.15 + rand(-2, 2), rand(0.12, 0.26), 0.06, rand(0.4, 0.7), FROST.hot, FROST.mid)
        }
        break
      case 'arrow':
        // 光矢：一路撒星芒和羽毛
        while (s.a > 0.02) {
          s.a -= 0.02
          vfx.sprite(LOOK.flare, p.x + rand(-0.2, 0.2), p.y + rand(-0.2, 0.2), p.z + rand(-0.2, 0.2), 0, 0, 0, rand(0.5, 0.9), 0.2, rand(0.16, 0.28), LIGHT.hot, LIGHT.mid)
          fx.spark(p.x + rand(-0.15, 0.15), p.y + rand(-0.15, 0.15), p.z + rand(-0.15, 0.15), rand(-0.8, 0.8), rand(0, 1.4), rand(-0.8, 0.8), 0xffe08a, rand(0.14, 0.26), rand(0.3, 0.55), 0, 1, 2.4)
        }
        if (s.b > 0.07) {
          s.b = 0
          vfx.sprite(LOOK.petal, p.x, p.y, p.z, rand(-1, 1), rand(0.2, 1.6), rand(-1, 1), rand(0.2, 0.32), 0.1, rand(0.5, 0.8), LIGHT.hot, LIGHT.mid)
        }
        break
    }
  }

  /** 焚天的光束：每一格照著瞄準的方向重畫，打到的地方不停炸開 */
  private beam(ch: Channel, index: number, dt: number, time: number) {
    const fx = this.fx
    const vfx = this.vfx
    ch.left -= dt
    const tip = this.targets.tip(ch.seat, a)
    const aim = tip ? this.targets.aim(ch.seat, dir) : null
    if (ch.left <= 0 || !tip || !aim) {
      if (tip) {
        fx.flash(tip, 5, 0xff8a3a, 0.3, 3)
        fx.ring(tip, 0.4, 3, 0.35, 0xff8a3a, { face: true, width: 0.3, glow: 2.6 })
      }
      ch.beam.dispose()
      this.channels.splice(index, 1)
      return
    }
    const end = b.copy(tip).addScaledVector(aim, 64)
    if (aim.y < -0.01) {
      const t = -tip.y / aim.y
      if (t < 64) end.copy(tip).addScaledVector(aim, t)
    }
    const [part, add] = this.probe(tip, end, 0.5)
    const hit = part >= 0 || add >= 0
    if (hit) end.copy(hitA)
    const length = tip.distanceTo(end)
    const power = Math.max(0, Math.min(1, (ch.total - ch.left) / 0.18, ch.left / 0.25))
    ch.beam.set(tip, end, 1 * (0.4 + 0.6 * power) * (1 + 0.07 * Math.sin(time * 46)), power, time)

    if (ch.fresh) {
      // 開火的那一下
      ch.fresh = false
      vfx.sprite(LOOK.burst, tip.x, tip.y, tip.z, 0, 0, 0, 3, 6, 0.26, FIRE.hot, FIRE.mid)
      fx.ring(tip, 0.4, 4.4, 0.4, 0xff8a3a, { normal: aim, width: 0.3, glow: 3 })
      vfx.sparks(tip, 16, 14, FIRE, 0.22, 0.2)
      fx.light(tip, 0xff6a20, 220, 0.4, 24)
      if (ch.local) {
        fx.recoil(0.55, 0.5)
        this.post.jolt(0.32, 0.3)
      }
    }
    if (ch.local) fx.rumble = Math.max(fx.rumble, 0.2 * power)

    // 法杖前面：一圈一圈往前推的光環、兩個轉動的法陣
    ch.ring += dt
    if (ch.ring > 0.075) {
      ch.ring = 0
      fx.ring(c.copy(tip).addScaledVector(aim, 0.5), 0.3, 2.1, 0.26, 0xff8a3a, { normal: aim, width: 0.3, glow: 2.6 })
      vfx.sprite(LOOK.flare, tip.x, tip.y, tip.z, 0, 0, 0, 3.4, 2.4, 0.14, FIRE.hot, FIRE.mid)
      // 沿著光束往前衝的火星
      for (let k = 0; k < 3; k++) {
        const t = Math.random() * length * 0.6
        vfx.sprite(LOOK.streak, tip.x + aim.x * t + rand(-0.6, 0.6), tip.y + aim.y * t + rand(-0.6, 0.6), tip.z + aim.z * t + rand(-0.6, 0.6), aim.x * 46, aim.y * 46, aim.z * 46, 0.22, 0.1, 0.3, FIRE.spark, FIRE.mid)
      }
    }
    ch.sigil -= dt
    if (ch.sigil <= 0) {
      ch.sigil = 0.22
      vfx.sigil(c.copy(tip).addScaledVector(aim, 1.3), aim, 1.5, 0.4, FIRE, { sides: 5, spin: 3, seed: ch.seed, phase: time * 3, pop: false, reveal: 0.01, alpha: power })
      vfx.sigil(c.copy(tip).addScaledVector(aim, 0.55), aim, 2.4, 0.4, FIRE, { sides: 3, spin: -2, seed: ch.seed + 1, phase: -time * 2, pop: false, reveal: 0.01, alpha: power * 0.7 })
    }

    // 打到的地方：火舌和火花不停往外噴，每隔一下炸一顆小火球
    const ground = !hit && end.y < 0.3
    ch.pulse += dt
    if (ch.pulse > 0.05) {
      ch.pulse = 0
      for (let k = 0; k < 2; k++) {
        vfx.sprite(LOOK.flame, end.x + rand(-0.7, 0.7), end.y + rand(-0.5, 0.3), end.z + rand(-0.7, 0.7), rand(-4, 4), rand(1, 6), rand(-4, 4), rand(1.1, 1.8), rand(1.8, 2.6), rand(0.3, 0.5), FIRE.hot, FIRE.mid)
        vfx.sprite(LOOK.streak, end.x, end.y, end.z, rand(-14, 14) - aim.x * 6, rand(2, 16), rand(-14, 14) - aim.z * 6, 0.24, 0.08, rand(0.35, 0.7), FIRE.spark, FIRE.mid)
      }
      fx.spark(end.x + rand(-0.6, 0.6), end.y + rand(-0.6, 0.6), end.z + rand(-0.6, 0.6), rand(-6, 6), rand(0, 9), rand(-6, 6), Math.random() < 0.4 ? 0xffd070 : 0xff5a1a, rand(0.3, 0.8), rand(0.25, 0.6), 8, 1.5, 2.2)
    }
    ch.ball += dt
    if (ch.ball > 0.11) {
      ch.ball = 0
      fx.light(end, 0xff6a20, 170, 0.16, 28)
      fx.flash(end, 3.4, 0xff7a2a, 0.14, 2.4)
      vfx.shock(end, { r0: 0.6, r1: rand(2, 3.1), life: 0.34, pal: FIRE, fill: 1, d0: 0.15, d1: 1.25, bump: 0.6, ease: 3.5 })
      if (ch.local) fx.shake(0.07)
    }
    ch.puff += dt
    if (ch.puff > 0.3) {
      ch.puff = 0
      fx.ring(ground ? c.set(end.x, 0.15, end.z) : end, 0.5, 4, 0.35, 0xff8a3a, { face: !ground, width: 0.24, glow: 2.4 })
      vfx.smoke(end, 2, 1.1, SMOKE, 0.5, 2.2)
    }
    ch.scorch -= dt
    if (ground && (ch.scorch <= 0 || Math.hypot(end.x - ch.last.x, end.z - ch.last.z) > 1.7)) {
      ch.scorch = 0.5
      ch.last.copy(end)
      vfx.decal('scorch', end.x, end.z, 2, 5.5, FIRE.mid, FIRE.dark, { heat: 1.3 })
    }

    ch.next -= dt
    if (ch.next <= 0) {
      ch.next += BEAM_EVERY
      if (hit) this.report(ch.local, ch.id, part, add)
    }
  }

  private impact(s: Shot, at: Vector3, ground: boolean) {
    const fx = this.fx
    const vfx = this.vfx
    const d = at.distanceTo(fx.listener)
    switch (s.kind) {
      case 'fire':
        vfx.blast(at, 1.25, FIRE, { ground, smoke: false })
        break
      case 'fireBig':
        vfx.blast(at, 3.8, FIRE, { ground, pillar: ground, shake: 0.55 })
        vfx.flames(at, 14, 1.6, FIRE, 1.4, 9, ground ? 0.6 : 0)
        this.audio.boom(d, 1.3)
        if (s.local) {
          this.post.jolt(0.34, 0.24, at)
          fx.freeze(0.05)
        }
        break
      case 'shard': {
        // 一小叢冰晶插在打到的地方，馬上碎掉
        fx.flash(at, 2.2, 0x58d0ff, 0.14, 2.8)
        vfx.sprite(LOOK.burst, at.x, at.y, at.z, 0, 0, 0, 1.8, 3.6, 0.2, FROST.hot, FROST.mid)
        fx.ring(at, 0.2, 2.2, 0.24, 0x8fe2ff, { face: true, width: 0.3, glow: 2.6 })
        for (let i = 0; i < 5; i++) {
          if (ground) c.set(rand(-0.6, 0.6), 1, rand(-0.6, 0.6)).normalize()
          else c.set(-s.dir.x * 0.7 + rand(-0.8, 0.8), -s.dir.y * 0.7 + rand(-0.2, 1.1), -s.dir.z * 0.7 + rand(-0.8, 0.8)).normalize()
          vfx.spike(ICE, at, c, i === 0 ? 1.9 : rand(0.9, 1.5), rand(0.2, 0.3), 0, 0.06, rand(0.3, 0.5))
        }
        for (let i = 0; i < 7; i++) vfx.sprite(LOOK.shard, at.x, at.y, at.z, rand(-6, 6), rand(0, 7), rand(-6, 6), rand(0.14, 0.26), 0.05, rand(0.4, 0.7), FROST.hot, FROST.mid)
        vfx.sprite(LOOK.mist, at.x, at.y, at.z, 0, 0.6, 0, 0.9, 2, 0.5, STEAM.hot, FROST.mid)
        fx.burst(at, 9, 0xdffaff, { speed: 8, size: 0.18, life: 0.35, gravity: 8 })
        fx.light(at, 0x58d0ff, 60, 0.16, 12)
        break
      }
      case 'lance':
        if (ground) c.copy(UP)
        else c.set(-s.dir.x * 0.5, 0.9, -s.dir.z * 0.5).normalize()
        vfx.frost(at, 3.8, { normal: c, ground, spikes: 18, hold: 1.6, shake: 0.5 })
        fx.debris(at, 12, 10, { color: 0xcfeeff, size: 0.9 })
        if (ground) fx.ring(at, 0.6, 8, 0.4, 0x8fe0ff, { width: 0.2, glow: 3 })
        this.audio.boom(d, 1.2)
        if (s.local) {
          this.post.jolt(0.3, 0.22, at)
          fx.freeze(0.05)
        }
        break
      case 'arrow':
        // 光矢打中：一個十字的光（一直一橫兩道細光）、一圈光環、星芒和羽毛
        fx.flash(at, 2.4, 0xffc83a, 0.16, 3)
        vfx.sprite(LOOK.burst, at.x, at.y, at.z, 0, 0, 0, 2, 4.2, 0.22, LIGHT.hot, LIGHT.mid)
        vfx.pillar(c.set(at.x, at.y - 2.6, at.z), { r0: 0.1, r1: 0.3, h0: 5.2, h1: 6.4, life: 0.28, pal: LIGHT, pow: 2.2, rag: 0.2, ends: [0.5, 0.5], fadeIn: 0.03, fadePow: 1.6, alpha: 0.8 })
        fx.ring(at, 0.3, 2.8, 0.28, 0xffc83a, { face: true, width: 0.3, glow: 2.8 })
        vfx.sparks(at, 10, 10, LIGHT, 0.18, 0.3)
        fx.burst(at, 10, 0xfff3c0, { speed: 7, size: 0.2, life: 0.5, up: 2 })
        for (let i = 0; i < 4; i++) vfx.sprite(LOOK.petal, at.x, at.y, at.z, rand(-3, 3), rand(1, 5), rand(-3, 3), rand(0.25, 0.4), 0.15, rand(0.6, 1), LIGHT.hot, LIGHT.mid)
        fx.light(at, 0xffc83a, 60, 0.16, 12)
        break
    }
  }

  dispose() {
    this.clear()
    this.sphere.dispose()
    this.gem.dispose()
    this.vfx.release(this.fireShell)
    this.vfx.release(this.fireWisp)
    for (const m of this.materials) m.dispose()
  }
}
