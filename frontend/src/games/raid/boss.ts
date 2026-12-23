// 渾天巨像怎麼動。長什麼樣子在 `colossus.ts`（一個網格、一組骨頭），這裡每一格擺好每根骨頭：
// 花瓣開合、環繞著轉、下襬飄、頭看人、兩隻手出招。每一招的動作都照伺服器給的時間算（`atk`、`zones`），
// 所以每個人看到的手都在同一個時間砸下來。
import {
  AdditiveBlending,
  Bone,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  IcosahedronGeometry,
  Matrix4,
  Mesh,
  PointLight,
  Quaternion,
  ShaderMaterial,
  Skeleton,
  SkinnedMesh,
  SphereGeometry,
  Vector3,
  type Object3D,
  type Scene,
} from 'three'
import { FINGERS, PETALS, RINGS, ROBES, unpack, type Colossus } from './colossus'
import { clamp, wrapAngle, type BossAttack, type Zone } from './online'
import { CORE_Y, HEAD_Y, PART } from './spec'

/** 每個階段能量的顏色（金、藍白、緋紅）、鏡頭這一側的補光、裂開多少 */
const ENERGY = [0xffb04a, 0x86b0ff, 0xff4660]
const FILL = [0xe8c9e6, 0xb4caff, 0xd8a4b0]
const FILL_POWER = [1.15, 1.2, 1]
const VEIN = [0, 0.45, 1]
/** 刻紋多亮：藍光和紅光看起來比金光暗 */
const ETCH = [1.5, 2.4, 2.6]

// 能量的光（結界、下襬裡面的光柱、星核）共用的頂點著色器
const lightVertex = /* glsl */ `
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
// 結界：看得到的是邊緣和一格一格的稜線，正中間是空的（不然巨像整場都泡在黃光裡）
const wardFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uTime;
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vP;
  float hex( vec2 p ) {
    p = abs( p );
    return max( dot( p, vec2( 0.5, 0.8660254 ) ), p.x );
  }
  void main() {
    float f = 1.0 - abs( dot( normalize( vN ), normalize( vV ) ) );
    vec2 q = vec2( atan( vP.x, vP.z + 1e-5 ) * 7.0, asin( clamp( vP.y, -1.0, 1.0 ) ) * 7.5 );
    vec2 s = vec2( 1.0, 1.7320508 );
    vec4 c = vec4( mod( q, s ), mod( q + s * 0.5, s ) ) - vec4( s, s ) * 0.5;
    float e = min( hex( c.xy ), hex( c.zw ) );
    float line = smoothstep( 0.44, 0.495, e );
    float sweep = pow( 0.5 + 0.5 * sin( vP.y * 5.0 - uTime * 2.2 ), 3.0 );
    float a = pow( f, 6.0 ) * 0.6 + line * ( pow( f, 3.0 ) * 0.45 + 0.03 * sweep );
    gl_FragColor = vec4( uColor, a * uAlpha * smoothstep( 1.0, 0.8, abs( vP.y ) ) );
  }
`
const columnFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uTime;
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vP;
  void main() {
    float f = abs( dot( normalize( vN ), normalize( vV ) ) );
    float a = atan( vP.x, vP.z );
    float streak = 0.55 + 0.45 * sin( a * 9.0 + sin( vP.y * 0.8 - uTime * 2.0 ) * 1.4 ) * sin( a * 5.0 - vP.y * 1.3 + uTime * 3.1 );
    gl_FragColor = vec4( uColor, f * f * streak * uAlpha );
  }
`
// 星核：翻騰的表面，熱的地方發白，邊緣是能量的顏色
const starFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uTime;
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vP;
  float h3( vec3 p ) {
    p = fract( p * 0.3183099 + 0.1 );
    p *= 17.0;
    return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
  }
  float n3( vec3 x ) {
    vec3 i = floor( x );
    vec3 f = fract( x );
    f = f * f * ( 3.0 - 2.0 * f );
    return mix(
      mix( mix( h3( i ), h3( i + vec3( 1, 0, 0 ) ), f.x ), mix( h3( i + vec3( 0, 1, 0 ) ), h3( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
      mix( mix( h3( i + vec3( 0, 0, 1 ) ), h3( i + vec3( 1, 0, 1 ) ), f.x ), mix( h3( i + vec3( 0, 1, 1 ) ), h3( i + vec3( 1, 1, 1 ) ), f.x ), f.y ),
      f.z
    );
  }
  void main() {
    float f = clamp( dot( normalize( vN ), normalize( vV ) ), 0.0, 1.0 );
    float n = n3( vP * 2.2 + vec3( 0.0, -uTime * 0.7, uTime * 0.3 ) ) * 0.65 + n3( vP * 5.1 - vec3( uTime * 0.6, 0.0, 0.0 ) ) * 0.35;
    float hot = smoothstep( 0.3, 0.75, n ) * ( 0.35 + 0.65 * f );
    vec3 c = uColor * ( 0.45 + 1.1 * hot ) + vec3( dot( uColor, vec3( 0.4 ) ) ) * hot * hot * 0.9;
    gl_FragColor = vec4( c * uAlpha, 1.0 );
  }
`

type Light = Mesh<BufferGeometry, ShaderMaterial>

/** 能量的光；`sheer` 是透明疊加的（光柱、結界），不然就是實心的（星核） */
function glowing(fragmentShader: string, geometry: BufferGeometry, sheer: boolean): Light {
  const material = new ShaderMaterial({
    vertexShader: lightVertex,
    fragmentShader,
    uniforms: { uColor: { value: new Color() }, uAlpha: { value: 0 }, uTime: { value: 0 } },
    ...(sheer ? { blending: AdditiveBlending, transparent: true, depthWrite: false, side: DoubleSide } : {}),
  })
  return new Mesh(geometry, material)
}

/** 開場先編好著色器用的樣本（結界要等牠第一次無敵才看得到）；幾何體要有法線，編出來的版本才和真的一樣 */
export function bossSamples(): Object3D[] {
  const ball = new IcosahedronGeometry(1, 0)
  return [glowing(starFragment, ball, false), glowing(columnFragment, ball, true), glowing(wardFragment, ball, true)]
}

type Hand = {
  palm: Object3D
  forearm: Object3D
  elbow: Object3D
  arm: Object3D
  /** 手指（一根三節）、拇指（兩節）和它們站好時的方向 */
  fingers: { node: Object3D; rest: Quaternion; k: number }[]
  thumb: { node: Object3D; rest: Quaternion }[]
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

/** 站好的位置上再加一點動作的骨頭；`a` 是它自己的節拍 */
type Sway = { node: Object3D; pos: Vector3; rest: Quaternion; a: number }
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
  /** 吼叫（開打、換階段）：負的是雙手往胸口收、正的是兩手甩開、仰頭（-1～1）；正在出招的話招式優先 */
  roar: number
  chilled: boolean
}

const ease = (t: number) => {
  t = clamp(t, 0, 1)
  return t * t * (3 - 2 * t)
}
/** 被打倒之後撐幾秒才整個炸開（game.ts 的 `deathFx` 照這個時間炸） */
export const FALL_TIME = 2.2
const X = new Vector3(1, 0, 0)
const Y = new Vector3(0, 1, 0)
const DOWN = new Vector3(0, -1, 0)
/** 腰離地多高；頭在核心上面多高 */
const HIPS = 7.45
const NECK = HEAD_Y - CORE_Y
/** 上臂、前臂多長；肩膀的關節在身體的哪裡（往外、往上、往前）；手腕在手掌後面多遠 */
const UPPER = 4.7
const LOWER = 5.4
const SOCKET = new Vector3(7.5, 2.1, -0.1)
const WRIST = 2.2
/** 握拳時三節手指各彎多少 */
const GRIP = [1.32, 1.5, 1.05]
/** 三圈環平常各歪多少（不會掃到頭和下襬） */
const TILT = [0.34, -0.5, 0.6, 0.26]

export class Boss {
  readonly group = new Group()
  /** 現在的面向（畫面上的，慢慢轉向伺服器說的） */
  yaw = Math.PI
  /** 能量的顏色（特效跟著用） */
  readonly energy = new Color(ENERGY[0])
  /** 核心、頭、兩隻手現在的位置 */
  readonly core = new Vector3(0, CORE_Y, 0)
  readonly headPos = new Vector3(0, HEAD_Y, 0)
  private model: Colossus
  private readonly nodes = new Map<string, Bone>()
  private readonly mesh: SkinnedMesh
  private readonly hips: Object3D
  private readonly torso: Object3D
  private readonly head: Object3D
  private readonly corona: Object3D
  private readonly astrolabe: Object3D
  private readonly rings: Object3D[]
  private readonly robes: Sway[] = []
  private readonly petals: (Sway & { lower: boolean })[] = []
  private readonly shoulders: Sway[] = []
  private readonly star: Light
  private readonly column: Light
  private readonly ward: Light
  private readonly light: PointLight
  private readonly hands: Hand[] = []
  private readonly pieces: Piece[] = []
  private readonly spheres: { part: number; c: Vector3; r: number }[] = []
  /** 上一次 `sweep` 碰到的距離 */
  hitT = 0
  private openK = 0
  private spin = 0
  private hipYaw = Math.PI
  private staggerK = 0
  private wardK = 0
  private flashK = 0
  /** 吼叫、垂死掙扎時兩手甩開、仰頭多少 */
  private roarK = 0
  /** 環失控亂轉多少（「蝕」蓄力時）、最後一圈長出來多少 */
  private wildK = 0
  private lastRing = 0
  private readonly fill = new Color(FILL[0])
  private fillPower = FILL_POWER[0]
  private etch = ETCH[0]
  /** 被重擊往後晃：多大、往哪邊、晃多久了 */
  private joltK = 0
  private joltX = 0
  private joltZ = 1
  private joltT = 0
  private broken = false
  private readonly tmp = new Vector3()
  private readonly tmp2 = new Vector3()
  private readonly wrist = new Vector3()
  private readonly socket = new Vector3()
  private readonly bend = new Vector3()
  private readonly quat = new Quaternion()
  private readonly quat2 = new Quaternion()
  private readonly basis = new Matrix4()
  private readonly color = new Color()

  /** `model` 是開場做好的模型，每一場共用（不歸這裡收） */
  constructor(scene: Scene, model: Colossus) {
    this.model = model
    scene.add(this.group)
    for (const j of model.joints) {
      const node = new Bone()
      const { pos, quat } = unpack(j.at)
      node.position.copy(pos)
      node.quaternion.copy(quat)
      ;(j.parent ? this.node(j.parent) : this.group).add(node)
      this.nodes.set(j.id, node)
    }
    // 頂點寫的就是骨頭自己的座標，不用再換一次
    const bones = model.bones.map((id) => this.node(id))
    this.mesh = new SkinnedMesh(model.geometry, model.skin.material)
    this.mesh.bind(new Skeleton(bones, bones.map(() => new Matrix4())), new Matrix4())
    this.mesh.frustumCulled = false
    this.mesh.castShadow = this.mesh.receiveShadow = true
    this.group.add(this.mesh)
    model.skin.vein.value = VEIN[0]

    this.hips = this.node('hips')
    this.torso = this.node('torso')
    this.head = this.node('head')
    this.corona = this.node('corona')
    this.astrolabe = this.node('astrolabe')
    this.rings = RINGS.map((_, i) => this.node(`ring${i}`))
    this.rings[3].scale.setScalar(0)
    const sway = (id: string, a: number): Sway => {
      const node = this.node(id)
      return { node, pos: node.position.clone(), rest: node.quaternion.clone(), a }
    }
    for (let i = 0; i < ROBES; i++) this.robes.push(sway(`robe${i}`, i * 0.8), sway(`tasset${i}`, i * 0.8 + 2))
    for (let i = 0; i < PETALS; i++) this.petals.push({ ...sway(`lower${i}`, i), lower: true }, { ...sway(`upper${i}`, i + 0.5), lower: false })
    this.shoulders.push(sway('shoulder0', 0), sway('shoulder1', 2.1))

    this.star = glowing(starFragment, new IcosahedronGeometry(1.9, 5), false)
    this.torso.add(this.star)
    this.column = glowing(columnFragment, new CylinderGeometry(1.5, 2.1, 6.2, 28, 1, true), true)
    this.column.position.y = 4.4
    this.column.renderOrder = 4
    this.group.add(this.column)
    // 無敵時罩著的結界：一顆蛋形的殼
    this.ward = glowing(wardFragment, new SphereGeometry(1, 40, 28), true)
    this.ward.scale.set(10.2, 12.6, 10.2)
    this.ward.position.y = 12.2
    this.ward.visible = false
    this.ward.renderOrder = 5
    this.group.add(this.ward)

    this.light = new PointLight(0xffffff, 0, 60, 1.5)
    this.light.position.y = CORE_Y
    this.group.add(this.light)

    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1
      const joint = (id: string) => ({ node: this.node(id), rest: this.node(id).quaternion.clone() })
      this.hands.push({
        palm: this.node(`palm${i}`),
        forearm: this.node(`forearm${i}`),
        elbow: this.node(`elbow${i}`),
        arm: this.node(`arm${i}`),
        fingers: FINGERS.flatMap((_, f) => [0, 1, 2].map((k) => ({ ...joint(`finger${i}${f}${k}`), k }))),
        thumb: [0, 1].map((k) => joint(`thumb${i}${k}`)),
        pos: new Vector3(side * 6.5, 2, -6),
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

    // 打中判定用的球（位置每一格更新）：核心、花苞、下襬三顆、兩邊的肩、頭、手
    for (const part of [PART.core, PART.body, PART.body, PART.body, PART.body, PART.body, PART.body, PART.head, PART.handL, PART.handR]) {
      this.spheres.push({ part, c: new Vector3(), r: 1 })
    }
  }

  /** 換了畫質、模型重做過：換上新的那一份，姿勢不變 */
  wear(model: Colossus) {
    model.skin.vein.value = this.model.skin.vein.value
    this.model = model
    this.mesh.geometry = model.geometry
    this.mesh.material = model.skin.material
  }

  private node(id: string): Bone {
    return this.nodes.get(id)!
  }

  private shine(mesh: Light, power: number, alpha: number, time: number) {
    const u = mesh.material.uniforms
    ;(u.uColor.value as Color).copy(this.energy).multiplyScalar(power)
    u.uAlpha.value = alpha
    u.uTime.value = time
  }

  /** 馬上面向 `yaw`、手擺到那個方向（開場、重新整理：不要讓人看到牠從背後轉過來） */
  face(yaw: number) {
    this.yaw = this.hipYaw = yaw
    for (const h of this.hands) {
      this.local(h.side * 8.4, 2.5, 5.6, h.pos)
      h.yaw = h.goalYaw = yaw
    }
  }

  /** 整尊連手一起轉過去面向 `yaw`，姿勢不變：換鏡頭的那一格用，看的人不會發現 */
  turn(yaw: number) {
    const by = wrapAngle(yaw - this.yaw)
    this.yaw = wrapAngle(this.yaw + by)
    this.hipYaw = wrapAngle(this.hipYaw + by)
    for (const h of this.hands) {
      h.pos.applyAxisAngle(Y, by)
      h.goal.applyAxisAngle(Y, by)
      h.yaw += by
      h.goalYaw += by
    }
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

  /** 身上隨機一個點（燒起來、結霜、觸電的特效）：大多在花苞上，其他的在下襬、肩膀、頭 */
  randomPoint(out: Vector3): Vector3 {
    const a = Math.random() * Math.PI * 2
    const u = Math.random() * 2 - 1
    const s = Math.sqrt(1 - u * u)
    const where = Math.random()
    if (where < 0.22) {
      const y = 2.4 + Math.random() * 4.6
      const r = 4 - (y - 2.4) * 0.32
      return out.set(Math.cos(a) * r, y, Math.sin(a) * r)
    }
    out.set(Math.cos(a) * s, u, Math.sin(a) * s)
    if (where < 0.36) return out.multiplyScalar(2).add(this.spheres[where < 0.29 ? 5 : 6].c)
    if (where < 0.44) return out.multiplyScalar(2).add(this.headPos)
    return out.multiplyScalar(4.1).add(this.core)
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

  /** 換階段：能量的顏色、補光、石頭裂開多少、多一圈環 */
  private palette(phase: number, dt: number) {
    const i = clamp(phase, 1, 3) - 1
    const k = 1 - Math.exp(-dt * 1.5)
    this.energy.lerp(this.color.setHex(ENERGY[i]), k)
    this.fill.lerp(this.color.setHex(FILL[i]), k)
    this.fillPower += (FILL_POWER[i] - this.fillPower) * k
    this.etch += (ETCH[i] - this.etch) * k
    const vein = this.model.skin.vein
    vein.value += (VEIN[i] - vein.value) * k
    this.lastRing += ((phase >= 3 ? 1 : 0) - this.lastRing) * k
  }

  update(dt: number, time: number, s: BossInput) {
    const k = 1 - Math.exp(-dt * 8)
    this.palette(s.phase, dt)
    const dead = s.dead >= 0
    const awake = dead ? 1 : s.awake
    const atk = dead || s.staggered ? null : s.atk
    const tau = atk ? (s.clock - atk.t0) / Math.max(1, atk.w) : 0

    // 面向：上半身先轉過去，下襬慢半拍
    if (!dead) this.yaw = wrapAngle(this.yaw + wrapAngle(s.yaw - this.yaw) * Math.min(1, dt * 6))
    this.hipYaw = wrapAngle(this.hipYaw + wrapAngle(this.yaw - this.hipYaw) * Math.min(1, dt * 3))
    this.torso.rotation.y = this.yaw
    this.staggerK += ((s.staggered && !dead ? 1 : 0) - this.staggerK) * (1 - Math.exp(-dt * 5))
    const st = this.staggerK
    this.openK += ((s.exposed && !dead ? 1 : 0) - this.openK) * (1 - Math.exp(-dt * 6))
    this.flashK = Math.max(0, this.flashK - dt * 7)

    // 出招時的氣勢：蓄力的時候環越轉越快、核心越來越亮
    let charge = 0
    if (atk) {
      if (atk.kind === 'nova') charge = clamp(tau / 6500, 0, 1)
      else if (atk.kind === 'beam') charge = clamp(tau / 1500, 0, 1) * (tau < 1500 ? 1 : 0.6)
      else charge = clamp(tau / 900, 0, 1) * 0.45
    }
    const dying = dead && s.dead < FALL_TIME
    const shake = dying ? s.dead / FALL_TIME : 0
    const cry = dying ? ease(s.dead / 0.4) : atk || s.staggered || dead ? 0 : Math.max(0, s.roar)
    this.roarK += (cry - this.roarK) * (1 - Math.exp(-dt * 9))
    this.wildK += ((atk?.kind === 'nova' ? Math.min(1, charge * 1.6) : Math.max(shake, this.roarK * 0.6)) - this.wildK) * (1 - Math.exp(-dt * 2.5))

    // 身體：浮著、微微上下；沉睡時沉下去，癱瘓時垂下來
    const bob = Math.sin(time * 0.9) * 0.22 * awake * (1 - st)
    this.torso.position.y = CORE_Y - (1 - awake) * 1.9 - st * 1.5 + bob + (shake ? (Math.random() - 0.5) * shake * 0.5 : 0)
    // 被重擊：往後晃再彈回來
    this.joltT += dt
    this.joltK *= Math.exp(-dt * 4.5)
    const jolt = this.joltK * Math.cos(this.joltT * 21)
    this.torso.position.x = (shake ? (Math.random() - 0.5) * shake * 0.6 : 0) + this.joltX * jolt * 0.5
    this.torso.position.z = this.joltZ * jolt * 0.5
    this.torso.rotation.x = st * 0.2 + this.joltZ * jolt * 0.045
    this.torso.rotation.z = -this.joltX * jolt * 0.045
    this.core.copy(this.torso.position)

    const speed = (0.35 + s.phase * 0.2 + charge * (atk?.kind === 'nova' ? 5 : 1.6) + shake * 6 + this.roarK * 2.5) * awake * (1 - st * 0.93) * (s.chilled ? 0.6 : 1)
    this.spin += dt * speed
    if (!this.broken) this.pose(time, awake, st, charge, jolt, bob, atk?.kind === 'meteors' ? ease(tau / 700) : 0, k)
    this.headPos.copy(this.head.position).applyQuaternion(this.torso.quaternion).add(this.torso.position)

    // 顏色和光
    const flicker = st > 0.5 ? 0.55 + 0.45 * Math.sin(time * 31) * Math.sin(time * 17) : 1
    const left = dead ? Math.max(0, 1 - Math.max(0, s.dead - FALL_TIME) / 0.6) : 1
    const level = (0.25 + 0.75 * awake) * flicker * left
    // 沉睡時眼睛是暗的、身上的紋路只剩一點餘光；醒來的第一件事是眼睛亮起來（剛亮的時候特別亮）
    const lids = ease((awake - 0.16) / 0.07)
    const flare = lids * Math.max(0, 1 - Math.max(0, awake - 0.23) / 0.3) * (awake < 1 ? 1 : 0)
    const lit = 0.25 + 0.75 * ease((awake - 0.16) / 0.5)
    const skin = this.model.skin
    skin.time.value = time
    skin.energy.value.copy(this.energy)
    skin.power.value = (this.etch + charge * 2.4 + shake * 3 + this.roarK * 0.9 + this.flashK * 0.5) * level * lit
    skin.eye.value = (3.4 + charge * 4 + this.roarK * 2.5 + flare * 7) * level * lids * (1 - st * 0.8)
    skin.rim.value.copy(this.energy).multiplyScalar(0.22 + charge * 0.4 + this.flashK * 0.22)
    skin.fill.value.copy(this.fill).multiplyScalar(this.fillPower)

    const power = 1.4 + this.openK * 0.35 + charge * 0.7 + this.flashK * 0.6 + Math.sin(time * 3) * 0.15
    this.shine(this.star, 1, power * level, time)
    if (s.chilled) (this.star.material.uniforms.uColor.value as Color).lerp(this.color.setRGB(0.4, 1.1, 1.7), 0.35)
    // 炸開前的一瞬間核心往裡面縮
    const pinch = dead ? 1 - 0.45 * ease((s.dead - FALL_TIME + 0.45) / 0.45) : 1
    this.star.scale.setScalar((1 + Math.sin(time * 3) * 0.04 + charge * 0.22 + this.openK * 0.2) * left * pinch)
    this.star.rotation.set(time * 0.3, time * 0.45, 0)
    this.shine(this.column, 1.4, (0.55 + charge * 0.8 + shake) * level, time)
    this.light.color.copy(this.energy)
    this.light.intensity = (26 + this.openK * 50 + charge * 70 + this.flashK * 24) * level
    this.light.position.copy(this.core)

    this.wardK += ((s.immune && s.clock >= 0 && !dead ? 1 : 0) - this.wardK) * (1 - Math.exp(-dt * 4))
    this.ward.visible = this.wardK > 0.02
    if (this.ward.visible) this.shine(this.ward, 1.6, this.wardK, time)

    if (dead && !dying && !this.broken) this.shatter()
    this.updatePieces(dt)
    this.updateHands(dt, time, s, atk, tau, awake, dead)
    this.updateSpheres(s.exposed && !dead, dead)
  }

  /** 身上的零件：花瓣、環、日冕、肩、下襬、頭 */
  private pose(time: number, awake: number, st: number, charge: number, jolt: number, bob: number, lookUp: number, k: number) {
    const open = this.openK
    const roar = this.roarK
    const turnX = (node: Object3D, rest: Quaternion, a: number) => node.quaternion.copy(rest).multiply(this.quat.setFromAxisAngle(X, a))

    this.hips.position.y = HIPS - (1 - awake) * 0.7 - st * 0.4 + bob * 0.5
    this.hips.rotation.y = this.hipYaw
    // 下襬：各飄各的；蓄力時被能量掀起來
    for (const r of this.robes) turnX(r.node, r.rest, -0.035 * Math.sin(time * 0.9 + r.a * 2.3) * awake - charge * 0.14 - roar * 0.17 - Math.abs(jolt) * 0.06 + (1 - awake) * 0.06 + st * 0.05)

    // 花瓣：下面那一層往外翻、上面那一層掀起來，核心整顆露出來
    for (const p of this.petals) {
      const breath = 0.012 * Math.sin(time * 1.6 + p.a) * awake
      turnX(p.node, p.rest, p.lower ? open * 1.1 + breath + roar * 0.22 : -open * 0.72 - breath - roar * 0.16)
      const out = open * (p.lower ? 0.5 : 0.35)
      p.node.position.copy(p.pos)
      p.node.position.x += Math.sin(this.angleOf(p.pos)) * out
      p.node.position.z += Math.cos(this.angleOf(p.pos)) * out
    }

    for (let i = 0; i < this.rings.length; i++) {
      const node = this.rings[i]
      const dir = i % 2 ? -1 : 1
      const calm = TILT[i] + 0.1 * Math.sin(this.spin * 0.6 + i * 1.7)
      const wild = wrapAngle(this.spin * 1.4 * dir + i)
      // 核心露出來時整疊環沉到腰上，正面才不會擋住
      const tilt = (calm + wrapAngle(wild - calm) * (i < 3 ? this.wildK : 0)) * (1 - st * 0.6) * (1 - open * 0.75)
      node.quaternion
        .setFromAxisAngle(Y, i * 2.1 + this.spin * 0.45 * dir)
        .multiply(this.quat.setFromAxisAngle(X, tilt))
        .multiply(this.quat2.setFromAxisAngle(Y, -this.spin * dir * (0.9 - i * 0.15)))
      node.scale.setScalar((1 + open * 0.2 + charge * 0.05) * (i === 3 ? Math.max(0.0001, this.lastRing) : 1))
      node.position.y = -Math.max(st * (0.5 + i * 0.5), open * (3.7 + i * 0.75))
    }
    // 背後的日冕：外圈和內圈反著轉；癱瘓、沉睡時滑下來
    this.corona.position.y = 6.6 - (1 - awake) * 1.7 - st * 1.6 + Math.sin(time * 0.8) * 0.12 * awake
    this.astrolabe.position.y = this.corona.position.y
    this.corona.rotation.z = this.spin * 0.16
    this.astrolabe.rotation.z = -this.spin * 0.3
    this.corona.scale.setScalar(1 + charge * 0.08 + roar * 0.12)

    for (const m of this.shoulders) {
      m.node.position.copy(m.pos)
      m.node.position.y += Math.sin(time * 1.1 + m.a) * 0.16 * awake - st * 0.9 - (1 - awake) * 0.6
      turnX(m.node, m.rest, Math.sin(time * 0.7 + m.a) * 0.04)
    }
    // 頭：盯著人看；癱瘓、沉睡時垂下來，放流星、吼叫時仰頭
    const hx = 0.16 + (1 - awake) * 0.4 + st * 0.34 - lookUp * 0.5 - roar * 0.62
    this.head.rotation.x += (hx - this.head.rotation.x) * k
    this.head.position.y = NECK + Math.sin(time * 1.3) * 0.1 * awake - st * 0.15 - (1 - awake) * 0.15
  }

  private angleOf(p: Vector3): number {
    return Math.atan2(p.x, p.z)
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
      this.local(side * 8.6, 7.4 + Math.sin(time * 1.1 + i * 2.4) * 0.45, 5.4, h.goal)
      h.goalYaw = this.yaw + side * 0.3
      h.goalPitch = -0.12
      h.goalRoll = side * 0.4
      h.goalCurl = 0.34 + Math.sin(time * 0.8 + i) * 0.08
      h.stiff = 5

      const cry = dead ? 1 : atk || s.staggered || awake < 1 ? 0 : s.roar
      if (dead ? s.dead < FALL_TIME : cry > 0) {
        // 吼叫、垂死掙扎：兩手往外甩開、手掌張開；快炸開的時候抖得越來越厲害
        const tremble = dead ? 0.1 + (s.dead / FALL_TIME) * 0.35 : 0.08
        const out = dead ? ease(s.dead / 0.7) : ease(cry * 1.4)
        this.local(side * (8.6 + 3.4 * out) + (Math.random() - 0.5) * tremble, 7.4 + 6.2 * out + (Math.random() - 0.5) * tremble, 5.4 - 1.6 * out, h.goal)
        h.goalYaw = this.yaw + side * 0.55
        h.goalPitch = -1.25
        h.goalRoll = side * 0.25
        h.goalCurl = 0.28
        h.stiff = dead ? 6 : 13
      } else if (cry < 0) {
        // 吼之前先往胸口收
        this.local(side * 3.8, 10.2, 7.6, h.goal)
        h.goalPitch = -0.7
        h.goalRoll = side * 1.2
        h.goalCurl = 0.95
        h.stiff = 11
      } else if (dead) {
        h.goal.set(h.pos.x, 0.95, h.pos.z)
        h.goalPitch = 0
        h.goalRoll = side * 0.2
        h.goalCurl = 0.15
        h.stiff = 3.5
      } else if (awake < 1) {
        // 沉睡：手垂在蓮座旁邊
        const rest = this.local(side * 8.4, 2.5, 5.6, this.tmp)
        h.goal.lerp(rest, 1 - awake)
        h.goalPitch *= awake
        h.goalCurl = 0.55 * (1 - awake) + h.goalCurl * awake
      } else if (s.staggered) {
        this.local(side * 9.6, 1.15, 7.8, h.goal)
        h.goalYaw = this.yaw + side * 0.7
        h.goalPitch = 0
        h.goalRoll = side * 0.35
        h.goalCurl = 0.08
        h.stiff = 4
      } else if (atk) {
        const lead = i === atk.hand
        switch (atk.kind) {
          case 'slam': {
            // 每一個紅圈一隻手：舉到上空握拳、停一下、指節朝下搥進地裡
            const zone = circles[lead ? 0 : 1]
            if (!zone || zone.k !== 'circle' || s.clock > zone.t1 + 750) break
            const p = (s.clock - zone.t0) / Math.max(1, zone.t1 - zone.t0)
            const far = Math.hypot(zone.x, zone.z) || 1
            const x = zone.x - (zone.x / far) * 1.1
            const z = zone.z - (zone.z / far) * 1.1
            h.goalYaw = Math.atan2(zone.x, zone.z)
            h.goalCurl = 1
            h.goalRoll = 0
            if (p < 0.82) {
              h.goal.set(x, 12.8 + Math.sin(time * 40) * 0.12 * ease((p - 0.4) * 3), z)
              h.goalPitch = 0.35
              h.stiff = 7
            } else {
              const drop = p < 1 ? ((p - 0.82) / 0.18) ** 2 : 1
              h.goal.set(x, 12.8 - 10.7 * drop, z)
              h.goalPitch = 0.95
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
            const radius = 13 + 4 * Math.sin(Math.PI * swing)
            h.goal.set(Math.sin(a) * radius, p < 0.82 ? 4 : 2.3, Math.cos(a) * radius)
            h.goalYaw = a
            h.goalPitch = 0
            h.goalRoll = side * 1.5
            h.goalCurl = 0
            h.stiff = p < 0.82 ? 6 : 40
            break
          }
          case 'bolts': {
            this.local(side * 7.4, 15 + Math.sin(tau / 80 + i * 3) * 0.4, 5, h.goal)
            h.goalYaw = this.yaw
            h.goalPitch = -1.25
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
              h.goal.set(Math.sin(a) * 8.6, 2.5, Math.cos(a) * 8.6)
              h.goalYaw = a
              h.goalPitch = -1.5
              h.goalRoll = 0
              h.goalCurl = 0
              h.stiff = s.clock < zone.t1 ? 6 : 30
            } else {
              this.local(side * 5, 11, 8.2, h.goal)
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
            const up = until > 130 ? 1 : until > 0 ? (until / 130) ** 2 : 0
            this.local(side * 6.6, 2.1 + up * 10.5, 7.4, h.goal)
            h.goalYaw = this.yaw
            h.goalPitch = up > 0.9 ? 0.4 : 0.95
            h.goalRoll = 0
            h.goalCurl = 1
            h.stiff = until > 130 ? 7 : 55
            break
          }
          case 'meteors': {
            this.local(side * 8.5 + Math.sin(tau / 400 + i * 2) * 0.8, 18.5, 2.5 + Math.cos(tau / 400 + i * 2) * 0.8, h.goal)
            h.goalYaw = this.yaw
            h.goalPitch = -1.75
            h.goalRoll = side * -0.3
            h.goalCurl = 0.06
            break
          }
          case 'spokes': {
            const zone = s.zones.find((z) => z.a === atk.id && z.k === 'spokes')
            const turn = zone && zone.k === 'spokes' ? (zone.av * Math.max(0, s.clock - zone.t1)) / 1000 : 0
            const a = this.yaw + side * (Math.PI / 2) + turn
            h.goal.set(Math.sin(a) * 10.4, 10.4, Math.cos(a) * 10.4)
            h.goalYaw = a
            h.goalPitch = -1.5
            h.goalRoll = 0
            h.goalCurl = 0
            h.stiff = 9
            break
          }
          case 'adds': {
            if (!lead) break
            this.local(side * 5.2, 19.5, 5.5, h.goal)
            h.goalYaw = this.yaw
            h.goalPitch = -1.4
            h.goalRoll = 0
            h.goalCurl = tau > 600 ? 1 : 0
            h.stiff = 7
            break
          }
          case 'nova': {
            // 雙手合在核心前面蓄力，炸開的那一刻往兩邊甩開
            const burst = tau > 6500
            const p = clamp(tau / 6500, 0, 1)
            const tremble = Math.sin(time * 45 + i) * 0.15 * p
            if (burst) this.local(side * 13, 14.5, 3, h.goal)
            else this.local(side * (2.9 + (1 - ease(tau / 900)) * 6) + tremble, 11.2 + tremble, 8.6, h.goal)
            h.goalYaw = this.yaw
            h.goalPitch = burst ? -1.5 : -1.1
            h.goalRoll = burst ? 0 : side * 1.45
            h.goalCurl = burst ? 0 : 0.16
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
      h.palm.position.copy(h.pos)
      h.palm.rotation.set(h.pitch, h.yaw, h.roll, 'YXZ')
      h.fingers.forEach((f, n) => {
        const own = h.curl < 0.9 ? 0.05 * Math.sin(time * 1.3 + n * 0.5 + i) : 0
        f.node.quaternion.copy(f.rest).multiply(this.quat.setFromAxisAngle(X, h.curl * GRIP[f.k] + own))
      })
      for (const t of h.thumb) t.node.quaternion.copy(t.rest).multiply(this.quat.setFromAxisAngle(X, h.curl * 0.6))
      this.reach(h)
    }
  }

  /** 手臂：從肩膀到手腕，手肘往外、往後彎；手飛得太遠時前臂跟著手走，中間靠能量連著 */
  private reach(h: Hand) {
    const wrist = this.wrist.set(0, 0, -WRIST).applyQuaternion(h.palm.quaternion).add(h.pos)
    const palmUp = this.tmp2.set(0, 1, 0).applyQuaternion(h.palm.quaternion)
    h.forearm.position.copy(wrist)
    if (this.broken) {
      // 倒下以後前臂跟著手平躺在地上
      h.forearm.quaternion.slerp(h.palm.quaternion, 0.08)
      return
    }
    const socket = this.socket
      .set(-h.side * SOCKET.x, SOCKET.y, SOCKET.z)
      .applyQuaternion(this.torso.quaternion)
      .add(this.torso.position)
    const dir = this.tmp.subVectors(wrist, socket)
    const dist = Math.max(0.001, dir.length())
    dir.divideScalar(dist)
    const elbow = this.bend
    if (dist < UPPER + LOWER - 0.01) {
      const along = clamp((UPPER * UPPER - LOWER * LOWER + dist * dist) / (2 * dist), -UPPER, UPPER)
      const off = Math.sqrt(Math.max(0, UPPER * UPPER - along * along))
      this.local(h.side * 0.85, -0.25, -0.5, elbow)
      elbow.addScaledVector(dir, -elbow.dot(dir)).normalize().multiplyScalar(off).addScaledVector(dir, along).add(socket)
      h.elbow.position.copy(elbow)
    } else {
      elbow.copy(wrist).addScaledVector(dir, -LOWER)
      h.elbow.position.copy(socket).addScaledVector(dir, UPPER).lerp(elbow, 0.5)
    }
    h.arm.position.copy(socket)
    h.arm.quaternion.setFromUnitVectors(DOWN, dir.subVectors(elbow, socket).normalize())
    h.elbow.quaternion.copy(h.arm.quaternion)
    // 前臂朝著手腕，手背那一面跟著手翻
    const front = dir.subVectors(wrist, elbow).normalize()
    palmUp.addScaledVector(front, -palmUp.dot(front))
    if (palmUp.lengthSq() < 0.02) palmUp.set(0, 0, -1).applyQuaternion(h.palm.quaternion).addScaledVector(front, 0.01)
    palmUp.normalize()
    const right = elbow.crossVectors(palmUp, front).normalize()
    h.forearm.quaternion.setFromRotationMatrix(this.basis.makeBasis(right, palmUp.crossVectors(front, right), front))
  }

  private updateSpheres(exposed: boolean, dead: boolean) {
    const s = this.spheres
    if (dead) {
      for (const sphere of s) sphere.r = 0
      return
    }
    // 核心露出來時，花苞那一顆球換成核心（不然永遠先打到花瓣）
    s[0].c.copy(this.core)
    s[0].r = exposed ? 2.9 : 0
    s[1].c.copy(this.core)
    s[1].r = exposed ? 0 : 4.3
    for (let i = 0; i < 3; i++) {
      s[2 + i].c.set(0, 2.9 + i * 1.9, 0)
      s[2 + i].r = 3.6 - i * 0.4
    }
    for (let i = 0; i < 2; i++) {
      s[5 + i].c.copy(this.shoulders[i].node.position).applyQuaternion(this.torso.quaternion).add(this.torso.position)
      s[5 + i].r = 2.3
      s[8 + i].c.copy(this.hands[i].pos)
      s[8 + i].r = 3
    }
    s[7].c.copy(this.headPos)
    s[7].r = 2.3
  }

  /** 被打倒：身上的零件各自飛出去掉到地上，只剩蓮座 */
  private shatter() {
    this.broken = true
    this.ward.visible = false
    this.group.updateMatrixWorld(true)
    const launch = (object: Object3D, speed: number, floor: number) => {
      this.group.attach(object)
      const v = new Vector3(object.position.x, 0, object.position.z)
      if (v.lengthSq() < 0.01) v.set(Math.random() - 0.5, 0, Math.random() - 0.5)
      v.normalize().multiplyScalar(speed * (0.5 + Math.random()))
      v.y = 4 + Math.random() * 8
      this.pieces.push({ object, v, w: new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(5), floor })
    }
    this.rings.forEach((ring, i) => ring.scale.x > 0.5 && launch(ring, 7 + i * 2, 0.5))
    for (const p of this.petals) launch(p.node, 13, 0.6)
    for (const r of this.robes) launch(r.node, 6, 0.5)
    for (const m of this.shoulders) launch(m.node, 9, 1.4)
    for (const h of this.hands) {
      launch(h.arm, 7, 1)
      launch(h.elbow, 9, 0.8)
    }
    launch(this.corona, 5, 0.5)
    launch(this.astrolabe, 7, 0.4)
    launch(this.node('frame'), 3, 0.8)
    launch(this.node('waist'), 2, 1.2)
    launch(this.head, 3, 1.8)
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
    for (const m of [this.star, this.column, this.ward]) {
      m.geometry.dispose()
      m.material.dispose()
    }
    this.mesh.skeleton.dispose()
    this.group.removeFromParent()
  }
}
