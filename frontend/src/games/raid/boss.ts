// 渾天巨像：浮在祭壇中央的石像。身體是幾圈繞著核心轉的星環，核心平常包在外殼裡（露出來時是弱點），
// 上面一張戴著星盤的面具，兩隻不相連的巨手負責出招。每一招的動作都照伺服器給的時間算（`atk`、`zones`），
// 所以每個人看到的手都在同一個時間砸下來。
import {
  AdditiveBlending,
  BoxGeometry,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OctahedronGeometry,
  PointLight,
  RingGeometry,
  ShaderMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  type Material,
  type Object3D,
  type Scene,
} from 'three'
import { clamp, wrapAngle, type BossAttack, type Zone } from './online'
import { rim } from './rig'
import { CORE_Y, PART } from './spec'

/** 每個階段能量的顏色：金、藍白、緋紅 */
const ENERGY = [0xffc061, 0x86b0ff, 0xff4660]

const wardVertex = /* glsl */ `
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vP;
  void main() {
    vN = normalize( normalMatrix * normal );
    vec4 mv = modelViewMatrix * vec4( position, 1.0 );
    vV = normalize( -mv.xyz );
    vP = position;
    gl_Position = projectionMatrix * mv;
  }
`
const wardFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uTime;
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vP;
  void main() {
    float f = pow( clamp( 1.0 - abs( dot( normalize( vN ), normalize( vV ) ) ), 0.0, 1.0 ), 2.0 );
    // 六角形的格子紋
    vec2 q = vec2( atan( vP.x, vP.z + 1e-5 ) * 4.0, vP.y * 0.55 );
    vec2 g = abs( fract( q + vec2( 0.0, floor( q.x ) * 0.5 ) ) - 0.5 );
    float cell = smoothstep( 0.42, 0.5, max( g.x, g.y ) );
    float sweep = 0.6 + 0.4 * sin( vP.y * 1.2 - uTime * 2.5 );
    gl_FragColor = vec4( uColor, ( f * 0.75 + cell * 0.35 * sweep ) * uAlpha );
  }
`

type Hand = {
  group: Group
  fingers: Group[]
  thumb: Group
  pos: Vector3
  goal: Vector3
  /** 往目標靠過去多快（1／秒）；砸下去的那一段很大（幾乎直接到位） */
  stiff: number
  yaw: number
  pitch: number
  roll: number
  curl: number
  goalYaw: number
  goalPitch: number
  goalRoll: number
  goalCurl: number
  side: number
}

type Piece = { object: Object3D; v: Vector3; w: Vector3; floor: number }

export type BossInput = {
  /** 比賽時間（毫秒） */
  clock: number
  /** 伺服器說的面向 */
  yaw: number
  phase: number
  exposed: boolean
  staggered: boolean
  immune: boolean
  atk: BossAttack | null
  zones: Zone[]
  /** 甦醒了多少（0 還在沉睡、1 完全醒了） */
  awake: number
  /** 被打倒後過了幾秒（還活著是 -1） */
  dead: number
  chilled: boolean
}

const ease = (t: number) => {
  t = clamp(t, 0, 1)
  return t * t * (3 - 2 * t)
}

export class Boss {
  readonly group = new Group()
  /** 現在的面向（畫面上的，慢慢轉向伺服器說的） */
  yaw = Math.PI
  /** 能量的顏色（特效跟著用） */
  readonly energy = new Color(ENERGY[0])
  /** 核心、頭、兩隻手現在的位置 */
  readonly core = new Vector3(0, CORE_Y, 0)
  readonly headPos = new Vector3(0, CORE_Y + 5.2, 0)
  private readonly torso = new Group()
  private readonly rings: Group[] = []
  private readonly petals: { pivot: Group; dir: Vector3 }[] = []
  private readonly spire: Mesh[] = []
  private readonly shoulders: Mesh[] = []
  private readonly head = new Group()
  private readonly disc = new Group()
  private readonly coreMesh: Mesh
  private readonly ward: Mesh
  private readonly wardMaterial: ShaderMaterial
  private readonly light: PointLight
  private readonly hands: Hand[] = []
  private readonly energyMaterial = new MeshBasicMaterial({ color: 0xffffff })
  private readonly coreMaterial = new MeshBasicMaterial({ color: 0xffffff })
  private readonly eyeMaterial = new MeshBasicMaterial({ color: 0xffffff })
  private readonly rimColor = new Color()
  private readonly geometries: BufferGeometry[] = []
  private readonly materials: Material[] = []
  private readonly pieces: Piece[] = []
  private readonly spheres: { part: number; c: Vector3; r: number }[] = []
  /** 上一次 `sweep` 碰到的距離 */
  hitT = 0
  private openK = 0
  private spin = 0
  private staggerK = 0
  private wardK = 0
  private flashK = 0
  /** 被重擊往後晃：多大、往哪邊、晃多久了 */
  private joltK = 0
  private joltX = 0
  private joltZ = 1
  private joltT = 0
  private broken = false
  private readonly tmp = new Vector3()
  private readonly tmp2 = new Vector3()
  private readonly color = new Color()

  constructor(scene: Scene) {
    scene.add(this.group)
    const stone = this.mat(new MeshStandardMaterial({ color: 0x40435c, roughness: 0.82, metalness: 0.12, flatShading: true }))
    const darkStone = this.mat(new MeshStandardMaterial({ color: 0x2a2c40, roughness: 0.9, flatShading: true }))
    const metal = this.mat(new MeshStandardMaterial({ color: 0xc09a55, roughness: 0.3, metalness: 0.95 }))
    for (const m of [stone, darkStone, metal]) rim(m, this.rimColor)
    const add = (parent: Object3D, mesh: Mesh, x = 0, y = 0, z = 0) => {
      mesh.position.set(x, y, z)
      mesh.castShadow = true
      parent.add(mesh)
      return mesh
    }

    // 基座：玩家走不進來的那一圈
    add(this.group, new Mesh(this.geo(new CylinderGeometry(7.6, 8.6, 0.7, 40)), darkStone), 0, 0.35, 0).receiveShadow = true
    add(this.group, new Mesh(this.geo(new CylinderGeometry(5.6, 6.6, 0.6, 40)), stone), 0, 1.0, 0).receiveShadow = true
    add(this.group, new Mesh(this.geo(new TorusGeometry(7.0, 0.12, 6, 60)), this.energyMaterial), 0, 0.74, 0).rotation.x = Math.PI / 2

    // 下半身：一節一節浮著的石塊，往上越來越窄
    for (let i = 0; i < 5; i++) {
      const top = 3.0 - i * 0.36
      const segment = add(this.group, new Mesh(this.geo(new CylinderGeometry(top - 0.34, top, 0.95, 6)), i % 2 ? stone : darkStone), 0, 1.9 + i * 1.08, 0)
      this.spire.push(segment)
      const band = new Mesh(this.geo(new TorusGeometry(top - 0.5, 0.07, 5, 24)), this.energyMaterial)
      band.rotation.x = Math.PI / 2
      band.position.y = 0.54
      segment.add(band)
    }

    this.torso.position.y = CORE_Y
    this.group.add(this.torso)

    // 核心和包著它的外殼（八片，露出核心時往外張開）
    this.coreMesh = add(this.torso, new Mesh(this.geo(new IcosahedronGeometry(1.75, 1)), this.coreMaterial))
    this.coreMesh.castShadow = false
    const petal = this.geo(new SphereGeometry(3.25, 8, 6, 0.04, Math.PI / 2 - 0.08, 0.05, Math.PI / 2 - 0.1))
    const lining = this.geo(new SphereGeometry(3.05, 8, 6, 0.1, Math.PI / 2 - 0.2, 0.12, Math.PI / 2 - 0.24))
    for (let i = 0; i < 8; i++) {
      const pivot = new Group()
      const upper = i < 4
      pivot.rotation.set(upper ? 0 : Math.PI, ((i % 4) * Math.PI) / 2 + (upper ? 0 : Math.PI / 2), 0)
      add(pivot, new Mesh(petal, stone))
      const inner = new Mesh(lining, metal)
      pivot.add(inner)
      this.torso.add(pivot)
      // 這一片朝外的方向（它那一個八分之一球的對角線）
      const dir = new Vector3(-1, 1, 1).normalize().applyEuler(pivot.rotation)
      this.petals.push({ pivot, dir })
    }

    // 星環：三圈（最後階段多一圈），各自繞不同的軸翻轉；環上嵌著幾顆發光的星
    const radii = [4.5, 5.35, 6.2, 7.1]
    for (let i = 0; i < radii.length; i++) {
      const ring = new Group()
      add(ring, new Mesh(this.geo(new TorusGeometry(radii[i], 0.2 - i * 0.015, 6, 72)), i % 2 ? stone : metal))
      const inlay = new Mesh(this.geo(new TorusGeometry(radii[i], 0.07, 5, 72)), this.energyMaterial)
      inlay.scale.z = 3.2
      ring.add(inlay)
      const gem = this.geo(new OctahedronGeometry(0.34, 0))
      for (let g = 0; g < 3 + i; g++) {
        const a = (g / (3 + i)) * Math.PI * 2
        add(ring, new Mesh(gem, this.energyMaterial), Math.cos(a) * radii[i], Math.sin(a) * radii[i], 0).castShadow = false
      }
      ring.rotation.set(0.5 + i * 0.9, i * 1.3, 0)
      this.rings.push(ring)
      this.torso.add(ring)
    }
    this.rings[3].visible = false

    // 肩：兩塊浮著的大石片
    const shoulder = this.geo(new OctahedronGeometry(1.6, 0))
    for (const side of [1, -1]) {
      const mesh = add(this.torso, new Mesh(shoulder, stone), side * 5.6, 2.5, -0.4)
      mesh.scale.set(1.5, 0.75, 1.1)
      mesh.rotation.z = side * -0.35
      this.shoulders.push(mesh)
      add(mesh, new Mesh(this.geo(new OctahedronGeometry(0.4, 0)), this.energyMaterial), 0, 0.65, 0.5).castShadow = false
    }

    // 頭：一張長長的面具，眼睛是兩道光；後面一個慢慢轉的星盤，兩邊一對彎月形的角
    this.head.position.y = 5.2
    this.torso.add(this.head)
    const mask = add(this.head, new Mesh(this.geo(new OctahedronGeometry(1, 1)), metal))
    mask.scale.set(1.0, 1.65, 0.75)
    add(this.head, new Mesh(this.geo(new OctahedronGeometry(1.06, 0)), stone), 0, 0.15, -0.35).scale.set(1.15, 1.5, 0.7)
    const eye = this.geo(new BoxGeometry(0.46, 0.1, 0.12))
    for (const side of [1, -1]) {
      const e = new Mesh(eye, this.eyeMaterial)
      e.position.set(side * 0.34, 0.2, 0.64)
      e.rotation.z = side * 0.28
      this.head.add(e)
    }
    add(this.head, new Mesh(this.geo(new OctahedronGeometry(0.2, 0)), this.energyMaterial), 0, 0.85, 0.52).castShadow = false
    const horn = this.geo(new TorusGeometry(1.5, 0.15, 6, 18, Math.PI * 0.8))
    for (const side of [1, -1]) {
      const h = add(this.head, new Mesh(horn, stone), side * 0.5, 0.9, -0.2)
      h.rotation.set(0, side > 0 ? 0 : Math.PI, side * 0.2 - Math.PI * 0.15)
    }
    this.disc.position.set(0, 0.5, -1.1)
    this.head.add(this.disc)
    const plate = this.mat(new MeshStandardMaterial({ color: 0xc09a55, roughness: 0.35, metalness: 0.9, side: DoubleSide }))
    rim(plate, this.rimColor)
    add(this.disc, new Mesh(this.geo(new RingGeometry(2.25, 2.6, 48)), plate))
    add(this.disc, new Mesh(this.geo(new RingGeometry(1.55, 1.68, 40)), plate))
    const tick = this.geo(new BoxGeometry(0.1, 0.62, 0.06))
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2
      const t = new Mesh(tick, i % 3 === 0 ? this.energyMaterial : plate)
      t.position.set(Math.sin(a) * 2.0, Math.cos(a) * 2.0, 0)
      t.rotation.z = -a
      this.disc.add(t)
    }

    // 無敵時罩著的結界
    this.wardMaterial = new ShaderMaterial({
      vertexShader: wardVertex,
      fragmentShader: wardFragment,
      uniforms: { uColor: { value: new Color() }, uAlpha: { value: 0 }, uTime: { value: 0 } },
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    })
    this.ward = new Mesh(this.geo(new SphereGeometry(8.2, 32, 20)), this.wardMaterial)
    this.ward.visible = false
    this.ward.renderOrder = 5
    this.torso.add(this.ward)

    this.light = new PointLight(0xffffff, 0, 60, 1.5)
    this.light.position.y = CORE_Y
    this.group.add(this.light)

    // 兩隻手
    const palm = this.geo(new BoxGeometry(2.4, 0.85, 2.3))
    const bone1 = this.geo(new BoxGeometry(0.5, 0.62, 1.05))
    bone1.translate(0, 0, 0.52)
    const bone2 = this.geo(new BoxGeometry(0.44, 0.52, 0.85))
    bone2.translate(0, 0, 0.42)
    const cuff = this.geo(new TorusGeometry(1.2, 0.24, 6, 16))
    const shard = this.geo(new ConeGeometry(0.95, 3.4, 6))
    const knuckle = this.geo(new BoxGeometry(2.1, 0.12, 0.16))
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1
      const group = new Group()
      group.scale.setScalar(1.3)
      add(group, new Mesh(palm, stone))
      add(group, new Mesh(knuckle, this.energyMaterial), 0, 0.44, 0.9).castShadow = false
      add(group, new Mesh(this.geo(new OctahedronGeometry(0.42, 0)), this.energyMaterial), 0, 0.5, -0.1).castShadow = false
      const fingers: Group[] = []
      for (let f = 0; f < 4; f++) {
        const base = new Group()
        base.position.set(-0.93 + f * 0.62, 0, 1.15)
        add(base, new Mesh(bone1, darkStone))
        const tip = new Group()
        tip.position.z = 1.07
        add(tip, new Mesh(bone2, stone))
        base.add(tip)
        group.add(base)
        fingers.push(base, tip)
      }
      const thumb = new Group()
      thumb.position.set(side * 1.25, -0.05, -0.2)
      thumb.rotation.y = side * 0.9
      add(thumb, new Mesh(bone1, darkStone))
      group.add(thumb)
      add(group, new Mesh(cuff, metal), 0, 0, -1.35)
      const tail = add(group, new Mesh(shard, darkStone), 0, 0, -3.4)
      tail.rotation.x = -Math.PI / 2
      this.group.add(group)
      this.hands.push({
        group,
        fingers,
        thumb,
        pos: new Vector3(side * 6.5, 1, -5),
        goal: new Vector3(),
        stiff: 6,
        yaw: Math.PI,
        pitch: 0,
        roll: 0,
        curl: 0.5,
        goalYaw: Math.PI,
        goalPitch: 0,
        goalRoll: 0,
        goalCurl: 0.5,
        side,
      })
    }

    // 打中判定用的球（位置每一格更新）
    for (const part of [PART.core, PART.body, PART.body, PART.body, PART.body, PART.head, PART.handL, PART.handR]) {
      this.spheres.push({ part, c: new Vector3(), r: 1 })
    }
  }

  private geo<T extends BufferGeometry>(g: T): T {
    this.geometries.push(g)
    return g
  }

  private mat<T extends Material>(m: T): T {
    this.materials.push(m)
    return m
  }

  /** 被打中時核心閃一下 */
  flash(amount = 1) {
    this.flashK = Math.min(1, this.flashK + amount)
  }

  /** 被重擊：整個身體往 (x, z) 的方向晃一下再彈回來 */
  jolt(amount: number, x: number, z: number) {
    const len = Math.hypot(x, z) || 1
    this.joltX = x / len
    this.joltZ = z / len
    this.joltK = Math.min(1.6, this.joltK + amount)
    this.joltT = 0
  }

  handPos(i: number): Vector3 {
    return this.hands[i].pos
  }

  /** 部位的位置（傷害數字、特效用） */
  partPos(part: number, out: Vector3): Vector3 {
    if (part === PART.head) return out.copy(this.headPos)
    if (part === PART.handL) return out.copy(this.hands[0].pos)
    if (part === PART.handR) return out.copy(this.hands[1].pos)
    return out.copy(this.core)
  }

  /** 身上隨機一個點（燒起來、結霜、觸電的特效） */
  randomPoint(out: Vector3): Vector3 {
    const a = Math.random() * Math.PI * 2
    const u = Math.random() * 2 - 1
    const s = Math.sqrt(1 - u * u)
    return out.set(Math.cos(a) * s * 4.4, u * 4.4, Math.sin(a) * s * 4.4).add(this.core)
  }

  /**
   * 半徑 `r` 的球從 `a` 飛到 `b`，路上最先碰到 boss 的哪裡；沒碰到回傳 -1。
   * 碰到的話 `out` 是碰到的那一點
   */
  sweep(a: Vector3, b: Vector3, r: number, out: Vector3): number {
    const d = this.tmp.subVectors(b, a)
    const len = d.length()
    if (len < 1e-6) return -1
    d.divideScalar(len)
    let best = Infinity
    let part = -1
    for (const s of this.spheres) {
      if (s.r <= 0) continue
      // 線段和球相交：解 |a + d t - c|² = (R + r)²
      const m = this.tmp2.subVectors(a, s.c)
      const bq = m.dot(d)
      const cq = m.lengthSq() - (s.r + r) ** 2
      if (cq > 0 && bq > 0) continue
      const disc = bq * bq - cq
      if (disc < 0) continue
      const t = Math.max(0, -bq - Math.sqrt(disc))
      if (t <= len && t < best) {
        best = t
        part = s.part
      }
    }
    if (part >= 0) {
      out.copy(a).addScaledVector(d, best)
      this.hitT = best
    }
    return part
  }

  /** 換階段：能量的顏色、多一圈星環 */
  private palette(phase: number, dt: number) {
    this.color.setHex(ENERGY[clamp(phase, 1, 3) - 1])
    this.energy.lerp(this.color, 1 - Math.exp(-dt * 1.5))
    this.rings[3].visible = phase >= 3 && !this.broken
  }

  update(dt: number, time: number, s: BossInput) {
    const k = 1 - Math.exp(-dt * 8)
    this.palette(s.phase, dt)
    const dead = s.dead >= 0
    const awake = dead ? 1 : s.awake
    const atk = dead || s.staggered ? null : s.atk
    const tau = atk ? (s.clock - atk.t0) / Math.max(1, atk.w) : 0

    // 面向
    if (!dead) this.yaw = wrapAngle(this.yaw + wrapAngle(s.yaw - this.yaw) * Math.min(1, dt * 6))
    this.torso.rotation.y = this.yaw
    this.staggerK += ((s.staggered && !dead ? 1 : 0) - this.staggerK) * (1 - Math.exp(-dt * 5))
    const st = this.staggerK
    this.openK += ((s.exposed && !dead ? 1 : 0) - this.openK) * (1 - Math.exp(-dt * 6))
    this.flashK = Math.max(0, this.flashK - dt * 7)

    // 出招時的氣勢：蓄力的時候星環越轉越快、核心越來越亮
    let charge = 0
    if (atk) {
      if (atk.kind === 'nova') charge = clamp(tau / 6500, 0, 1)
      else if (atk.kind === 'beam') charge = clamp(tau / 1500, 0, 1) * (tau < 1500 ? 1 : 0.6)
      else charge = clamp(tau / 900, 0, 1) * 0.45
    }
    const shake = dead && s.dead < 2.2 ? s.dead / 2.2 : 0

    // 身體：浮著、微微上下；沉睡時沉下去，癱瘓時垂下來
    const bob = Math.sin(time * 0.9) * 0.22 * awake * (1 - st)
    this.torso.position.y = CORE_Y - (1 - awake) * 2.6 - st * 1.5 + bob + (shake ? (Math.random() - 0.5) * shake * 0.5 : 0)
    // 被重擊：往後晃再彈回來
    this.joltT += dt
    this.joltK *= Math.exp(-dt * 4.5)
    const jolt = this.joltK * Math.cos(this.joltT * 21)
    this.torso.position.x = (shake ? (Math.random() - 0.5) * shake * 0.6 : 0) + this.joltX * jolt * 0.5
    this.torso.position.z = this.joltZ * jolt * 0.5
    this.torso.rotation.x = st * 0.22 + this.joltZ * jolt * 0.045
    this.torso.rotation.z = -this.joltX * jolt * 0.045
    this.core.set(this.torso.position.x, this.torso.position.y, this.torso.position.z)

    const speed = (0.35 + s.phase * 0.2 + charge * (atk?.kind === 'nova' ? 5 : 1.6) + shake * 6) * awake * (1 - st * 0.93) * (s.chilled ? 0.6 : 1)
    this.spin += dt * speed
    if (!this.broken) {
      for (let i = 0; i < this.rings.length; i++) {
        const ring = this.rings[i]
        const dir = i % 2 ? -1 : 1
        ring.rotation.x = 0.5 + i * 0.9 + this.spin * dir * (0.8 - i * 0.12)
        ring.rotation.y = i * 1.3 + this.spin * 0.55 * dir
      }
      for (const p of this.petals) {
        p.pivot.position.copy(p.dir).multiplyScalar(this.openK * 1.9)
        p.pivot.scale.setScalar(1 - this.openK * 0.12)
      }
      for (let i = 0; i < this.shoulders.length; i++) {
        const m = this.shoulders[i]
        m.position.y = 2.5 + Math.sin(time * 1.1 + i * 2.1) * 0.25 * awake - st * 1.2
        m.rotation.x = Math.sin(time * 0.7 + i) * 0.1
      }
      // 頭：盯著人看；癱瘓、沉睡時垂下來，放流星時仰頭
      const lookUp = atk?.kind === 'meteors' ? ease(tau / 700) : 0
      const hx = 0.22 + (1 - awake) * 0.55 + st * 0.6 - lookUp * 0.7
      this.head.rotation.x += (hx - this.head.rotation.x) * k
      this.head.position.y = 5.2 + Math.sin(time * 1.3) * 0.12 * awake - st * 0.5
      this.disc.rotation.z = time * 0.25 * awake
    }
    this.headPos.set(this.core.x, this.torso.position.y + this.head.position.y, 0)
    for (let i = 0; i < this.spire.length; i++) {
      const seg = this.spire[i]
      seg.rotation.y = this.spin * (i % 2 ? -0.5 : 0.5) + i
      seg.position.y = 1.9 + i * 1.08 * (0.82 + 0.18 * awake) + Math.sin(time * 1.2 + i * 0.8) * 0.06 * awake - st * i * 0.1
    }

    // 顏色和光
    const flicker = st > 0.5 ? 0.55 + 0.45 * Math.sin(time * 31) * Math.sin(time * 17) : 1
    const level = (0.25 + 0.75 * awake) * flicker
    this.energyMaterial.color.copy(this.energy).multiplyScalar((1.3 + charge * 2.2 + shake * 3) * level)
    const corePower = (2.0 + this.openK * 1.8 + charge * 2.2 + this.flashK * 1.1 + Math.sin(time * 3) * 0.25) * level
    this.coreMaterial.color.copy(this.energy).lerp(this.color.setRGB(1, 1, 1), 0.35 + this.openK * 0.25 + this.flashK * 0.15).multiplyScalar(corePower)
    if (s.chilled) this.coreMaterial.color.lerp(this.color.setRGB(0.6, 1.6, 2.4), 0.35)
    this.eyeMaterial.color.copy(this.energy).multiplyScalar((2.2 + charge * 4) * level * (1 - st * 0.8))
    this.rimColor.copy(this.energy).multiplyScalar(0.3 + charge * 0.4 + this.flashK * 0.18)
    const dying = dead ? Math.max(0, 1 - Math.max(0, s.dead - 2.2) / 0.6) : 1
    this.coreMesh.scale.setScalar((1 + Math.sin(time * 3) * 0.05 + charge * 0.35 + this.openK * 0.15) * dying)
    this.coreMesh.rotation.set(time * 0.6, time * 0.9, 0)
    this.light.color.copy(this.energy)
    this.light.intensity = (50 + this.openK * 70 + charge * 130 + this.flashK * 30) * level * dying
    this.light.position.copy(this.core)

    this.wardK += ((s.immune && awake > 0.9 && !dead ? 1 : 0) - this.wardK) * (1 - Math.exp(-dt * 4))
    this.ward.visible = this.wardK > 0.02
    if (this.ward.visible) {
      this.wardMaterial.uniforms.uAlpha.value = this.wardK
      this.wardMaterial.uniforms.uTime.value = time
      ;(this.wardMaterial.uniforms.uColor.value as Color).copy(this.energy).multiplyScalar(1.6)
    }

    if (dead && s.dead >= 2.2 && !this.broken) this.shatter()
    this.updatePieces(dt)
    this.updateHands(dt, time, s, atk, tau, awake, dead)
    this.updateSpheres(s.exposed && !dead, dead)
  }

  /** 手在 boss 面向的座標系裡的位置（`right` 往它的右邊、`up`、`front` 往它面前）換成世界座標 */
  private local(right: number, up: number, front: number, out: Vector3): Vector3 {
    const sin = Math.sin(this.yaw)
    const cos = Math.cos(this.yaw)
    return out.set(-cos * right + sin * front, up, sin * right + cos * front)
  }

  private updateHands(dt: number, time: number, s: BossInput, atk: BossAttack | null, tau: number, awake: number, dead: boolean) {
    const circles = atk ? s.zones.filter((z) => z.a === atk.id && z.k === 'circle').sort((a, b) => a.t1 - b.t1) : []
    const sectors = atk ? s.zones.filter((z) => z.a === atk.id && z.k === 'sector').sort((a, b) => a.t1 - b.t1) : []
    for (let i = 0; i < 2; i++) {
      const h = this.hands[i]
      const side = h.side
      // 平常：浮在身體兩側、慢慢上下
      this.local(side * 8, 7.2 + Math.sin(time * 1.1 + i * 2.4) * 0.5, 3, h.goal)
      h.goalYaw = this.yaw - side * 0.35
      h.goalPitch = -0.25
      h.goalRoll = side * 0.25
      h.goalCurl = 0.3 + Math.sin(time * 0.8 + i) * 0.08
      h.stiff = 5

      if (dead) {
        h.goal.set(h.pos.x, 0.75, h.pos.z)
        h.goalPitch = 0
        h.goalRoll = side * 0.2
        h.goalCurl = 0.15
        h.stiff = 3.5
      } else if (awake < 1) {
        // 沉睡：手垂在基座旁邊
        const rest = this.local(side * 7.5, 0.9, 4.5, this.tmp)
        h.goal.lerp(rest, 1 - awake)
        h.goalPitch *= awake
        h.goalCurl = 0.55 * (1 - awake) + h.goalCurl * awake
      } else if (s.staggered) {
        this.local(side * 9, 0.85, 6.5, h.goal)
        h.goalYaw = this.yaw - side * 0.9
        h.goalPitch = 0
        h.goalRoll = side * 0.5
        h.goalCurl = 0.08
        h.stiff = 4
      } else if (atk) {
        const lead = i === atk.hand
        switch (atk.kind) {
          case 'slam': {
            // 每一個紅圈一隻手：舉到上空握拳、停一下、砸下去
            const zone = circles[lead ? 0 : 1]
            if (!zone || zone.k !== 'circle' || s.clock > zone.t1 + 750) break
            const p = (s.clock - zone.t0) / Math.max(1, zone.t1 - zone.t0)
            h.goalYaw = Math.atan2(zone.x, zone.z)
            h.goalCurl = 1
            h.goalPitch = 0
            h.goalRoll = 0
            if (p < 0.82) {
              h.goal.set(zone.x, 13.5 + Math.sin(time * 40) * 0.12 * ease((p - 0.4) * 3), zone.z)
              h.stiff = 7
            } else if (p < 1) {
              const drop = ((p - 0.82) / 0.18) ** 2
              h.goal.set(zone.x, 13.5 - 12.3 * drop, zone.z)
              h.stiff = 60
            } else {
              h.goal.set(zone.x, 1.2, zone.z)
              h.stiff = 60
            }
            break
          }
          case 'sweep': {
            // 手立起來像刀一樣，從一邊掃到另一邊，伺服器判定的那一刻正好掃到中間
            const zone = sectors[lead ? 0 : 1]
            if (!zone || zone.k !== 'sector' || s.clock > zone.t1 + 600) break
            const span = Math.max(1, zone.t1 - zone.t0)
            const p = (s.clock - zone.t0) / span
            const from = zone.yaw + side * -1 * (zone.half + 0.25)
            const to = zone.yaw + side * (zone.half + 0.25)
            const swing = ease((p - 0.82) / 0.36)
            const a = from + (to - from) * swing
            const radius = 12 + 4 * Math.sin(Math.PI * swing)
            h.goal.set(Math.sin(a) * radius, p < 0.82 ? 3.4 : 1.9, Math.cos(a) * radius)
            h.goalYaw = a
            h.goalPitch = 0
            h.goalRoll = side * 1.5
            h.goalCurl = 0
            h.stiff = p < 0.82 ? 6 : 40
            break
          }
          case 'bolts': {
            this.local(side * 6.5, 12 + Math.sin(tau / 80 + i * 3) * 0.4, 3.5, h.goal)
            h.goalPitch = -1.2
            h.goalRoll = 0
            h.goalCurl = 0.05
            h.stiff = 7
            break
          }
          case 'beam': {
            const zone = s.zones.find((z) => z.a === atk.id && z.k === 'beam')
            if (lead && zone && zone.k === 'beam') {
              // 這隻手當稜鏡：核心的光打到手上，再從手掌射出去
              const p = clamp((s.clock - zone.t1) / Math.max(1, zone.t2 - zone.t1), 0, 1)
              const a = zone.yaw0 + (zone.yaw1 - zone.yaw0) * p
              h.goal.set(Math.sin(a) * 7.2, 1.9, Math.cos(a) * 7.2)
              h.goalYaw = a
              h.goalPitch = -1.5
              h.goalRoll = 0
              h.goalCurl = 0
              h.stiff = s.clock < zone.t1 ? 6 : 30
            } else {
              this.local(side * 3.6, 9, 5, h.goal)
              h.goalYaw = this.yaw + side * 1.5
              h.goalPitch = -1.3
              h.goalCurl = 0.15
            }
            break
          }
          case 'rings': {
            // 兩隻手一起捶地：找最近的那一圈震波的時間
            let next = Infinity
            for (const z of s.zones) if (z.a === atk.id && z.k === 'ring' && z.t1 > s.clock - 260 && z.t1 < next) next = z.t1
            const until = next - s.clock
            const up = until > 650 ? 1 : until > 130 ? 1 : until > 0 ? (until / 130) ** 2 : 0
            this.local(side * 6.2, 1.3 + up * 9.5, 5.2, h.goal)
            h.goalPitch = 0
            h.goalRoll = 0
            h.goalCurl = 1
            h.stiff = until > 130 ? 7 : 55
            break
          }
          case 'meteors': {
            this.local(side * 6 + Math.sin(tau / 400 + i * 2) * 0.8, 16.5, 1 + Math.cos(tau / 400 + i * 2) * 0.8, h.goal)
            h.goalPitch = -1.5
            h.goalRoll = side * -0.4
            h.goalCurl = 0
            break
          }
          case 'spokes': {
            const zone = s.zones.find((z) => z.a === atk.id && z.k === 'spokes')
            const turn = zone && zone.k === 'spokes' ? (zone.av * Math.max(0, s.clock - zone.t1)) / 1000 : 0
            const a = this.yaw + side * (Math.PI / 2) + turn
            h.goal.set(Math.sin(a) * 8.5, 8.6, Math.cos(a) * 8.5)
            h.goalYaw = a
            h.goalPitch = -1.5
            h.goalRoll = 0
            h.goalCurl = 0
            h.stiff = 9
            break
          }
          case 'adds': {
            if (!lead) break
            this.local(side * 2.5, 15.5, 4.5, h.goal)
            h.goalPitch = -1.4
            h.goalCurl = tau > 600 ? 1 : 0
            h.stiff = 7
            break
          }
          case 'nova': {
            // 雙手合在核心前面蓄力，炸開的那一刻往兩邊甩開
            const burst = tau > 6500
            const p = clamp(tau / 6500, 0, 1)
            const tremble = Math.sin(time * 45 + i) * 0.15 * p
            if (burst) this.local(side * 10.5, 11.5, 2, h.goal)
            else this.local(side * (1.7 + (1 - ease(tau / 900)) * 5) + tremble, 9 + tremble, 5.4, h.goal)
            h.goalYaw = this.yaw
            h.goalPitch = -1.5
            h.goalRoll = burst ? 0 : side * 1.45
            h.goalCurl = burst ? 0 : 0.1
            h.stiff = burst ? 14 : 6
            break
          }
        }
      }

      const move = 1 - Math.exp(-dt * h.stiff)
      h.pos.lerp(h.goal, move)
      const turn = 1 - Math.exp(-dt * Math.max(6, h.stiff * 0.6))
      h.yaw = wrapAngle(h.yaw + wrapAngle(h.goalYaw - h.yaw) * turn)
      h.pitch += (h.goalPitch - h.pitch) * turn
      h.roll += (h.goalRoll - h.roll) * turn
      h.curl += (h.goalCurl - h.curl) * turn
      h.group.position.copy(h.pos)
      h.group.rotation.set(h.pitch, h.yaw, h.roll, 'YXZ')
      for (let f = 0; f < h.fingers.length; f++) h.fingers[f].rotation.x = h.curl * (f % 2 ? 1.25 : 1.1)
      h.thumb.rotation.x = h.curl * 0.9
    }
  }

  private updateSpheres(exposed: boolean, dead: boolean) {
    const s = this.spheres
    if (dead) {
      for (const sphere of s) sphere.r = 0
      return
    }
    // 核心露出來時，外殼那一顆球換成核心（不然永遠先打到外殼）
    s[0].c.copy(this.core)
    s[0].r = exposed ? 2.5 : 0
    s[1].c.copy(this.core)
    s[1].r = exposed ? 0 : 4.5
    for (let i = 0; i < 3; i++) {
      s[2 + i].c.set(0, 2.4 + i * 1.9, 0)
      s[2 + i].r = 2.7 - i * 0.3
    }
    s[5].c.copy(this.headPos)
    s[5].r = 2
    s[6].c.copy(this.hands[0].pos)
    s[6].r = 2.6
    s[7].c.copy(this.hands[1].pos)
    s[7].r = 2.6
  }

  /** 被打倒：星環、外殼、頭、肩各自飛出去掉到地上 */
  private shatter() {
    this.broken = true
    this.ward.visible = false
    const launch = (object: Object3D, speed: number, floor: number) => {
      this.group.attach(object)
      const v = new Vector3(object.position.x, 0, object.position.z)
      if (v.lengthSq() < 0.01) v.set(Math.random() - 0.5, 0, Math.random() - 0.5)
      v.normalize().multiplyScalar(speed * (0.5 + Math.random()))
      v.y = 4 + Math.random() * 8
      this.pieces.push({ object, v, w: new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(5), floor })
    }
    for (let i = 0; i < this.rings.length; i++) if (this.rings[i].visible) launch(this.rings[i], 7 + i * 2, 0.4)
    for (const p of this.petals) launch(p.pivot, 13, 1.2)
    for (const m of this.shoulders) launch(m, 9, 0.9)
    launch(this.head, 3, 1.3)
  }

  private updatePieces(dt: number) {
    for (const p of this.pieces) {
      if (p.object.position.y <= p.floor && p.v.y <= 0) continue
      p.v.y -= 22 * dt
      p.object.position.addScaledVector(p.v, dt)
      p.object.rotation.x += p.w.x * dt
      p.object.rotation.y += p.w.y * dt
      p.object.rotation.z += p.w.z * dt
      if (p.object.position.y < p.floor) {
        p.object.position.y = p.floor
        if (p.v.y < -6) {
          p.v.y *= -0.25
          p.v.x *= 0.5
          p.v.z *= 0.5
          p.w.multiplyScalar(0.4)
        } else {
          p.v.set(0, 0, 0)
        }
      }
    }
  }

  dispose() {
    for (const g of this.geometries) g.dispose()
    for (const m of this.materials) m.dispose()
    this.energyMaterial.dispose()
    this.coreMaterial.dispose()
    this.eyeMaterial.dispose()
    this.wardMaterial.dispose()
    this.group.removeFromParent()
  }
}
