// 玩家的法術：飛出去的彈（爆炎彈、冰河槍、貫星冰槍、聖光槍）、瞬間命中的落雷、持續照著準星的光束（焚天）。
// 每個人的瀏覽器都畫所有人的法術，但只有施法的人自己的那一份會判定打中（回報給伺服器），別人的只是畫面。
//
// 每一招都是大招的份量，連按住連發的那一招也是：爆炎彈是一顆拖著火舌的彗星、打中炸出一根火柱；
// 冰河槍打中竄出一叢冰晶，貫星冰槍炸出一座冰山；落雷是天上劈下來的一道粗雷；聖光槍打中降下一道光柱。
// 飛的時候後面有拖尾（fx.ts 的光帶），打中時的爆炸在 vfx.ts。
import { AdditiveBlending, Color, Group, Mesh, OctahedronGeometry, ShaderMaterial, SphereGeometry, Sprite, SpriteMaterial, Vector3, type Material, type Scene } from 'three'
import type { RaidAudio } from './audio'
import type { Boss } from './boss'
import { Beam, rand, type Fx, type Trail } from './fx'
import type { Post } from './post'
import { BEAM_EVERY, BEAM_REACH, ZAP_REACH } from './spec'
import { FIRE, FROST, ICE, LIGHT, LOOK, SMOKE, STEAM, STORM, type Palette, type Vfx } from './vfx'
import type { Adds } from './zones'

export type ShotKind = 'fire' | 'lance' | 'glacier' | 'spear'

/** 判定的半徑、光暈的大小和顏色、拖尾（寬度、顏色、亮度、留多久） */
const SHOTS: Record<ShotKind, { r: number; halo: number; color: number; trail: [number, number, number, number] }> = {
  fire: { r: 0.7, halo: 7, color: 0xff7a22, trail: [2, 0xff8a2a, 2.8, 0.36] },
  lance: { r: 0.45, halo: 3.6, color: 0x7fe0ff, trail: [1.1, 0xa8ecff, 2.6, 0.3] },
  glacier: { r: 0.9, halo: 8, color: 0x7fe0ff, trail: [2.6, 0xa8ecff, 2.8, 0.46] },
  spear: { r: 0.4, halo: 4.4, color: 0xffc83a, trail: [1.2, 0xffc83a, 2.8, 0.34] },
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
  /** 跟著彈的那一團光暈（每一發自己一份：貼著鏡頭飛過去時要各自收掉） */
  halo: SpriteMaterial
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
  /** 光束最後照到哪（收尾的那一炸用） */
  readonly end: Vector3
  /** 最後照到的是不是地面 */
  ground: boolean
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
  varying float vDepth;
  void main() {
    vN = normalize( normalMatrix * normal );
    vec4 mv = modelViewMatrix * vec4( position, 1.0 );
    vV = normalize( -mv.xyz );
    vDepth = length( mv.xyz );
    gl_Position = projectionMatrix * mv;
  }
`
// 貼著鏡頭飛過去的彈（隊友從背後射過來的）用網點透過去、暗下來：一根十幾公尺長又很亮的冰槍擦過鏡頭的那幾格，整個畫面會是白的。
// 自己放的一離開法杖就在鏡頭前面六公尺多，不受影響
const nearFade = /* glsl */ `
    float keep = smoothstep( 1.5, 6.0, vDepth );
    if ( keep < fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) ) discard;
    keep = 0.4 + 0.6 * keep;
`
const gemFragment = /* glsl */ `
  uniform vec3 uDeep;
  uniform vec3 uTint;
  uniform vec3 uRim;
  varying vec3 vN;
  varying vec3 vV;
  varying float vDepth;
  void main() {
${nearFade}
    vec3 n = normalize( vN );
    float f = pow( clamp( 1.0 - abs( dot( n, normalize( vV ) ) ), 0.0, 1.0 ), 2.0 );
    float facet = 0.5 + 0.5 * dot( n, normalize( vec3( 0.35, 0.8, 0.5 ) ) );
    gl_FragColor = vec4( ( mix( uDeep, uTint, facet * facet ) + uRim * f ) * keep, 1.0 );
  }
`
// 整顆同一個顏色、亮到會泛光的芯（火球的芯、聖光槍）
const glowFragment = /* glsl */ `
  uniform vec3 uColor;
  varying float vDepth;
  void main() {
${nearFade}
    gl_FragColor = vec4( uColor * keep, 1.0 );
  }
`
/** 一發彈離鏡頭幾公尺以內光暈開始收、幾公尺以內整個收掉 */
const HALO_NEAR = [6, 1.5] as const

const FORWARD = new Vector3(0, 0, 1)
const UP = new Vector3(0, 1, 0)
/** 一發最多飛幾秒；剛離手時是幾成大、多久長到全尺寸 */
const SHOT_LIFE = 2.6
const GROW_FROM = 0.3
const GROW_TIME = 0.12
/** 落雷打完留在原地的那一根細光：整根都是紫的 */
const STORM_DIM: Palette = { ...STORM, hot: STORM.mid }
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
  private readonly free: Record<ShotKind, Group[]> = { fire: [], lance: [], glacier: [], spear: [] }
  private readonly channels: Channel[] = []
  private readonly sphere = new SphereGeometry(1, 20, 14)
  private readonly gem = new OctahedronGeometry(1, 0)
  private readonly materials: Material[] = []
  private readonly fireShell: ShaderMaterial
  private readonly fireWisp: ShaderMaterial
  private readonly fireCore: ShaderMaterial
  private readonly ice: ShaderMaterial
  private readonly gold: ShaderMaterial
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
    const glow = (r: number, g: number, b: number) => new ShaderMaterial({ vertexShader: gemVertex, fragmentShader: glowFragment, uniforms: { uColor: { value: new Color(r, g, b) } } })
    this.fireCore = glow(2.6, 1.9, 0.7)
    this.ice = new ShaderMaterial({
      vertexShader: gemVertex,
      fragmentShader: gemFragment,
      uniforms: {
        uDeep: { value: new Color(0x0a48c8).multiplyScalar(0.9) },
        uTint: { value: new Color(0x2aa8ff).multiplyScalar(1.3) },
        uRim: { value: new Color(0xb8eeff).multiplyScalar(1.6) },
      },
    })
    this.gold = glow(2.6, 1.9, 0.6)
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
    if (kind === 'fire') {
      const k = 2.5
      // 火焰的紋路沿著球自己的 +y 流：把 +y 轉到後面，火就往後燒；整顆往後拉長成一顆彗星
      part(this.sphere, this.fireShell, 0.46 * k, 0.95 * k, 0.46 * k, 0.32 * k).rotation.x = -Math.PI / 2
      part(this.sphere, this.fireWisp, 0.72 * k, 1.5 * k, 0.72 * k, 0.75 * k).rotation.x = -Math.PI / 2
      part(this.sphere, this.fireCore, 0.2 * k, 0.2 * k, 0.24 * k)
    } else if (kind === 'lance') {
      part(this.gem, this.ice, 0.42, 0.42, 3.3)
      part(this.gem, this.ice, 0.62, 0.62, 0.7, 1.6)
    } else if (kind === 'glacier') {
      // 貫星冰槍：一根比人還長的冰槍，後面一圈護手和四片冰翼
      part(this.gem, this.ice, 1.05, 1.05, 8.4)
      part(this.gem, this.ice, 1.7, 1.7, 1.9, 4)
      part(this.gem, this.ice, 2.5, 0.3, 1.7, 3.1)
      part(this.gem, this.ice, 0.3, 2.5, 1.7, 3.1)
      part(this.gem, this.ice, 0.5, 0.5, 2.6, 7.4)
    } else {
      // 聖光槍：細長的槍身、槍尖後面一顆光核、兩對光翼
      part(this.gem, this.gold, 0.22, 0.22, 3.6)
      part(this.gem, this.gold, 0.6, 0.6, 0.6, -1.5)
      part(this.gem, this.gold, 0.95, 0.09, 0.5, 1.3)
      part(this.gem, this.gold, 0.09, 0.95, 0.5, 1.3)
      part(this.gem, this.gold, 0.6, 0.07, 0.34, 2.3)
      part(this.gem, this.gold, 0.07, 0.6, 0.34, 2.3)
    }
    // 光暈的材質每一發自己一份（彈是回收再用的，所以最多就同時在飛的那幾份）
    const glow = this.halos.get(kind)!.clone()
    this.materials.push(glow)
    const halo = new Sprite(glow)
    halo.scale.set(SHOTS[kind].halo, SHOTS[kind].halo, 1)
    node.add(halo)
    node.userData.halo = glow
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
    // 剛離手的時候是小的，飛出去才長到全尺寸（一出手就全尺寸的話會整根擋在鏡頭前面）
    node.scale.setScalar(GROW_FROM)
    this.scene.add(node)
    const ribbon = fx.trail(s.trail[0], s.trail[1], s.trail[2], s.trail[3], 1)
    ribbon.move(origin)
    const halo = node.userData.halo as SpriteMaterial
    halo.opacity = this.haloAt(origin)
    this.shots.push({ kind, node, pos: origin.clone(), vel: direction.clone().multiplyScalar(speed), dir: direction.clone(), life: SHOT_LIFE, id, local, ribbon, halo, a: 0, b: 0, c: 0, spin: Math.random() * 6.283 })

    // 出手的那一下
    fx.flash(origin, s.halo * 0.6, s.color, 0.1, 2.8)
    switch (kind) {
      case 'fire':
        vfx.sprite(LOOK.burst, origin.x, origin.y, origin.z, 0, 0, 0, 2.6, 5, 0.22, FIRE.hot, FIRE.mid)
        fx.ring(origin, 0.4, 3.6, 0.3, s.color, { normal: direction, width: 0.3, glow: 3 })
        vfx.flames(origin, 10, 1.1, FIRE, 0.3, 5, 0)
        vfx.sparks(origin, 14, 13, FIRE, 0.22, 0.1)
        fx.light(origin, s.color, 150, 0.25, 18)
        if (local) fx.recoil(0.4, 0.32)
        break
      case 'lance':
        // 出手：一圈斜斜的寒氣、一圈往外刺的冰芒，碎冰往後噴（順著槍的方向排的圓圈從背後看是同心圓，像泡泡）
        fx.ring(origin, 0.3, 3, 0.28, s.color, { face: true, width: 0.34, glow: 2.8 })
        vfx.pop(origin, 2.6, FROST, 0.22)
        vfx.sprite(LOOK.flare, origin.x, origin.y, origin.z, 0, 0, 0, 2.6, 4, 0.2, FROST.hot, FROST.mid)
        vfx.smoke(origin, 3, 0.8, STEAM, 0.4, 0.6, 0, LOOK.mist)
        for (let i = 0; i < 8; i++) vfx.sprite(LOOK.shard, origin.x, origin.y, origin.z, -direction.x * 5 + rand(-6, 6), rand(0, 7), -direction.z * 5 + rand(-6, 6), rand(0.16, 0.32), 0.06, rand(0.4, 0.8), FROST.hot, FROST.mid)
        fx.light(origin, s.color, 110, 0.25, 16)
        if (local) fx.recoil(0.24, 0.2)
        break
      case 'glacier':
        // 法杖前面張開一個雪花形的法陣，冰槍從中間穿出去；一圈冰晶往後炸
        vfx.sigil(a.copy(origin).addScaledVector(direction, 1.4), direction, 3.4, 0.7, FROST, { sides: 6, spin: 2.4, reveal: 0.12 })
        vfx.sigil(a.copy(origin).addScaledVector(direction, 2.6), direction, 2, 0.6, FROST, { sides: 3, spin: -3.2, reveal: 0.1 })
        fx.ring(origin, 0.5, 6.5, 0.4, s.color, { face: true, width: 0.34, glow: 3 })
        vfx.pop(origin, 5.5, FROST, 0.3)
        vfx.sprite(LOOK.flare, origin.x, origin.y, origin.z, 0, 0, 0, 5, 8, 0.26, FROST.hot, FROST.mid)
        vfx.smoke(origin, 7, 1.5, STEAM, 0.8, 1, 0, LOOK.mist)
        for (let i = 0; i < 6; i++) {
          c.set(-direction.x + rand(-0.9, 0.9), rand(0.1, 1), -direction.z + rand(-0.9, 0.9)).normalize()
          vfx.spike(ICE, a.copy(origin).addScaledVector(direction, -0.4), c, rand(1.6, 2.8), rand(0.3, 0.45), 0, 0.07, rand(0.3, 0.5))
        }
        for (let i = 0; i < 22; i++) vfx.sprite(LOOK.shard, origin.x, origin.y, origin.z, -direction.x * 7 + rand(-9, 9), rand(0, 10), -direction.z * 7 + rand(-9, 9), rand(0.2, 0.44), 0.08, rand(0.5, 1), FROST.hot, FROST.mid)
        fx.light(origin, s.color, 220, 0.35, 24)
        if (local) {
          fx.recoil(0.7, 0.55)
          fx.shake(0.3)
          this.post.jolt(0.3, 0.26)
        }
        break
      case 'spear':
        fx.ring(origin, 0.2, 2.6, 0.24, s.color, { normal: direction, width: 0.3, glow: 2.8 })
        vfx.sprite(LOOK.flare, origin.x, origin.y, origin.z, 0, 0, 0, 3, 4.8, 0.2, LIGHT.hot, LIGHT.mid)
        vfx.pop(origin, 2.4, LIGHT, 0.2)
        vfx.sparks(origin, 8, 9, LIGHT, 0.18, 0.2)
        for (let i = 0; i < 5; i++) vfx.sprite(LOOK.petal, origin.x, origin.y, origin.z, -direction.x * 3 + rand(-3, 3), rand(0.5, 4), -direction.z * 3 + rand(-3, 3), rand(0.25, 0.4), 0.14, rand(0.5, 0.9), LIGHT.hot, LIGHT.mid)
        fx.light(origin, s.color, 110, 0.25, 16)
        if (local) fx.recoil(0.22, 0.18)
        break
    }
  }

  /** 落雷：準星對著的地方立刻劈下一道雷（法杖一道電連過去，天上一道粗的劈下來） */
  zap(origin: Vector3, direction: Vector3, id: number, local: boolean) {
    const fx = this.fx
    const vfx = this.vfx
    const end = a.copy(origin).addScaledVector(direction, ZAP_REACH)
    // 往下打的話停在地面
    let ground = false
    if (direction.y < -0.01) {
      const t = -origin.y / direction.y
      if (t < ZAP_REACH) {
        end.copy(origin).addScaledVector(direction, t)
        ground = true
      }
    }
    const [part, add] = this.probe(origin, end, 0.35)
    const hit = part >= 0 || add >= 0
    if (hit) {
      end.copy(hitA)
      ground = false
    }
    fx.bolt(origin, end, 0xa888ff, { width: 0.2, life: 0.24, jag: 0.9, fork: 3, glow: 3.6 })
    fx.bolt(origin, end, 0xffffff, { width: 0.08, life: 0.12, jag: 0.4, glow: 4 })
    fx.flash(origin, 2.6, 0xb9a0ff, 0.12, 2.6)
    vfx.sprite(LOOK.zap, origin.x, origin.y, origin.z, 0, 0, 0, 2, 3.4, 0.18, STORM.hot, STORM.mid)
    fx.ring(origin, 0.3, 2.6, 0.22, 0xb9a0ff, { normal: direction, width: 0.3, glow: 2.8 })
    if (local) fx.recoil(0.26, 0.22)
    if (!hit && !ground) {
      // 打到天上去了：只有法杖那一道
      vfx.sprite(LOOK.zap, end.x, end.y, end.z, 0, 0, 0, 2, 3.6, 0.2, STORM.hot, STORM.mid)
      return
    }
    // 天上劈下來的那一道，落點炸開一顆電光的球
    const at = b.copy(end)
    if (ground) at.y = 0.1
    const d = at.distanceTo(fx.listener)
    vfx.thunder(at, 1.8, { shake: local ? 0.32 : 0.14, scar: ground })
    vfx.shock(at, { r0: 0.5, r1: 3.3, life: 0.42, pal: STORM, fill: 1, dome: ground, tile: 4, rise: 1.6, d0: 0.2, d1: 1.25, bump: 0.7, ease: 5 })
    // 打完留一根細細的光慢慢散掉
    vfx.pillar(c.set(at.x, ground ? 0 : at.y, at.z), { r0: 0.25, r1: 0.6, h0: 46, h1: 46, life: 0.6, pal: STORM_DIM, pow: 2.2, rag: 0.7, cut: 0.4, tile: [2, 2], scroll: [0.2, -4], ends: [0, 0.5], fadeIn: 0.05, fadePow: 1.2, alpha: 0.5 })
    vfx.pop(at, 4.6, STORM, 0.26)
    vfx.sparks(at, 16, 15, STORM, 0.24, 0.3)
    fx.burst(at, 18, 0xfff07a, { speed: 10, size: 0.24, life: 0.4, gravity: 6 })
    if (ground) {
      vfx.wave(at, 0.6, 6, 0.4, STORM, { height: 2.4 })
      fx.debris(at, 5, 7, { size: 0.8 })
    }
    this.audio.thunder(d)
    if (local) {
      this.post.jolt(0.22, 0.2, at)
      if (hit) fx.freeze(0.035)
    }
    if (hit) this.report(local, id, part, add)
  }

  /** 焚天：`seconds` 秒內法杖一直射出光束，照著那個人瞄準的方向 */
  channel(seat: number, id: number, local: boolean, seconds: number) {
    this.stop(seat)
    const beam = new Beam(0xff4a00, 2.4, true)
    this.scene.add(beam.group)
    this.channels.push({ seat, id, local, left: seconds, total: seconds, next: 0.12, beam, fresh: true, pulse: 0, ring: 0, sigil: 0, puff: 0, ball: 0, scorch: 0, seed: Math.random() * 10, last: new Vector3(0, -99, 0), end: new Vector3(0, -99, 0), ground: false })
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

  /** 彈在 `at` 的時候光暈剩幾成：貼著鏡頭飛過去的收掉，不然那一團光糊在鏡頭上，整個畫面跟著亮 */
  private haloAt(at: Vector3): number {
    const k = Math.min(1, Math.max(0, (at.distanceTo(this.fx.eye) - HALO_NEAR[1]) / (HALO_NEAR[0] - HALO_NEAR[1])))
    return k * k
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
      if (hit || ground || s.life <= 0 || b.lengthSq() > 130 * 130) {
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
      s.node.scale.setScalar(GROW_FROM + (1 - GROW_FROM) * Math.min(1, (SHOT_LIFE - s.life) / GROW_TIME))
      s.halo.opacity = this.haloAt(b)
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
      case 'fire': {
        while (s.a > 0.012) {
          s.a -= 0.012
          const back = rand(0.4, 1.6)
          vfx.sprite(LOOK.flame, p.x + rand(-0.5, 0.5) - s.dir.x * back, p.y + rand(-0.8, 0) - s.dir.y * back, p.z + rand(-0.5, 0.5) - s.dir.z * back, v.x * 0.12 + rand(-2, 2), v.y * 0.12 + rand(0, 3), v.z * 0.12 + rand(-2, 2), rand(1.3, 1.9), 0.7, rand(0.28, 0.5), FIRE.hot, FIRE.mid)
        }
        if (s.b > 0.055) {
          s.b = 0
          vfx.sprite(LOOK.smoke, p.x - s.dir.x * 1.8, p.y - s.dir.y * 1.8, p.z - s.dir.z * 1.8, rand(-0.6, 0.6), rand(0.4, 1.2), rand(-0.6, 0.6), 0.9, 2.3, rand(0.8, 1.2), SMOKE.hot, SMOKE.dark)
        }
        // 繞著飛的兩顆火星
        s.spin += dt * 20
        side.crossVectors(s.dir, UP)
        if (side.lengthSq() < 1e-4) side.set(1, 0, 0)
        side.normalize()
        c.crossVectors(side, s.dir)
        for (let k = 0; k < 2; k++) {
          const ang = s.spin + k * Math.PI
          const cx = Math.cos(ang) * 1.2
          const sy = Math.sin(ang) * 1.2
          fx.spark(p.x + side.x * cx + c.x * sy, p.y + side.y * cx + c.y * sy, p.z + side.z * cx + c.z * sy, v.x * 0.3, v.y * 0.3, v.z * 0.3, 0xffd070, 0.36, 0.3, 0, 2, 2.8)
        }
        while (s.c > 0.02) {
          s.c -= 0.02
          vfx.sprite(LOOK.streak, p.x, p.y, p.z, v.x * 0.2 + rand(-5, 5), v.y * 0.2 + rand(-2, 6), v.z * 0.2 + rand(-5, 5), 0.22, 0.06, rand(0.3, 0.6), FIRE.spark, FIRE.mid)
        }
        break
      }
      case 'lance':
      case 'glacier': {
        const k = s.kind === 'glacier' ? 2.5 : 1
        if (s.a > 0.045) {
          // 沿路甩出去的冰芒（一圈圈套在槍上的光環從背後看是同心圓，像泡泡）
          s.a = 0
          vfx.sprite(LOOK.burst, p.x, p.y, p.z, 0, 0, 0, 1.1 * k, 2.6 * k, 0.2, FROST.hot, FROST.mid)
        }
        while (s.b > 0.02) {
          s.b -= 0.02
          vfx.sprite(LOOK.mist, p.x + rand(-0.3, 0.3) * k - s.dir.x * k, p.y + rand(-0.3, 0.3) * k - s.dir.y * k, p.z + rand(-0.3, 0.3) * k - s.dir.z * k, v.x * 0.05, v.y * 0.05, v.z * 0.05, 0.8 * k, 1.7 * k, rand(0.35, 0.6), STEAM.hot, FROST.mid)
          vfx.sprite(LOOK.shard, p.x + rand(-0.4, 0.4) * k, p.y + rand(-0.4, 0.4) * k, p.z + rand(-0.4, 0.4) * k, v.x * 0.15 + rand(-2, 2) * k, v.y * 0.15 + rand(-1, 3) * k, v.z * 0.15 + rand(-2, 2) * k, rand(0.12, 0.26) * (0.6 + 0.4 * k), 0.06, rand(0.4, 0.7), FROST.hot, FROST.mid)
        }
        // 貫星冰槍飛過的地面結一道霜、竄出一排冰晶
        if (s.kind === 'glacier' && s.c > 0.05 && p.y < 9) {
          s.c = 0
          vfx.decal('frost', p.x, p.z, 2.6, 5, FROST.hot, FROST.mid)
          c.set(rand(-0.4, 0.4), 1, rand(-0.4, 0.4)).normalize()
          vfx.spike(ICE, a.set(p.x + rand(-1.2, 1.2), 0, p.z + rand(-1.2, 1.2)), c, rand(1.4, 2.6), rand(0.3, 0.5), 0, 0.08, rand(0.5, 0.9))
        }
        break
      }
      case 'spear':
        // 聖光槍：一路撒星芒和羽毛，後面甩出一圈圈斜的光環
        while (s.a > 0.016) {
          s.a -= 0.016
          vfx.sprite(LOOK.flare, p.x + rand(-0.3, 0.3), p.y + rand(-0.3, 0.3), p.z + rand(-0.3, 0.3), 0, 0, 0, rand(0.7, 1.3), 0.25, rand(0.18, 0.3), LIGHT.hot, LIGHT.mid)
          fx.spark(p.x + rand(-0.2, 0.2), p.y + rand(-0.2, 0.2), p.z + rand(-0.2, 0.2), rand(-1, 1), rand(0, 1.6), rand(-1, 1), 0xffe08a, rand(0.16, 0.3), rand(0.3, 0.6), 0, 1, 2.4)
        }
        if (s.b > 0.05) {
          s.b = 0
          vfx.sprite(LOOK.petal, p.x, p.y, p.z, rand(-1.4, 1.4), rand(0.2, 2), rand(-1.4, 1.4), rand(0.26, 0.42), 0.12, rand(0.5, 0.9), LIGHT.hot, LIGHT.mid)
        }
        if (s.c > 0.09) {
          s.c = 0
          vfx.sprite(LOOK.burst, p.x, p.y, p.z, 0, 0, 0, 0.9, 2.2, 0.2, LIGHT.hot, LIGHT.mid)
        }
        break
    }
  }

  /** 焚天的光束：每一格照著瞄準的方向重畫，打到的地方不停炸開；收尾時落點再炸一大下 */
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
      if (ch.left <= 0 && ch.end.y > -50) {
        // 光束收掉的那一下：最後照到的地方整個炸開
        const at = c.copy(ch.end)
        vfx.blast(at, 6.4, FIRE, { ground: ch.ground, pillar: true, shake: ch.local ? 0.7 : 0.3 })
        vfx.flames(at, 22, 2.4, FIRE, 2.4, 12, ch.ground ? 0.7 : 0.2)
        fx.debris(at, 14, 12, { size: 1.3 })
        this.audio.boom(at.distanceTo(fx.listener), 2)
        if (ch.local) {
          this.post.jolt(0.45, 0.36, at)
          fx.freeze(0.06)
        }
      }
      ch.beam.dispose()
      this.channels.splice(index, 1)
      return
    }
    const end = b.copy(tip).addScaledVector(aim, BEAM_REACH)
    if (aim.y < -0.01) {
      const t = -tip.y / aim.y
      if (t < BEAM_REACH) end.copy(tip).addScaledVector(aim, t)
    }
    const [part, add] = this.probe(tip, end, 0.6)
    const hit = part >= 0 || add >= 0
    if (hit) end.copy(hitA)
    const length = tip.distanceTo(end)
    const power = Math.max(0, Math.min(1, (ch.total - ch.left) / 0.18, ch.left / 0.25))
    ch.beam.set(tip, end, 1.5 * (0.4 + 0.6 * power) * (1 + 0.07 * Math.sin(time * 46)), power, time)
    const ground = !hit && end.y < 0.3
    if (hit || ground) {
      ch.end.copy(end)
      ch.ground = ground
    }

    if (ch.fresh) {
      // 開火的那一下
      ch.fresh = false
      vfx.sprite(LOOK.burst, tip.x, tip.y, tip.z, 0, 0, 0, 4, 8, 0.28, FIRE.hot, FIRE.mid)
      fx.ring(tip, 0.4, 6, 0.42, 0xff8a3a, { normal: aim, width: 0.3, glow: 3 })
      vfx.sparks(tip, 22, 16, FIRE, 0.24, 0.2)
      fx.light(tip, 0xff6a20, 260, 0.4, 26)
      if (ch.local) {
        fx.recoil(0.6, 0.55)
        this.post.jolt(0.36, 0.32)
      }
    }
    if (ch.local) fx.rumble = Math.max(fx.rumble, 0.24 * power)

    // 法杖前面：一圈一圈往前推的光環、三個轉動的法陣
    ch.ring += dt
    if (ch.ring > 0.075) {
      ch.ring = 0
      fx.ring(c.copy(tip).addScaledVector(aim, 0.5), 0.3, 2.8, 0.26, 0xff8a3a, { normal: aim, width: 0.3, glow: 2.6 })
      vfx.sprite(LOOK.flare, tip.x, tip.y, tip.z, 0, 0, 0, 4, 2.8, 0.14, FIRE.hot, FIRE.mid)
      // 沿著光束往前衝的火星
      for (let k = 0; k < 4; k++) {
        const t = Math.random() * length * 0.6
        vfx.sprite(LOOK.streak, tip.x + aim.x * t + rand(-0.9, 0.9), tip.y + aim.y * t + rand(-0.9, 0.9), tip.z + aim.z * t + rand(-0.9, 0.9), aim.x * 46, aim.y * 46, aim.z * 46, 0.24, 0.1, 0.3, FIRE.spark, FIRE.mid)
      }
    }
    ch.sigil -= dt
    if (ch.sigil <= 0) {
      ch.sigil = 0.22
      vfx.sigil(c.copy(tip).addScaledVector(aim, 1.6), aim, 2.1, 0.4, FIRE, { sides: 5, spin: 3, seed: ch.seed, phase: time * 3, pop: false, reveal: 0.01, alpha: power })
      vfx.sigil(c.copy(tip).addScaledVector(aim, 0.7), aim, 3.4, 0.4, FIRE, { sides: 3, spin: -2, seed: ch.seed + 1, phase: -time * 2, pop: false, reveal: 0.01, alpha: power * 0.7 })
      vfx.sigil(c.copy(tip).addScaledVector(aim, 3), aim, 1.2, 0.4, FIRE, { sides: 4, spin: 5, seed: ch.seed + 2, phase: time * 5, pop: false, reveal: 0.01, alpha: power })
    }

    // 打到的地方：火舌和火花不停往外噴，每隔一下炸一顆火球
    ch.pulse += dt
    if (ch.pulse > 0.04) {
      ch.pulse = 0
      for (let k = 0; k < 2; k++) {
        vfx.sprite(LOOK.flame, end.x + rand(-1, 1), end.y + rand(-0.6, 0.4), end.z + rand(-1, 1), rand(-5, 5), rand(1, 7), rand(-5, 5), rand(1.4, 2.2), rand(2.2, 3.2), rand(0.3, 0.5), FIRE.hot, FIRE.mid)
        vfx.sprite(LOOK.streak, end.x, end.y, end.z, rand(-16, 16) - aim.x * 6, rand(2, 18), rand(-16, 16) - aim.z * 6, 0.26, 0.08, rand(0.35, 0.7), FIRE.spark, FIRE.mid)
      }
      fx.spark(end.x + rand(-0.8, 0.8), end.y + rand(-0.8, 0.8), end.z + rand(-0.8, 0.8), rand(-6, 6), rand(0, 9), rand(-6, 6), Math.random() < 0.4 ? 0xffd070 : 0xff5a1a, rand(0.3, 0.8), rand(0.25, 0.6), 8, 1.5, 2.2)
    }
    ch.ball += dt
    if (ch.ball > 0.11) {
      ch.ball = 0
      fx.light(end, 0xff6a20, 190, 0.16, 30)
      fx.flash(end, 4.4, 0xff7a2a, 0.14, 2.4)
      vfx.shock(end, { r0: 0.8, r1: rand(2.8, 4.4), life: 0.36, pal: FIRE, fill: 1, d0: 0.15, d1: 1.25, bump: 0.6, ease: 3.5 })
      if (ch.local) fx.shake(0.08)
    }
    ch.puff += dt
    if (ch.puff > 0.3) {
      ch.puff = 0
      fx.ring(ground ? c.set(end.x, 0.15, end.z) : end, 0.5, 5.5, 0.35, 0xff8a3a, { face: !ground, width: 0.24, glow: 2.4 })
      vfx.smoke(end, 2, 1.3, SMOKE, 0.6, 2.4)
    }
    ch.scorch -= dt
    if (ground && (ch.scorch <= 0 || Math.hypot(end.x - ch.last.x, end.z - ch.last.z) > 1.7)) {
      ch.scorch = 0.5
      ch.last.copy(end)
      vfx.decal('scorch', end.x, end.z, 2.6, 5.5, FIRE.mid, FIRE.dark, { heat: 1.3 })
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
        // 爆炎彈：一顆火球炸開、一根火柱竄上去，火舌和碎石往外噴
        vfx.blast(at, 4.4, FIRE, { ground, pillar: true, shake: s.local ? 0.5 : 0.24 })
        vfx.flames(at, 16, 1.8, FIRE, 1.6, 10, ground ? 0.6 : 0.1)
        if (ground) vfx.decal('crack', at.x, at.z, 4.6, 8, FIRE.mid, FIRE.dark, { sides: 7, heat: 1.5 })
        else fx.debris(at, 7, 10, { size: 1 })
        this.audio.boom(d, 1.5)
        if (s.local) {
          this.post.jolt(0.34, 0.24, at)
          fx.freeze(0.045)
        }
        break
      case 'lance':
        if (ground) c.copy(UP)
        else c.set(-s.dir.x * 0.5, 0.9, -s.dir.z * 0.5).normalize()
        // 冰河槍：打中的地方炸出一大叢冰晶，一層寒氣的殼撐開、一根冷光竄上去
        vfx.frost(at, 5, { normal: c, ground, spikes: 22, hold: 1.2, shake: s.local ? 0.45 : 0.2 })
        vfx.shock(at, { r0: 1, r1: 6.5, life: 0.45, pal: FROST, rim: 1.6, dome: ground, tile: 5, hold: true, alpha: 0.5 })
        vfx.pillar(a.set(at.x, ground ? 0 : at.y - 1, at.z), { r0: 0.7, r1: 1.6, h0: 8, h1: 20, life: 0.5, pal: FROST, pow: 1.4, rag: 0.9, cut: 0.42, tile: [3, 1.4], scroll: [0.3, 3], ends: [0, 0.55], alpha: 0.6 })
        fx.debris(at, 12, 11, { color: 0xcfeeff, size: 1 })
        fx.ring(at, 0.6, 9, 0.4, 0x8fe0ff, { width: 0.22, glow: 3, face: !ground })
        if (ground) {
          vfx.spikeRing(ICE, at.x, at.z, 3.4, 9, 2.6, 0.6, { wave: 0.15, hold: 0.9, lean: 0.6 })
          vfx.wave(at, 0.8, 9, 0.5, FROST, { height: 2.6 })
        }
        this.post.ripple(at, 14, 0.4, 0.6)
        this.audio.boom(d, 1.3)
        if (s.local) {
          this.post.jolt(0.26, 0.2, at)
          fx.freeze(0.04)
        }
        break
      case 'glacier': {
        // 貫星冰槍：打中的地方炸出一座冰山，一圈冰晶從地裡竄出來圍住，寒氣的牆往外推
        if (ground) c.copy(UP)
        else c.set(-s.dir.x * 0.45, 0.9, -s.dir.z * 0.45).normalize()
        const near = 1 / (1 + d / 26)
        vfx.frost(at, 7.6, { normal: c, ground, spikes: 34, hold: 2.5, shake: 0.9 })
        const crown = at.clone().addScaledVector(c, 1.5)
        const lean = c.clone()
        vfx.later(0.07, () => vfx.frost(crown, 4.6, { normal: lean, ground: false, spikes: 16, hold: 2 }))
        vfx.shock(at, { r0: 2, r1: 12, life: 0.6, pal: FROST, rim: 1.6, dome: ground, tile: 5, hold: true, alpha: 0.5 })
        vfx.spikeRing(ICE, at.x, at.z, 6.5, 14, 5.4, 1.1, { wave: 0.22, hold: 2.2, lean: 0.55 })
        vfx.spikeRing(ICE, at.x, at.z, 10.5, 16, 2.8, 0.7, { wave: 0.3, delay: 0.12, hold: 1.7, lean: 0.75 })
        vfx.wave(a.set(at.x, 0.2, at.z), 2, 22, 0.75, FROST, { height: 5 })
        vfx.decal('frost', at.x, at.z, 16, 12, FROST.hot, FROST.mid)
        vfx.smoke(at, 12, 2.6, STEAM, 4, 1.6, 0, LOOK.mist)
        fx.debris(at, 26, 15, { color: 0xcfeeff, size: 1.3 })
        fx.ring(a.set(at.x, 0.3, at.z), 1, 24, 0.6, 0x8fe0ff, { width: 0.24, glow: 3.2 })
        fx.light(at, 0x58d0ff, 420, 0.6, 60)
        this.post.ripple(at, 34, 0.6, 0.9)
        this.post.jolt(0.55 * near, 0.4 * near, at)
        if (!(s.local && this.post.impact(0x9fe6ff))) this.post.glare(0x9fe6ff, 0.26 * near)
        fx.quake(0.5, 0.8, at)
        if (s.local || near > 0.5) fx.freeze(0.08)
        this.audio.boom(d, 2.2)
        break
      }
      case 'spear': {
        // 聖光槍：打中的地方降下一道光柱，十字的光、羽毛往上飄
        vfx.holy(at, 2.6, { height: 44, life: 0.7, sigil: ground, shake: s.local ? 0.36 : 0.14 })
        vfx.shock(at, { r0: 0.8, r1: 5.5, life: 0.4, pal: LIGHT, rim: 1.6, dome: ground, tile: 5, hold: true, alpha: 0.5 })
        fx.flash(at, 5, 0xffc83a, 0.16, 3)
        vfx.sprite(LOOK.burst, at.x, at.y, at.z, 0, 0, 0, 4.4, 8.4, 0.28, LIGHT.hot, LIGHT.mid)
        // 十字的那一橫：對著鏡頭橫過去的兩道細光
        side.set(at.z - fx.listener.z, 0, fx.listener.x - at.x)
        if (side.lengthSq() < 1e-4) side.set(1, 0, 0)
        side.normalize()
        for (const k of [1, -1]) {
          vfx.pillar(at, { r0: 0.26, r1: 0.6, h0: 10, h1: 13, life: 0.34, pal: LIGHT, pow: 2.2, rag: 0.2, ends: [0, 0.6], fadeIn: 0.03, fadePow: 1.6, alpha: 0.8, dir: c.copy(side).multiplyScalar(k) })
        }
        fx.ring(at, 0.4, 7, 0.36, 0xffc83a, { face: true, width: 0.3, glow: 2.8 })
        vfx.sparks(at, 22, 13, LIGHT, 0.22, 0.3)
        this.post.ripple(at, 12, 0.4, 0.5)
        fx.burst(at, 16, 0xfff3c0, { speed: 8, size: 0.22, life: 0.6, up: 2 })
        for (let i = 0; i < 10; i++) vfx.sprite(LOOK.petal, at.x, at.y, at.z, rand(-5, 5), rand(1, 7), rand(-5, 5), rand(0.28, 0.46), 0.16, rand(0.7, 1.2), LIGHT.hot, LIGHT.mid)
        this.audio.boom(d, 1.1)
        if (s.local) {
          this.post.jolt(0.2, 0.16, at)
          fx.freeze(0.03)
        }
        break
      }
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
