// 玩家的法術：飛出去的彈（爆炎彈、冰河槍、貫星冰槍、聖光槍）和瞬間命中的落雷。四個大招和放在場上的東西在 zones.ts（照伺服器的時間畫）。
// 每個人的瀏覽器都畫所有人的法術，但只有施法的人自己的那一份會判定打中（回報給伺服器），別人的只是畫面。
//
// 每一招都是大招的份量，連按住連發的那一招也是：爆炎彈是一顆拖著火舌的彗星、打中炸出一朵翻捲的火雲和一根火柱；
// 冰河槍打中竄出一叢冰晶，貫星冰槍炸出一座冰山；落雷從天上的法陣裡劈下來、炸開一小朵帶電的雲；
// 聖光槍打中插著停一下、蓋上一個聖印，降下一道光柱。
// 彈體是建好的模型（`magic/props.bin`）加 props.ts 的材質，外面包一層迎風的火焰罩；
// 飛的時候後面有拖尾（fx.ts 的光帶），打中時的爆炸在 vfx.ts。
import { AdditiveBlending, Color, Group, Mesh, Sprite, SpriteMaterial, Vector3, type BufferGeometry, type Material, type Scene, type ShaderMaterial } from 'three'
import { MATE, type RaidAudio } from './audio'
import type { Body } from './body'
import { rand, type Fx, type Trail } from './fx'
import { theMagic } from './magic'
import type { Post } from './post'
import { cometMaterial, cometMesh, iceMaterial, magmaMaterial, relicMaterial } from './props'
import { ZAP_REACH } from './spec'
import { FIRE, FROST, ICE, LIGHT, LOOK, STEAM, STORM, type Palette, type Vfx } from './vfx'
import type { Adds } from './zones'

export type ShotKind = 'fire' | 'lance' | 'glacier' | 'spear'

/** 判定的半徑、光暈的大小和顏色、照在地上多亮、拖尾（寬度、顏色、亮度、留多久） */
const SHOTS: Record<ShotKind, { r: number; halo: number; color: number; shine: number; trail: [number, number, number, number] }> = {
  fire: { r: 0.7, halo: 4.2, color: 0xff7a22, shine: 16, trail: [0.5, 0xc02c04, 0.7, 0.22] },
  lance: { r: 0.45, halo: 2, color: 0x4fc4ff, shine: 9, trail: [0.8, 0x58c8ff, 2.2, 0.26] },
  glacier: { r: 0.9, halo: 4, color: 0x4fc4ff, shine: 22, trail: [1.8, 0x58c8ff, 2.2, 0.4] },
  spear: { r: 0.4, halo: 2.4, color: 0xffb02a, shine: 11, trail: [0.8, 0xffb02a, 2.4, 0.3] },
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
  /** 繞著彈轉的兩條細光帶 */
  coils: Trail[]
  /** 跟著彈的那一團光暈（每一發自己一份：貼著鏡頭飛過去時要各自收掉） */
  halo: SpriteMaterial
  /** 幾種東西各自多久噴一次的計時 */
  a: number
  b: number
  c: number
  spin: number
}

/** 找目標用的：boss、星屑 */
export type Targets = {
  boss: () => Body | null
  adds: Adds
}

/** 一發彈離鏡頭幾公尺以內光暈開始收、幾公尺以內整個收掉 */
const HALO_NEAR = [6, 1.5] as const
/** 貼著鏡頭飛過去的彈（隊友從背後射過來的）用網點透過去、暗下來：一根十幾公尺長又很亮的冰槍擦過鏡頭的那幾格，
 * 整個畫面會是白的。自己放的一離開法杖就在鏡頭前面六公尺多，不受影響 */
const LENS: [number, number] = [1.5, 6]
/** 繞著彈轉的兩條光帶：離中心多遠、多寬、什麼顏色、多亮、一秒轉幾圈 */
const COILS: Record<ShotKind, { r: number; w: number; color: number; glow: number; turns: number } | null> = {
  // 火球不纏：從背後看就是一個圈，蓋掉了石頭和火
  fire: null,
  lance: { r: 0.62, w: 0.2, color: 0x7fd8ff, glow: 2.4, turns: 3 },
  glacier: { r: 1.9, w: 0.46, color: 0x7fd8ff, glow: 2.4, turns: 2.4 },
  spear: { r: 0.8, w: 0.22, color: 0xffd070, glow: 2.6, turns: 3 },
}

const FORWARD = new Vector3(0, 0, 1)
const UP = new Vector3(0, 1, 0)
/** 一發最多飛幾秒；剛離手時是幾成大、多久長到全尺寸 */
const SHOT_LIFE = 2.6
const GROW_FROM = 0.3
const GROW_TIME = 0.12
/** 落雷打完留在原地的那一根細光：整根都是紫的 */
const STORM_DIM: Palette = { ...STORM, hot: STORM.mid }
/** 落雷的法陣開在落點上面幾公尺 */
const ZAP_GATE = 13
/** 聖光槍打中之後插著幾秒（最後慢慢收成一絲光） */
const STUCK_TIME = 0.55
const a = new Vector3()
const b = new Vector3()
const c = new Vector3()
const hitA = new Vector3()
const hitB = new Vector3()
const side = new Vector3()
const light = new Color()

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
  /** 打中之後還插在那裡的聖光槍 */
  private readonly stuck: { node: Group; age: number }[] = []
  private readonly free: Record<ShotKind, Group[]> = { fire: [], lance: [], glacier: [], spear: [] }
  private readonly materials: Material[] = []
  /** 紋路會動的材質（每一格要告訴它們現在幾秒） */
  private readonly timed: ShaderMaterial[] = []
  private readonly magma = magmaMaterial({ ...FIRE, hot: FIRE.hot.clone().multiplyScalar(1.3) }, new Vector3())
  private readonly ice = iceMaterial({ near: LENS, frost: 0.4, bright: 1.12 })
  private readonly gold = relicMaterial('holy', LIGHT, LENS)
  private readonly halos = new Map<ShotKind, SpriteMaterial>()

  constructor(scene: Scene, fx: Fx, vfx: Vfx, post: Post, audio: RaidAudio, targets: Targets) {
    this.scene = scene
    this.fx = fx
    this.vfx = vfx
    this.post = post
    this.audio = audio
    this.targets = targets
    this.magma.uniforms.uHeat.value = 1.5
    this.materials.push(this.magma, this.ice, this.gold)
    this.timed.push(this.magma, this.ice, this.gold)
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

  /** 每一種彈先做一個放進備用的池子，回傳給 `RaidGame.warm` 開場先編好著色器（不然第一發會停一下） */
  samples(): Group[] {
    return (['fire', 'lance', 'glacier', 'spear'] as const).map((kind) => {
      const node = this.build(kind)
      this.free[kind].push(node)
      return node
    })
  }

  /** 一發彈的樣子：整個朝 +z 飛 */
  private build(kind: ShotKind): Group {
    const node = new Group()
    // 會繞著自己的軸轉的那一半（彈體）、不轉的那一半（火焰罩）
    const spin = new Group()
    node.add(spin)
    node.userData.spin = spin
    const { props } = theMagic()
    const body = (geometry: BufferGeometry, material: Material, size: number) => {
      const mesh = new Mesh(geometry, material)
      mesh.scale.setScalar(size)
      spin.add(mesh)
      return mesh
    }
    const shell = (pal: Palette, wide: number, long: number, z: number, o: Parameters<typeof cometMaterial>[1]) => {
      const material = cometMaterial(pal, o)
      this.materials.push(material)
      this.timed.push(material)
      node.add(cometMesh(material, wide, long, z))
    }
    if (kind === 'fire') {
      // 爆炎彈：一顆燒透的小隕石，外面兩層往後掃的火
      body(props.meteor, this.magma, 0.62)
      shell(FIRE, 1.2, 2, -0.04, { heat: 1.16, hollow: 0.35, rag: 1.3 })
      shell(FIRE, 0.88, 1.5, 0, { heat: 1.3, hollow: 0.1, rag: 1.1 })
    } else if (kind === 'lance') {
      body(props.lance, this.ice, 3.3)
      shell(FROST, 0.72, 1.3, 2.1, { heat: 1.05, hollow: 1, occlude: 0.25 })
    } else if (kind === 'glacier') {
      // 貫星冰槍：一根比人還長的冰槍
      body(props.glacier, this.ice, 0.56)
      shell(FROST, 2.2, 3.2, 4.4, { heat: 1.1, hollow: 1, occlude: 0.25 })
    } else {
      // 聖光槍：帶翼的聖槍
      body(props.spear, this.gold, 0.5)
      shell(LIGHT, 0.8, 1.5, 2, { heat: 1.05, hollow: 1, occlude: 0.2 })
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
    const ribbon = fx.trail(s.trail[0], s.trail[1], s.trail[2], s.trail[3], 0.4)
    ribbon.move(origin)
    const coil = COILS[kind]
    const coils = coil && fx.density > 0.5 ? [0, 1].map(() => fx.trail(coil.w, coil.color, coil.glow, 0.24, 0.35)) : []
    const halo = node.userData.halo as SpriteMaterial
    halo.opacity = this.haloAt(origin)
    this.shots.push({ kind, node, pos: origin.clone(), vel: direction.clone().multiplyScalar(speed), dir: direction.clone(), life: SHOT_LIFE, id, local, ribbon, coils, halo, a: 0, b: 0, c: 0, spin: Math.random() * 6.283 })

    // 出手的那一下
    switch (kind) {
      case 'fire':
        this.muzzle(origin, direction, FIRE, 1.25, 0.36)
        this.spray(origin, direction, 14, 15, FIRE)
        fx.light(origin, s.color, 150, 0.25, 18)
        if (local) fx.recoil(0.4, 0.32)
        break
      case 'lance':
        // 出手：一個雪花法陣，碎冰往後噴
        this.muzzle(origin, direction, FROST, 1.35, 0.36)
        this.spray(origin, direction, 8, 14, FROST)
        for (let i = 0; i < 8; i++) vfx.sprite(LOOK.shard, origin.x, origin.y, origin.z, -direction.x * 5 + rand(-6, 6), rand(0, 7), -direction.z * 5 + rand(-6, 6), rand(0.16, 0.32), 0.06, rand(0.4, 0.8), FROST.hot, FROST.mid)
        fx.light(origin, s.color, 110, 0.25, 16)
        if (local) fx.recoil(0.24, 0.2)
        break
      case 'glacier':
        // 法杖前面張開一個雪花形的法陣，冰槍從中間穿出去；一圈冰晶往後炸
        this.muzzle(a.copy(origin).addScaledVector(direction, 1.2), direction, FROST, 2.1, 0.55)
        vfx.sigil(a.copy(origin).addScaledVector(direction, 4), direction, 1.3, 0.45, FROST, { spin: -4, reveal: 0.1 })
        this.spray(origin, direction, 18, 22, FROST)
        fx.ring(origin, 0.5, 6.5, 0.4, s.color, { face: true, width: 0.3, glow: 2.6 })
        vfx.smoke(origin, 5, 1.2, STEAM, 0.8, 1, 0, LOOK.mist)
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
        this.muzzle(origin, direction, LIGHT, 1.3, 0.36)
        this.spray(origin, direction, 9, 12, LIGHT)
        for (let i = 0; i < 5; i++) vfx.sprite(LOOK.petal, origin.x, origin.y, origin.z, -direction.x * 3 + rand(-3, 3), rand(0.5, 4), -direction.z * 3 + rand(-3, 3), rand(0.25, 0.4), 0.14, rand(0.5, 0.9), LIGHT.hot, LIGHT.mid)
        fx.light(origin, s.color, 110, 0.25, 16)
        if (local) fx.recoil(0.22, 0.18)
        break
    }
  }

  /** 法杖前面張開一個小法陣（面朝飛出去的方向），中間一顆星芒 */
  private muzzle(at: Vector3, dir: Vector3, pal: Palette, r: number, life: number) {
    const vfx = this.vfx
    vfx.sigil(a.copy(at).addScaledVector(dir, 0.35), dir, r, life, pal, { spin: 4, reveal: 0.09, alpha: 0.9 })
    vfx.sprite(LOOK.flare, at.x, at.y, at.z, 0, 0, 0, r * 1.5, r * 2.6, 0.16, pal.hot, pal.mid)
    vfx.pop(at, r * 1.1, pal, 0.18)
  }

  /** 順著飛出去的方向往前噴的一把火花 */
  private spray(at: Vector3, dir: Vector3, count: number, speed: number, pal: Palette) {
    const n = Math.max(2, Math.round(count * this.fx.density))
    for (let i = 0; i < n; i++) {
      const v = speed * rand(0.5, 1.2)
      const w = speed * 0.42
      this.vfx.sprite(LOOK.streak, at.x, at.y, at.z, dir.x * v + rand(-w, w), dir.y * v + rand(-w, w), dir.z * v + rand(-w, w), rand(0.14, 0.24), 0.05, rand(0.2, 0.4), pal.spark, pal.mid)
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
    vfx.thunder(at, 1.8, { shake: local ? 0.32 : 0.14, scar: ground })
    vfx.shock(at, { r0: 0.5, r1: 3.3, life: 0.42, pal: STORM, fill: 1, dome: ground, tile: 4, rise: 1.6, d0: 0.2, d1: 1.25, bump: 0.7, ease: 5 })
    // 打完留一根細細的光慢慢散掉
    vfx.pillar(c.set(at.x, ground ? 0 : at.y, at.z), { r0: 0.25, r1: 0.6, h0: 46, h1: 46, life: 0.6, pal: STORM_DIM, pow: 2.2, rag: 0.7, cut: 0.4, tile: [2, 2], scroll: [0.2, -4], ends: [0, 0.5], fadeIn: 0.05, fadePow: 1.2, alpha: 0.5 })
    vfx.pop(at, 4.6, STORM, 0.26)
    vfx.sparks(at, 16, 15, STORM, 0.24, 0.3)
    // 雷是從天上的法陣裡劈出來的，打到的地方也蓋上一個；閃光退掉之後露出一小朵帶電的雲，電弧一根接一根往外竄
    vfx.sigil(c.set(at.x, at.y + ZAP_GATE, at.z), UP, 5.2, 0.7, STORM, { spin: 2.4, reveal: 0.05 })
    if (ground) vfx.decal('sigil', at.x, at.z, 4, 0.8, STORM.hot, STORM.mid, { spin: -3, reveal: 0.07 })
    else vfx.sigil(c.copy(at).addScaledVector(direction, -1.6), direction, 3.4, 0.55, STORM, { spin: -4, reveal: 0.07 })
    vfx.boom(at, 2.1, STORM, 1, ground, 0.62)
    const core = at.clone()
    for (let i = 0; i < 6; i++) {
      vfx.later(0.05 + i * 0.05, () => {
        side.set(rand(-1, 1), rand(ground ? 0 : -1, 1), rand(-1, 1)).normalize().multiplyScalar(rand(2.6, 5.4)).add(core)
        if (side.y < 0.1) side.y = 0.1
        fx.bolt(core, side, 0xb79cff, { width: 0.1, life: 0.2, jag: 1, fork: 1, glow: 3.4 })
      })
    }
    fx.burst(at, 18, 0xfff07a, { speed: 10, size: 0.24, life: 0.4, gravity: 6 })
    if (ground) {
      vfx.wave(at, 0.6, 6, 0.4, STORM, { height: 2.4 })
      fx.debris(at, 5, 7, { size: 0.8 })
    }
    this.audio.thunder(at, true, local ? 0 : MATE)
    if (local) {
      this.post.jolt(0.22, 0.2, at)
      if (hit) fx.freeze(0.035)
    }
    if (hit) this.report(local, id, part, add)
  }

  /** 彈在 `at` 的時候光暈剩幾成：貼著鏡頭飛過去的收掉，不然那一團光糊在鏡頭上，整個畫面跟著亮 */
  private haloAt(at: Vector3): number {
    const k = Math.min(1, Math.max(0, (at.distanceTo(this.fx.eye) - HALO_NEAR[1]) / (HALO_NEAR[0] - HALO_NEAR[1])))
    return k * k
  }

  private retire(s: Shot) {
    s.ribbon.end()
    for (const c of s.coils) c.end()
    s.node.removeFromParent()
    this.free[s.kind].push(s.node)
  }

  private drop(spear: Group) {
    spear.removeFromParent()
    this.free.spear.push(spear)
  }

  /** 打中了：聖光槍先插著不收，其他的彈已經炸開了 */
  private spend(s: Shot, at: Vector3) {
    if (s.kind !== 'spear') return this.retire(s)
    s.ribbon.end()
    for (const c of s.coils) c.end()
    s.node.position.copy(at).addScaledVector(s.dir, -1.4)
    s.node.scale.setScalar(1)
    this.stuck.push({ node: s.node, age: 0 })
  }

  clear() {
    for (const s of this.shots) this.retire(s)
    this.shots.length = 0
    for (const { node } of this.stuck) this.drop(node)
    this.stuck.length = 0
  }

  update(dt: number) {
    if (this.shots.length + this.stuck.length) for (const m of this.timed) m.uniforms.uTime.value = this.fx.time
    for (let i = this.stuck.length - 1; i >= 0; i--) {
      const { node } = this.stuck[i]
      const k = (this.stuck[i].age += dt) / STUCK_TIME
      if (k >= 1) {
        this.drop(node)
        this.stuck.splice(i, 1)
        continue
      }
      // 後半段越收越細、越拉越長，最後是一絲光
      const e = Math.max(0, k * 2 - 1) ** 2
      node.scale.set(1 - e, 1 - e, 1 + e * 0.8)
      ;(node.userData.halo as SpriteMaterial).opacity = this.haloAt(node.position) * (1 - k)
    }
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
        if (hit || ground) this.spend(s, at)
        else this.retire(s)
        this.shots.splice(i, 1)
        continue
      }
      s.pos.copy(b)
      s.node.position.copy(b)
      s.node.scale.setScalar(GROW_FROM + (1 - GROW_FROM) * Math.min(1, (SHOT_LIFE - s.life) / GROW_TIME))
      s.halo.opacity = this.haloAt(b)
      s.ribbon.move(b)
      this.coil(s, dt)
      // 飛過去的時候一路照亮底下的地面
      this.fx.spill.point(b.x, b.y, b.z, 1, light.setHex(spec.color), spec.shine)
      this.wake(s, dt)
    }
  }

  /** 彈體繞著自己的軸轉，兩條光帶跟著纏上去 */
  private coil(s: Shot, dt: number) {
    const o = COILS[s.kind]
    if (!o) return
    s.spin += dt * o.turns * 6.283
    ;(s.node.userData.spin as Group).rotation.z = s.spin * (s.kind === 'glacier' ? 0.3 : 0.5)
    if (s.kind === 'fire') (s.node.userData.spin as Group).rotation.x = s.spin * 0.37
    if (!s.coils.length) return
    side.crossVectors(s.dir, UP)
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0)
    side.normalize()
    c.crossVectors(side, s.dir)
    const r = o.r * s.node.scale.x
    s.coils.forEach((trail, k) => {
      const ang = s.spin + k * Math.PI
      a.copy(s.pos).addScaledVector(side, Math.cos(ang) * r).addScaledVector(c, Math.sin(ang) * r)
      trail.move(a)
    })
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
        while (s.a > 0.02) {
          s.a -= 0.02
          if (SHOT_LIFE - s.life < 0.07) continue
          const back = rand(1, 2.2)
          vfx.sprite(LOOK.boom, p.x + rand(-0.25, 0.25) - s.dir.x * back, p.y + rand(-0.25, 0.25) - s.dir.y * back, p.z + rand(-0.25, 0.25) - s.dir.z * back, v.x * 0.16 + rand(-1, 1), v.y * 0.16 + rand(-0.6, 1), v.z * 0.16 + rand(-1, 1), rand(0.9, 1.3), rand(1.3, 1.9), rand(0.24, 0.38), FIRE.hot, FIRE.mid)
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
          vfx.sprite(LOOK.mist, p.x + rand(-0.3, 0.3) * k - s.dir.x * 2 * k, p.y + rand(-0.3, 0.3) * k - s.dir.y * 2 * k, p.z + rand(-0.3, 0.3) * k - s.dir.z * 2 * k, v.x * 0.05, v.y * 0.05, v.z * 0.05, 0.5 * k, 1.3 * k, rand(0.25, 0.45), STEAM.hot, STEAM.mid)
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

  private impact(s: Shot, at: Vector3, ground: boolean) {
    const fx = this.fx
    const vfx = this.vfx
    const d = at.distanceTo(fx.listener)
    switch (s.kind) {
      case 'fire':
        // 爆炎彈：一顆火球炸開、一根火柱竄上去，火舌和碎石往外噴
        vfx.blast(at, 3.9, FIRE, { ground, pillar: true, smoke: false, shake: s.local ? 0.5 : 0.24 })
        this.spray(at, c.copy(s.dir).negate(), 18, 20, FIRE)
        if (ground) vfx.decal('crack', at.x, at.z, 4.6, 8, FIRE.mid, FIRE.dark, { sides: 7, heat: 1.5 })
        else fx.debris(at, 7, 10, { size: 1 })
        this.audio.boom(at, 1.5, 'fire', s.local ? 0 : MATE)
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
        this.spray(at, c, 20, 20, FROST)
        vfx.pillar(a.set(at.x, ground ? 0 : at.y - 1, at.z), { r0: 0.7, r1: 1.6, h0: 8, h1: 20, life: 0.5, pal: FROST, pow: 1.4, rag: 0.9, cut: 0.42, tile: [3, 1.4], scroll: [0.3, 3], ends: [0, 0.55], alpha: 0.6 })
        fx.debris(at, 12, 11, { color: 0xcfeeff, size: 1 })
        fx.ring(at, 0.6, 9, 0.4, 0x8fe0ff, { width: 0.22, glow: 3, face: !ground })
        if (ground) {
          vfx.spikeRing(ICE, at.x, at.z, 3.4, 9, 2.6, 0.6, { wave: 0.15, hold: 0.9, lean: 0.6 })
          vfx.wave(at, 0.8, 9, 0.5, FROST, { height: 2.6 })
        }
        this.post.ripple(at, 14, 0.4, 0.6)
        this.audio.boom(at, 1.3, 'ice', s.local ? 0 : MATE)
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
        this.spray(at, c, 40, 30, FROST)
        vfx.spikeRing(ICE, at.x, at.z, 6.5, 14, 5.4, 1.1, { wave: 0.22, hold: 2.2, lean: 0.55 })
        vfx.spikeRing(ICE, at.x, at.z, 10.5, 16, 2.8, 0.7, { wave: 0.3, delay: 0.12, hold: 1.7, lean: 0.75 })
        vfx.wave(a.set(at.x, 0.2, at.z), 2, 22, 0.75, FROST, { height: 5 })
        vfx.decal('frost', at.x, at.z, 16, 12, FROST.hot, FROST.mid)
        vfx.smoke(at, 8, 2.6, STEAM, 4, 1.6, 0, LOOK.mist)
        fx.debris(at, 26, 15, { color: 0xcfeeff, size: 1.3 })
        fx.ring(a.set(at.x, 0.3, at.z), 1, 24, 0.6, 0x8fe0ff, { width: 0.24, glow: 3.2 })
        fx.light(at, 0x58d0ff, 420, 0.6, 60)
        this.post.ripple(at, 34, 0.6, 0.9)
        this.post.jolt(0.55 * near, 0.4 * near, at)
        if (!(s.local && this.post.impact(0x9fe6ff))) this.post.glare(0x9fe6ff, 0.26 * near)
        fx.quake(0.5, 0.8, at)
        if (s.local || near > 0.5) fx.freeze(0.08)
        this.audio.boom(at, 2.2, 'ice', s.local ? 0 : MATE)
        break
      }
      case 'spear': {
        // 聖光槍：打中的地方降下一道光柱，十字的光、羽毛往上飄
        vfx.holy(at, 2.6, { height: 44, life: 0.7, sigil: ground, shake: s.local ? 0.36 : 0.14 })
        this.spray(at, c.copy(s.dir).negate(), 18, 18, LIGHT)
        fx.flash(at, 4, 0xffc83a, 0.14, 2.6)
        vfx.sprite(LOOK.burst, at.x, at.y, at.z, 0, 0, 0, 4.4, 8.4, 0.28, LIGHT.hot, LIGHT.mid)
        // 十字的那一橫：對著鏡頭橫過去的兩道細光
        side.set(at.z - fx.listener.z, 0, fx.listener.x - at.x)
        if (side.lengthSq() < 1e-4) side.set(1, 0, 0)
        side.normalize()
        for (const k of [1, -1]) {
          vfx.pillar(at, { r0: 0.26, r1: 0.6, h0: 10, h1: 13, life: 0.34, pal: LIGHT, pow: 2.2, rag: 0.2, ends: [0, 0.6], fadeIn: 0.03, fadePow: 1.6, alpha: 0.8, dir: c.copy(side).multiplyScalar(k) })
        }
        fx.ring(at, 0.4, 7, 0.36, 0xffc83a, { face: true, width: 0.3, glow: 2.8 })
        // 槍插著的地方蓋上一個聖印（打在地上的話 `holy` 已經畫了一個）
        if (!ground) vfx.sigil(c.copy(at).addScaledVector(s.dir, -1.8), s.dir, 3.5, 0.95, LIGHT, { spin: 1.6, reveal: 0.09 })
        vfx.sparks(at, 22, 13, LIGHT, 0.22, 0.3)
        this.post.ripple(at, 12, 0.4, 0.5)
        fx.burst(at, 16, 0xfff3c0, { speed: 8, size: 0.22, life: 0.6, up: 2 })
        for (let i = 0; i < 10; i++) vfx.sprite(LOOK.petal, at.x, at.y, at.z, rand(-5, 5), rand(1, 7), rand(-5, 5), rand(0.28, 0.46), 0.16, rand(0.7, 1.2), LIGHT.hot, LIGHT.mid)
        this.audio.boom(at, 1.1, 'light', s.local ? 0 : MATE)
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
    for (const m of this.materials) m.dispose()
  }
}
