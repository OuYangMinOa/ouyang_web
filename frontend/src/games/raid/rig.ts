// 角色的動作：模型是 Blender 做好的（`heroes.ts` 讀檔），這裡只管骨頭每一格要轉到哪。
// 沒有事先做好的動畫檔，全部照當下的狀態算（站、跑、跳、衝刺、各種施法姿勢、被打、倒下、救人）：
// 腳用兩節的反向運動學踩在地上，手也一樣搆得到法杖或自己的腰；頭髮、裙子、披風交給 `sway.ts` 去飄。
import {
  AdditiveBlending,
  Bone,
  BufferGeometry,
  Color,
  DetachedBindMode,
  FrontSide,
  Group,
  Matrix4,
  Mesh,
  Object3D,
  Quaternion,
  ShaderMaterial,
  Skeleton,
  SkinnedMesh,
  Sphere,
  SphereGeometry,
  Vector3,
  type MeshStandardMaterial,
} from 'three'
import { noiseMap } from './fx'
import { heroModel, type HeroModel } from './heroes'
import { clamp, wrapAngle, type HeroBody } from './online'
import { HexShell, LAYER } from './props'
import { CLASSES, type ClassId, type SpellDef } from './spec'
import { Sway } from './sway'
import { heroLook, heroMaterial } from './toon'
import { LIGHT, type Palette } from './vfx'

type Pose = SpellDef['pose']

/** 每種施法動作播多久（秒） */
const POSE_TIME: Record<Pose, number> = { thrust: 0.38, rapid: 0.22, raise: 0.7, sweep: 0.55, float: 1.1, lance: 0.6 }

// 殘影：把某一刻的姿勢凍起來的一份身體，只有輪廓是亮的，從腳往上化成電光
const ghostVertex = /* glsl */ `
  #include <common>
  #include <skinning_pars_vertex>
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vP;
  void main() {
    #include <beginnormal_vertex>
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #include <defaultnormal_vertex>
    #include <begin_vertex>
    #include <skinning_vertex>
    #include <project_vertex>
    vN = normalize( transformedNormal );
    vV = normalize( - mvPosition.xyz );
    vP = transformed;
  }
`
const ghostFragment = /* glsl */ `
  uniform sampler2D uNoise;
  uniform vec3 uHot;
  uniform vec3 uMid;
  uniform float uAlpha;
  uniform float uTime;
  uniform float uFoot;
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vP;
  void main() {
    float n = texture2D( uNoise, vec2( ( vP.x + vP.z ) * 0.42, vP.y * 0.34 - uTime * 0.5 ) ).r;
    float gone = ( 1.0 - uAlpha ) * 1.9 - ( vP.y - uFoot ) * 0.42;
    if ( n < gone ) discard;
    float f = 1.0 - clamp( dot( normalize( vN ), normalize( vV ) ), 0.0, 1.0 );
    float bar = smoothstep( 0.36, 0.5, abs( fract( vP.y * 7.0 - uTime * 2.6 ) - 0.5 ) );
    float edge = smoothstep( 0.16, 0.0, n - gone );
    vec3 c = mix( uMid, uHot, clamp( f * f * 0.9 + edge, 0.0, 1.0 ) ) * ( 0.22 + 1.1 * f * f + 0.22 * bar + 0.9 * edge );
    gl_FragColor = vec4( c * uAlpha, uAlpha * ( 0.3 + 0.4 * f ) );
  }
`
const ghostLook = (pal: Palette) =>
  new ShaderMaterial({
    vertexShader: ghostVertex,
    fragmentShader: ghostFragment,
    uniforms: { uNoise: { value: noiseMap() }, uHot: { value: pal.hot.clone() }, uMid: { value: pal.mid.clone() }, uAlpha: { value: 1 }, uTime: { value: 0 }, uFoot: { value: 0 } },
    ...LAYER,
    // 只留最前面那一層：衣服、手、身體疊在一起才不會糊成一團白
    depthWrite: true,
    side: FrontSide,
  })

// 水晶外面的一團光：中間亮、越往邊緣越淡（不是一顆看得到邊的球）
const glowVertex = /* glsl */ `
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    vN = normalize( normalMatrix * normal );
    vec4 mv = modelViewMatrix * vec4( position, 1.0 );
    vV = normalize( -mv.xyz );
    gl_Position = projectionMatrix * mv;
  }
`
const glowFragment = /* glsl */ `
  uniform vec3 uColor;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    float f = clamp( dot( normalize( vN ), normalize( vV ) ), 0.0, 1.0 );
    gl_FragColor = vec4( uColor * f * f * f, 1.0 );
  }
`

// 法杖上的水晶：切面朝鏡頭的地方深、斜的地方亮，裡面有一團慢慢流動的光
const gemVertex = /* glsl */ `
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vP;
  void main() {
    vN = normalize( normalMatrix * normal );
    vP = position;
    vec4 mv = modelViewMatrix * vec4( position, 1.0 );
    vV = normalize( -mv.xyz );
    gl_Position = projectionMatrix * mv;
  }
`
const gemFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uCore;
  uniform float uHot;
  uniform float uTime;
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vP;
  void main() {
    vec3 n = normalize( vN );
    float f = 1.0 - clamp( dot( n, normalize( vV ) ), 0.0, 1.0 );
    // 每一個切面照著不同的方向亮
    float facet = pow( clamp( dot( n, normalize( vec3( 0.4, 0.75, 0.55 ) ) ), 0.0, 1.0 ), 3.0 );
    float flow = 0.5 + 0.5 * sin( vP.y * 38.0 - uTime * 3.2 + sin( vP.x * 46.0 + uTime ) * 1.4 );
    vec3 c = mix( uColor * 0.55, uColor, 0.35 + 0.65 * flow );
    c = mix( c, uCore, clamp( facet * 0.75 + pow( f, 3.0 ) * 0.6 + ( 1.0 - f ) * 0.18 * uHot, 0.0, 1.0 ) );
    gl_FragColor = vec4( c * ( 0.9 + uHot ), 1.0 );
  }
`

/**
 * 開場先編好著色器用的樣本（殘影要等第一次有人雷躍才看得到）。拿真的身體和臉來做：
 * 臉有表情的變形，著色器和身體的不是同一支，隨便做一個三角形的話臉的那一支沒有準備到
 */
export function heroSamples(): Object3D[] {
  const { parts } = heroModel('storm')
  const material = ghostLook(LIGHT)
  const skeleton = new Skeleton([new Bone()])
  return [parts.body, parts.face].filter((part) => part !== undefined).map((part) => {
    const mesh = new SkinnedMesh(part, material)
    mesh.bind(skeleton, new Matrix4())
    // 沒有給範圍的話 three 會自己照骨頭算，這裡只有一根骨頭、算不出來
    if (part.boundingSphere) mesh.boundingSphere = part.boundingSphere
    return mesh
  })
}

// ───────────────────────── 骨頭 ─────────────────────────

const AXIS_X = new Vector3(1, 0, 0)
const ONE = new Quaternion()
const X = new Vector3()
const Y = new Vector3()
const Z = new Vector3()
const M = new Matrix4()

/** 彈簧：回傳新的速度 */
function spring(value: number, velocity: number, target: number, stiff: number, damp: number, dt: number) {
  return velocity + ((target - value) * stiff - velocity * damp) * dt
}

/** 照 x→y→z 的順序轉（跟 three 的 `Euler` 預設一樣），不用另外配一個物件 */
function euler(out: Quaternion, x: number, y: number, z: number): Quaternion {
  const c1 = Math.cos(x / 2)
  const c2 = Math.cos(y / 2)
  const c3 = Math.cos(z / 2)
  const s1 = Math.sin(x / 2)
  const s2 = Math.sin(y / 2)
  const s3 = Math.sin(z / 2)
  return out.set(s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3)
}

/** 三個角度慢慢靠過去（骨頭的角度由好幾個動作疊起來，存角度才疊得準） */
class Eased {
  x = 0
  y = 0
  z = 0
  to(x: number, y: number, z: number, rate: number) {
    this.x += (x - this.x) * rate
    this.y += (y - this.y) * rate
    this.z += (z - this.z) * rate
    return this
  }
  quat(out: Quaternion): Quaternion {
    return euler(out, this.x, this.y, this.z)
  }
}

type Side = 'L' | 'R'
const SIDES: Side[] = ['L', 'R']
const FINGERS = ['index', 'mid', 'ring', 'little'] as const

/** 一隻手臂：骨頭、兩節多長、現在的角度（平常的角度和「手要搆到某一點」的角度混起來） */
class Arm {
  readonly shoulder: Bone
  readonly upper: Bone
  readonly fore: Bone
  readonly hand: Bone
  readonly up = new Eased()
  readonly low = new Eased()
  /** 手指現在彎多少：食指到小指、拇指 */
  curl = 0.3
  spread = 0
  private readonly fingers: Bone[][]
  private readonly thumb: Bone[]
  private readonly long: number
  private readonly short: number
  private readonly sign: number

  constructor(bones: Record<string, Bone>, side: Side) {
    this.shoulder = bones[`shoulder${side}`]
    this.upper = bones[`upper${side}`]
    this.fore = bones[`fore${side}`]
    this.hand = bones[`hand${side}`]
    this.fingers = FINGERS.map((f) => [bones[`${f}${side}1`], bones[`${f}${side}2`]])
    this.thumb = [bones[`thumb${side}1`], bones[`thumb${side}2`]]
    this.long = this.fore.position.length()
    this.short = this.hand.position.length()
    this.sign = side === 'L' ? 1 : -1
  }

  /** 兩節手臂要怎麼轉，手腕才會在 `target`（胸口的座標）；手肘往 `pole` 那一邊彎 */
  reach(target: Vector3, pole: Vector3, upper: Quaternion, fore: Quaternion) {
    const to = X.copy(target).sub(this.shoulder.position).sub(this.upper.position)
    const d = clamp(to.length(), Math.abs(this.long - this.short) + 0.02, (this.long + this.short) * 0.998)
    to.normalize()
    const alpha = Math.acos(clamp((this.long ** 2 + d * d - this.short ** 2) / (2 * this.long * d), -1, 1))
    const bend = Math.PI - Math.acos(clamp((this.long ** 2 + this.short ** 2 - d * d) / (2 * this.long * this.short), -1, 1))
    const side = Z.copy(pole).addScaledVector(to, -pole.dot(to)).normalize()
    // 上臂的方向；手肘往 side 那邊凸出去，前臂就往反方向彎
    const dir = Y.copy(to).multiplyScalar(Math.cos(alpha)).addScaledVector(side, Math.sin(alpha))
    const front = side.negate().addScaledVector(dir, -side.dot(dir)).normalize()
    dir.negate()
    const across = X.crossVectors(dir, front)
    upper.setFromRotationMatrix(M.makeBasis(across, dir, front))
    fore.setFromAxisAngle(AXIS_X, -bend)
  }

  /** 手指：`curl` 0 是伸直、1 是握拳；`spread` 是張開 */
  grip(curl: number, spread: number, rate: number) {
    this.curl += (curl - this.curl) * rate
    this.spread += (spread - this.spread) * rate
    // 手心朝身體：往手心彎是繞 z 轉
    const s = -this.sign
    this.fingers.forEach(([a, b], i) => {
      // 小指彎得比食指多一點，放鬆的手才自然
      const k = clamp(this.curl * (0.88 + i * 0.09), 0, 1.05)
      euler(a.quaternion, (1.5 - i) * -0.13 * this.spread, 0, s * k * 1.35)
      euler(b.quaternion, 0, 0, s * k * 1.75)
    })
    const k = Math.min(1, this.curl)
    euler(this.thumb[0].quaternion, 0.1 + 0.3 * k - 0.25 * this.spread, s * k * 0.8, s * k * -0.25)
    euler(this.thumb[1].quaternion, 0.05 + k * 0.45, s * k * 0.85, 0)
  }
}

/** 一條腿：兩節多長（從側面看） */
class Leg {
  readonly thigh: Bone
  readonly shin: Bone
  readonly foot: Bone
  readonly toe: Bone
  readonly long: number
  readonly short: number
  /** 整條腿伸直多長 */
  readonly reach: number
  /** 腳踝離鞋底多高 */
  readonly ankle: number
  private readonly up = new Eased()
  private readonly low = new Eased()

  constructor(bones: Record<string, Bone>, side: Side, ankle: number) {
    this.thigh = bones[`thigh${side}`]
    this.shin = bones[`shin${side}`]
    this.foot = bones[`foot${side}`]
    this.toe = bones[`toe${side}`]
    this.long = Math.hypot(this.shin.position.y, this.shin.position.z)
    this.short = Math.hypot(this.foot.position.y, this.foot.position.z)
    this.reach = this.long + this.short
    this.ankle = ankle
  }

  get swing(): number {
    return this.up.x
  }

  /** 腳踝要在髖關節前面 `fz`、上面 `fy`（往下是負的）；`toe` 是腳掌的角度（腳尖往下是正的）、`out` 是腿往外張、`turn` 是腳尖朝外 */
  step(fz: number, fy: number, toe: number, out: number, turn: number, planted: number, rate: number) {
    const d = clamp(Math.hypot(fz, fy), this.reach * 0.3, this.reach * 0.9985)
    const knee = Math.acos(clamp((this.long ** 2 + this.short ** 2 - d * d) / (2 * this.long * this.short), -1, 1))
    const alpha = Math.acos(clamp((this.long ** 2 + d * d - this.short ** 2) / (2 * this.long * d), -1, 1))
    this.up.to(-(Math.atan2(fz, -fy) + alpha), turn * 0.5, out, rate)
    this.low.to(Math.PI - knee, 0, 0, rate)
    this.up.quat(this.thigh.quaternion)
    this.low.quat(this.shin.quaternion)
    const flat = toe - this.up.x - this.low.x
    euler(this.foot.quaternion, flat, turn * 0.5, -out)
    // 踮腳、腳跟離地：腳趾那一截留在地上
    euler(this.toe.quaternion, -clamp(toe, 0, 0.9) * 0.8 * planted, 0, 0)
  }
}

/** 站著不動時的樣子：手放哪（身體的座標，公尺）、手肘朝哪、重心和腳 */
type Stance = {
  /** 握法杖的右手、空著的左手；左手沒有 `at` 就自然垂下 */
  right: { at: [number, number, number]; pole: [number, number, number] }
  left: { at?: [number, number, number]; pole?: [number, number, number]; hand?: [number, number, number]; curl: number; spread?: number }
  /** 重心往哪邊、骨盆歪多少、兩隻腳往外轉多少、前後站多開 */
  shift: number
  hip: number
  turn: [number, number]
  gap: number
  /** 兩隻手臂平常離身體多開 */
  open: number
}
const STANCES: Record<ClassId, Stance> = {
  // 叉腰、重心壓在一隻腳上
  pyro: {
    right: { at: [-0.33, 1.02, 0.17], pole: [-0.6, -0.8, -0.35] },
    left: { at: [0.175, 0.985, 0.02], pole: [1, 0.05, -0.55], hand: [0.2, 0, -0.75], curl: 0.35 },
    shift: 0.022,
    hip: 0.06,
    turn: [0.32, -0.12],
    gap: 0.03,
    open: 0.2,
  },
  // 站得很直，左手輕輕抬在身前
  cryo: {
    right: { at: [-0.32, 1.03, 0.18], pole: [-0.5, -0.9, -0.3] },
    left: { at: [0.17, 1.02, 0.24], pole: [0.75, -0.8, -0.25], hand: [-0.2, 0.9, -0.35], curl: 0.22, spread: 0.5 },
    shift: -0.012,
    hip: -0.03,
    turn: [0.2, -0.2],
    gap: 0.02,
    open: 0.2,
  },
  // 兩腳站開，左手插在腰帶上
  storm: {
    right: { at: [-0.37, 1.1, 0.16], pole: [-0.8, -0.7, -0.4] },
    left: { at: [0.2, 1.0, 0.1], pole: [1, -0.1, -0.7], hand: [0.1, 0, -0.5], curl: 0.5 },
    shift: -0.02,
    hip: -0.05,
    turn: [0.3, -0.3],
    gap: 0.05,
    open: 0.24,
  },
  // 兩手扶著法杖，偏在身體右邊（擺正中間的話，選流派時法杖剛好擋住臉）
  lumen: {
    right: { at: [-0.25, 1.1, 0.2], pole: [-1, -0.7, -0.2] },
    left: { at: [-0.1, 0.98, 0.25], pole: [1, -0.8, 0.1], hand: [0, 0.3, 0.2], curl: 0.75 },
    shift: 0,
    hip: 0,
    turn: [0.12, -0.12],
    gap: 0.01,
    open: 0.22,
  },
}

/** 放鬆、握著法杖、張開（放招）時手指彎多少 */
const RELAXED = 0.3
const FIST = 1

/** 一個流派的骨架和網格（換流派時整副換掉） */
type Puppet = {
  model: HeroModel
  bones: Record<string, Bone>
  skeleton: Skeleton
  meshes: SkinnedMesh[]
  face: SkinnedMesh | null
  over: SkinnedMesh | null
  sway: Sway
  armL: Arm
  armR: Arm
  legL: Leg
  legR: Leg
  /** 骨盆、髖關節平常離地多高、腰到胸口那一節 */
  hipY: number
  legY: number
  ratio: number
}

export class HeroRig {
  /** 腳底在原點、面向 +z；位置和方向由 `update` 照 `HeroBody` 設定 */
  readonly root = new Group()
  /** 法杖上那顆水晶額外的亮度（施法時變亮） */
  flare = 0
  private cls: ClassId
  /** 倒下、浮起來時整個人一起動 */
  private readonly body = new Group()
  private p!: Puppet
  private readonly look = heroLook()
  private readonly materials: Record<'body' | 'face' | 'over' | 'line', MeshStandardMaterial>
  private readonly torso = new Eased()
  private readonly headTurn = new Eased()
  private readonly hipTurn = new Eased()
  private readonly gem: Mesh
  private readonly gemMaterial: ShaderMaterial
  private readonly halo: Mesh
  private readonly haloColor = new Color()
  private readonly haloMaterial: ShaderMaterial
  private readonly haloGeometry = new SphereGeometry(0.26, 14, 10)
  /** 護盾：六角格子一格一格拼起來的光罩（圓滑的球殼看起來像肥皂泡） */
  private readonly ward = new HexShell(LIGHT, { detail: 1, near: [0.8, 2.6] })
  private wardT = 0
  private readonly glow = new Color()
  private readonly tmp = new Vector3()
  private readonly tmp2 = new Vector3()
  private readonly qa = new Quaternion()
  private readonly qb = new Quaternion()
  private readonly qc = new Quaternion()
  private readonly qd = new Quaternion()
  private readonly seed = Math.random() * 100
  /** 這一格有沒有一隻腳踩到地、有沒有落地（0～1 有多重）：`game.ts` 拿去出聲音 */
  stepped = false
  landed = 0
  // 動作的狀態
  private stride = 0
  private steps = 0
  private pose: Pose | null = null
  private poseT = 0
  private poseHold = 0
  private hurtT = 1
  private downK = 0
  private airK = 0
  private runK = 0
  private dashK = 0
  private reviveK = 0
  private shieldK = 0
  private plantK = 0
  private idleK = 1
  private staffAngle = 0.1
  private landT = 1
  private landV = 0
  private wasGrounded = true
  private lastVy = 0
  private lastYaw = 0
  private fresh = true
  private blinkT = 1 + Math.random() * 3
  private readonly faceK = [0, 0, 0, 0]
  // 身上的東西跟著的三個量（各自一根彈簧）：往上掀、往旁邊甩
  private lift = 0
  private liftV = 0
  private swing = 0
  private swingV = 0

  constructor(cls: ClassId) {
    this.cls = cls
    this.root.add(this.body)
    this.materials = {
      body: heroMaterial(this.look, 'body'),
      face: heroMaterial(this.look, 'face'),
      over: heroMaterial(this.look, 'over'),
      line: heroMaterial(this.look, 'line'),
    }
    this.gemMaterial = new ShaderMaterial({
      vertexShader: gemVertex,
      fragmentShader: gemFragment,
      uniforms: { uColor: { value: new Color() }, uCore: { value: new Color() }, uHot: { value: 0 }, uTime: { value: 0 } },
    })
    this.gem = new Mesh(undefined, this.gemMaterial)
    this.haloMaterial = new ShaderMaterial({
      vertexShader: glowVertex,
      fragmentShader: glowFragment,
      uniforms: { uColor: { value: this.haloColor } },
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
    })
    this.halo = new Mesh(this.haloGeometry, this.haloMaterial)
    this.ward.mesh.position.y = 1
    this.ward.mesh.visible = false
    this.root.add(this.ward.mesh)
    this.build()
  }

  /** 換流派：骨架、衣服、頭髮、法杖整套換掉 */
  setClass(cls: ClassId) {
    if (cls === this.cls) return
    this.cls = cls
    this.build()
  }

  private build() {
    this.strip()
    const model = heroModel(this.cls)
    const def = CLASSES[this.cls]
    const list = model.bones.map((spec) => {
      const bone = new Bone()
      bone.name = spec.name
      return bone
    })
    const inverses = model.bones.map((spec, i) => {
      const bone = list[i]
      const up = spec.parent < 0 ? null : model.bones[spec.parent]
      const back = up ? this.qa.copy(up.turn).invert() : ONE
      bone.position.copy(spec.at)
      if (up) bone.position.sub(up.at).applyQuaternion(back)
      bone.quaternion.copy(back).multiply(spec.turn)
      ;(up ? list[spec.parent] : this.body).add(bone)
      return new Matrix4().compose(spec.at, spec.turn, new Vector3(1, 1, 1)).invert()
    })
    const bones = Object.fromEntries(list.map((b) => [b.name, b])) as Record<string, Bone>
    const skeleton = new Skeleton(list, inverses)
    this.materials.body.map = this.materials.face.map = this.materials.over.map = this.materials.line.map = model.map
    this.look.uMask.value = model.mask
    this.look.uRim.value.setHex(def.color).multiplyScalar(0.55)
    const meshes: SkinnedMesh[] = []
    const add = (geometry: BufferGeometry | undefined, kind: 'body' | 'face' | 'over' | 'line') => {
      if (!geometry) return null
      const mesh = new SkinnedMesh(geometry, this.materials[kind])
      if (geometry.boundingSphere) mesh.boundingSphere = geometry.boundingSphere
      mesh.castShadow = kind === 'body' || kind === 'face'
      mesh.bind(skeleton, new Matrix4())
      if (kind === 'over') mesh.renderOrder = 1
      this.body.add(mesh)
      meshes.push(mesh)
      return mesh
    }
    const parts = model.parts
    add(parts.body, 'body')
    const face = add(parts.face, 'face')
    const over = add(parts.over, 'over')
    add(parts.body, 'line')
    add(parts.face, 'line')
    const sway = new Sway(model.springs, model.pushes, list, model.bones)
    // 做衣服時手是平舉的；從這裡開始「沒有轉」就是自然垂下
    for (const side of SIDES) for (const name of ['upper', 'fore', 'hand']) bones[`${name}${side}`].quaternion.identity()
    const footY = model.bones.find((b) => b.name === 'footL')!.at.y
    const legL = new Leg(bones, 'L', footY)
    const legR = new Leg(bones, 'R', footY)
    const hipY = bones.hips.position.y
    this.p = {
      model,
      bones,
      skeleton,
      meshes,
      face,
      over,
      sway,
      armL: new Arm(bones, 'L'),
      armR: new Arm(bones, 'R'),
      legL,
      legR,
      hipY,
      legY: hipY + bones.thighL.position.y,
      ratio: legL.reach / 0.69,
    }
    this.glow.setHex(def.color)
    ;(this.gemMaterial.uniforms.uColor.value as Color).setHex(def.color)
    ;(this.gemMaterial.uniforms.uCore.value as Color).setHex(def.glow)
    if (parts.gem) this.gem.geometry = parts.gem
    this.gem.visible = !!parts.gem
    const staff = bones.staff ?? bones.handR
    staff.add(this.gem, this.halo)
    this.gem.position.set(0, model.extra.staff.tip, 0)
    this.halo.position.copy(this.gem.position)
    this.fresh = true
  }

  /** 拆掉現在這一副骨架（網格和貼圖是共用的，留著） */
  private strip() {
    if (!this.p) return
    this.gem.removeFromParent()
    this.halo.removeFromParent()
    for (const mesh of this.p.meshes) mesh.removeFromParent()
    for (const bone of this.p.skeleton.bones) if (bone.parent === this.body) bone.removeFromParent()
    this.p.skeleton.dispose()
  }

  /** 播一個施法動作；`hold` 是做完後維持幾秒（持續的光束） */
  cast(pose: Pose, hold = 0) {
    this.pose = pose
    this.poseT = 0
    this.poseHold = hold
  }

  hurt() {
    this.hurtT = 0
  }

  /** 馬上換成站好或倒下的樣子（開局、重新整理） */
  snap(down: boolean) {
    this.downK = down ? 1 : 0
    this.pose = null
    this.fresh = true
  }

  /** 法杖頂端水晶的位置（世界座標） */
  tip(out: Vector3): Vector3 {
    return this.gem.getWorldPosition(out)
  }

  /** `shield` 是護盾還有沒有 */
  update(dt: number, time: number, b: HeroBody, down: boolean, shield: boolean) {
    const p = this.p
    const { bones, legL, legR, armL, armR, ratio } = p
    const stance = STANCES[this.cls]
    const k = 1 - Math.exp(-dt * 12)
    const fast = 1 - Math.exp(-dt * 24)
    this.root.position.set(b.x, b.y, b.z)
    this.root.rotation.y = b.yaw
    const reset = this.fresh

    const speed = Math.hypot(b.vx, b.vz)
    // 速度相對於身體方向的角度：往前、往旁邊、往後
    const moveAngle = speed > 0.3 ? wrapAngle(Math.atan2(b.vx, b.vz) - b.yaw) : 0
    const backward = Math.abs(moveAngle) > 2
    const pace = Math.min(1.6, speed / 7)
    const forward = Math.cos(moveAngle) * Math.min(1, pace)
    const side = Math.sin(moveAngle) * Math.min(1, pace)
    const running = b.grounded && speed > 0.4 && !down
    if (this.fresh) {
      this.fresh = false
      this.lastYaw = b.yaw
      this.wasGrounded = b.grounded
      this.landT = 1
    }
    const turn = dt > 1e-4 ? clamp(wrapAngle(b.yaw - this.lastYaw) / dt, -8, 8) : 0
    this.lastYaw = b.yaw
    this.landed = 0
    if (b.grounded && !this.wasGrounded && !down) {
      this.landT = 0
      this.landV = clamp(-this.lastVy / 14, 0.25, 1)
      this.landed = this.landV
    }
    this.wasGrounded = b.grounded
    this.lastVy = b.vy
    this.landT = Math.min(1, this.landT + dt * 3.2)
    this.runK += ((running ? Math.min(1, speed / 6.5) : 0) - this.runK) * k
    this.airK += ((b.grounded || down ? 0 : 1) - this.airK) * k
    this.dashK += ((b.dashing && !down ? 1 : 0) - this.dashK) * fast
    this.reviveK += ((b.reviving && !down ? 1 : 0) - this.reviveK) * k
    this.downK += ((down ? 1 : 0) - this.downK) * (1 - Math.exp(-dt * (down ? 7 : 5)))
    this.shieldK += ((shield && !down ? 1 : 0) - this.shieldK) * k
    this.hurtT = Math.min(1, this.hurtT + dt * 3.5)
    this.stride += dt * speed * 2.3 * (backward ? -1 : 1) * (b.grounded ? 1 : 0.25)
    const ph = this.stride
    // 騰空之後、站穩之前的那一刻腳跟著地；衝刺是用滑的，沒有腳步聲
    const steps = Math.floor(ph / Math.PI + 0.25)
    this.stepped = steps !== this.steps && running && !b.dashing
    this.steps = steps
    const s = Math.sin(ph)
    const c = Math.cos(ph)
    const run = this.runK
    const air = this.airK
    const dash = this.dashK
    const idle = (1 - run) * (1 - air) * (1 - this.downK)
    const pitch = clamp(b.aimPitch, -0.7, 1.1)
    const breath = Math.sin(time * 1.9 + this.seed)
    const sway = Math.sin(time * 0.62 + this.seed * 2)

    // ── 目標姿勢：先算一般的（站、跑、跳），施法、救人、被打、倒下再蓋上去 ──
    // 身體：往前傾、轉、往旁邊歪、上下
    let lean = 0.2 * forward * run + dash * 0.5 * forward
    let roll = -side * 0.16 * run - dash * 0.4 * side
    let twist = -s * 0.13 * run
    // 跑步：兩腳一前一後騰空時最高，單腳撐地時最低
    let lift = (0.5 - 0.5 * Math.cos(ph * 2)) * 0.05 * run - 0.03 * run + breath * 0.005 * idle - dash * 0.12
    // 手
    let armLx = s * 0.75 * run + 0.06
    let armLz = 0.1 + 0.03 * breath * idle
    let foreL = -0.3 - run * (0.85 - s * 0.25)
    let armRx = -0.3 - s * 0.14 * run
    let armRz = -0.08
    let foreR = -0.95
    let staff = 0.1 + run * 0.24 + c * 0.05 * run
    let headX = -pitch * 0.3
    let headY = Math.sin(time * 0.41 + this.seed) * 0.14 * idle
    let headZ = sway * 0.03 * idle
    let plant = idle
    let face = 0
    let snappy = false
    let flare = 0
    let billow = 0
    // 腳（踩在地上時）：腳踝在髖關節前面多少、離地多高、腳掌的角度
    const sL = s
    const cL = c
    const sR = -s
    const cR = -c
    let footLz = sL * 0.3 * run + 0.015
    let footRz = sR * 0.3 * run - 0.015
    const footLh = Math.max(0, cL) * (0.15 + 0.2 * Math.max(0, -sL)) * run
    let footRh = Math.max(0, cR) * (0.15 + 0.2 * Math.max(0, -sR)) * run
    let toeL = (Math.max(0, -sL) * 0.85 * (0.6 + 0.4 * Math.max(0, cL)) - Math.max(0, sL) * Math.max(0, cL) * 0.5) * run
    let toeR = (Math.max(0, -sR) * 0.85 * (0.6 + 0.4 * Math.max(0, cR)) - Math.max(0, sR) * Math.max(0, cR) * 0.5) * run
    // 腳（離地時）：相對於髖關節的位置。往上跳時前腳提膝、後腳往後伸；到頂點兩腳收起來；往下掉時兩腳往下伸
    const rise = clamp(b.vy / 9, -1, 1)
    const up = Math.max(0, rise)
    const fall = Math.max(0, -rise)
    const apex = 1 - Math.abs(rise)
    let hang = air
    let airLz = 0.17 * up + 0.1 * apex + 0.1 * fall
    let airLy = -(0.43 * up + 0.38 * apex + 0.6 * fall)
    let airRz = -0.25 * up - 0.03 * apex - 0.14 * fall
    let airRy = -(0.6 * up + 0.42 * apex + 0.64 * fall)
    let toeAir = 0.75

    if (air > 0.01) {
      armLz += (0.45 + 0.55 * fall + 0.2 * up - armLz) * air
      armLx += (-0.55 * up + 0.25 * fall - armLx) * air
      foreL += (-0.45 - 0.5 * apex - foreL) * air
      armRz += (-0.22 - 0.4 * fall - armRz) * air
      armRx += (-0.5 - 0.35 * up - armRx) * air
      foreR += (-0.8 - foreR) * air
      staff += (0.3 + 0.3 * fall - staff) * air
      lean += (-0.1 * up + 0.16 * apex + 0.08 * fall) * air
    }
    // 落地：膝蓋彎一下、身體往前
    if (this.landT < 1) {
      const squash = Math.sin(Math.PI * Math.min(1, this.landT * 1.5)) * (1 - this.landT) * this.landV
      lift -= squash * 0.2
      lean += squash * 0.2
      armLz += squash * 0.4
      armRz -= squash * 0.25
    }
    // 瞄準中（連發、剛放完招）：法杖一直指著準星
    if (b.aiming) {
      armRx = -1.3 - pitch
      foreR = -0.14
      staff = 1.25 - pitch
      twist += 0.28
      armLx = -0.35
      armLz = 0.2
      foreL = -1.25
      plant = 0
    }
    if (this.pose) {
      const duration = POSE_TIME[this.pose]
      this.poseT += dt
      const t = Math.min(1, this.poseT / duration)
      const holding = this.poseT < duration + this.poseHold
      // 0→1 很快上去、後段退掉；持續施法時停在 1
      const env = holding && t >= 0.3 ? 1 : t < 0.3 ? t / 0.3 : 0
      const out = holding ? env : Math.max(0, 1 - (this.poseT - duration - this.poseHold) / 0.22)
      const e = t < 1 ? Math.max(env, t < 0.3 ? env : 1 - (t - 0.3) / 0.7) : out
      snappy = true
      plant = 0
      switch (this.pose) {
        case 'thrust':
        case 'rapid': {
          // 往前一刺：前腳踏出去半步，另一隻手往後帶
          const kick = this.pose === 'rapid' ? (1 - t) ** 2 * 0.3 : Math.sin(Math.min(1, t * 2.2) * Math.PI) * 0.25
          const jab = this.pose === 'rapid' ? 0.4 : 1
          armRx = -1.38 - pitch + kick * 0.6
          foreR = -0.1 - kick * 0.5
          staff = 1.3 - pitch + kick
          twist = 0.34 * e
          armLx = 0.5 * e * jab - 0.2 * (1 - e)
          armLz = 0.2 + 0.3 * e * jab
          foreL = -0.7
          lean += 0.1 * e * jab
          lift -= 0.04 * e * jab
          footLz += 0.14 * e * jab
          footRz -= 0.08 * e * jab
          flare = 1.6 * (1 - t)
          face = t < 0.6 ? 3 : 0
          break
        }
        case 'raise': {
          // 兩手高高舉起來（往兩邊張開一點：手才不會穿過帽簷、光環，從背後也看得到）、踮起來，後段整個人往下一砸
          const rising = t < 0.55 ? Math.min(1, t / 0.25) : 1 - (t - 0.55) / 0.45
          const slam = t < 0.55 ? 0 : Math.sin(((t - 0.55) / 0.45) * Math.PI * 0.5)
          armRx = -2.75 * rising - 1.25 * slam
          armRz = -0.08 - 0.5 * rising
          foreR = -0.15
          staff = -0.15 * rising + 0.95 * slam
          armLx = -2.7 * rising - 0.5 * slam
          armLz = 0.25 + 0.4 * rising
          foreL = -0.2
          lift += Math.sin(Math.PI * Math.min(1, t / 0.6)) * 0.12 - slam * 0.16
          lean += -0.14 * rising + 0.3 * slam
          headX += -0.35 * rising * (1 - slam) + 0.2 * slam
          toeL += 0.5 * rising * (1 - slam)
          toeR += 0.5 * rising * (1 - slam)
          footLz += 0.1 * slam
          footRz -= 0.1 * slam
          billow = 0.5 * rising - 0.3 * slam
          flare = 2 * rising
          face = 3
          break
        }
        case 'sweep': {
          // 橫掃：整個上半身從右轉到左，膝蓋壓低
          const turned = t * t * (3 - 2 * t)
          twist = 0.75 - turned * 1.5
          armRx = -1.35 - pitch * 0.5
          foreR = -0.2
          staff = 1.2
          armLz = 0.9 * e
          armLx = 0.1
          foreL = -0.5
          lean += 0.1
          lift -= 0.06 * Math.sin(Math.PI * t)
          footLz += 0.1
          footRz -= 0.1
          flare = 1.5 * Math.sin(Math.PI * t)
          face = 3
          break
        }
        case 'float': {
          // 浮起來、雙手張開，腳尖朝下垂著。邊走邊放的話只有上半身這樣、腳照常走：
          // 不然整個人定在空中往前滑，看起來像卡住
          const rising = holding ? Math.min(1, this.poseT / 0.3) : out
          const still = 1 - run
          lift += (0.55 * rising + Math.sin(time * 3) * 0.04) * still
          armRx = -1.95 * rising
          armRz = -0.3 * rising
          foreR = -0.25
          staff = 0
          armLz = 1.75 * rising
          armLx = -0.25 * rising
          foreL = -0.2
          hang = Math.max(hang, rising * still)
          airLz = 0.12
          airLy = -0.5
          airRz = -0.05
          airRy = -0.66
          toeAir = 0.95
          lean += -0.1 * rising
          headX += -0.3 * rising
          billow = 0.45 * rising + Math.sin(time * 2.2) * 0.08
          flare = 2.4 * rising
          break
        }
        case 'lance': {
          // 先往後拉，再往前刺；持續施法時維持刺出去的姿勢（弓箭步撐住）、微微發抖
          const wind = t < 0.4 ? Math.sin((t / 0.4) * Math.PI * 0.5) : 0
          const push = t < 0.4 ? 0 : Math.min(1, (t - 0.4) / 0.18)
          const shake = holding && t >= 1 ? Math.sin(time * 48) * 0.025 : 0
          armRx = 0.55 * wind + (-1.42 - pitch) * push * e + shake
          foreR = -1.1 * wind - 0.08 * push
          staff = 1.45 - pitch * push + shake
          twist = -0.55 * wind + 0.42 * push * e
          armLx = -0.9 * wind + 0.5 * push
          armLz = 0.2 + 0.3 * push * e
          foreL = -0.8 + 0.3 * push
          lean += -0.08 * wind + 0.16 * push * e
          lift -= 0.03 * wind + 0.08 * push * e
          footLz += -0.06 * wind + 0.22 * push * e
          footRz += 0.04 * wind - 0.16 * push * e
          flare = 1.2 * wind + 2.4 * push * e
          face = push > 0 ? 3 : 0
          break
        }
      }
      if (!holding && this.poseT > duration + this.poseHold + 0.22) this.pose = null
    }
    if (this.reviveK > 0.01) {
      // 救人：單膝跪下，一隻手伸向倒下的人
      const r = this.reviveK
      lean += 0.36 * r
      lift -= 0.34 * r
      footLz += (0.25 - footLz) * r
      footRz += (-0.33 - footRz) * r
      footRh += (0.02 - footRh) * r
      toeR += (1.35 - toeR) * r
      armLx += (-1.15 - armLx) * r
      armLz += (0.1 - armLz) * r
      foreL += (-0.3 - foreL) * r
      headX += 0.28 * r
      plant = Math.max(plant, r)
      flare = Math.max(flare, r * (0.8 + 0.3 * Math.sin(time * 9)))
    }
    if (this.hurtT < 1) {
      const h = (1 - this.hurtT) ** 2
      lean -= 0.3 * h
      lift -= 0.05 * h
      headX -= 0.25 * h
      armLz += 0.5 * h
      armRz -= 0.25 * h
      if (this.hurtT < 0.75) face = 2
    }
    if (this.downK > 0.01) {
      // 倒下：仰躺、頭和肩膀墊高一點、手攤在地上、一隻腳微微彎著，法杖躺在手邊
      const d = this.downK
      hang = Math.max(hang, d)
      airLz += (0.05 - airLz) * d
      airLy += (-0.67 - airLy) * d
      airRz += (0.1 - airRz) * d
      airRy += (-0.655 - airRy) * d
      toeAir += (0.45 - toeAir) * d
      armLx += (0.45 - armLx) * d
      armLz += (1.1 - armLz) * d
      foreL += (-0.35 - foreL) * d
      armRx += (0.5 - armRx) * d
      armRz += (-0.95 - armRz) * d
      foreR += (-0.25 - foreR) * d
      // 法杖平躺在地上（身體沒有完全躺平、上半身還墊高一點，要扣回來）
      staff += (-0.17 - staff) * d
      headX += (0.1 - headX) * d
      headY *= 1 - d
      headZ *= 1 - d
      twist *= 1 - d
      lean += (0.14 - lean) * d
      roll *= 1 - d
      flare *= 1 - d
      plant = 0
      if (d > 0.3) face = 1
    }

    const j = reset ? 1 : snappy ? fast : k
    // 倒下：整個人往後躺平，腳往前滑出去（身體躺在原本站的地方）
    const height = (lift - 0.012) * ratio * (1 - this.downK)
    this.body.rotation.x = -1.5 * this.downK
    this.body.position.y = height + 0.1 * this.downK
    this.body.position.z = 0.6 * this.downK
    // 站著不動、沒在做別的事：換成這個流派自己的站姿
    const restful = idle > 0.6 && !this.pose && !b.aiming && this.hurtT >= 1 && this.reviveK < 0.05 && this.landT >= 0.6
    this.idleK += ((restful ? 1 : 0) - this.idleK) * (reset ? 1 : 1 - Math.exp(-dt * (restful ? 5 : 16)))
    const calm = this.idleK
    // 側著跑時下半身轉向跑的方向；站著時重心壓在一隻腳上、慢慢換
    const hipsYaw = running ? clamp(backward ? wrapAngle(moveAngle - Math.PI) : moveAngle, -0.9, 0.9) * run : 0
    const shift = (stance.shift * calm + sway * 0.008 * idle) * (1 - this.downK)
    const tilt = stance.hip * calm + sway * 0.02 * idle
    bones.hips.position.x = shift
    this.hipTurn.to(run * 0.08 * (1 - this.downK), hipsYaw + s * 0.16 * run, tilt - c * 0.05 * run, reset ? 1 : k)
    const hips = this.hipTurn.quat(bones.hips.quaternion)
    // 腳：照髖關節現在離地多高，算出腳踝要放在哪
    const legRate = reset ? 1 : 1 - Math.exp(-dt * 36)
    const planted = (1 - hang) * (1 - run * 0.3)
    const foot = (leg: Leg, side: number, fz: number, fh: number, toe: number, aHz: number, aHy: number, turn: number) => {
      // 骨盆歪一邊的話，兩邊的髖關節不一樣高
      const high = p.legY + height + side * Math.sin(this.hipTurn.z) * Math.abs(leg.thigh.position.x)
      const gz = fz * ratio
      const gy = leg.ankle + fh * ratio - high
      const out = side * (0.02 + stance.gap * calm) - shift / leg.reach - this.hipTurn.z * (1 - hang)
      leg.step(gz + (aHz * ratio - gz) * hang, gy + (aHy * ratio - gy) * hang, toe + (toeAir - toe) * hang + this.hipTurn.x * -1, out, turn * (1 - run) * (1 - hang) - hipsYaw * 0.12, planted, legRate)
    }
    foot(legL, 1, footLz, footLh, toeL, airLz, airLy, 0.1 + stance.turn[0] * calm)
    foot(legR, -1, footRz, footRh, toeR, airRz, airRy, -0.1 + stance.turn[1] * calm)

    // 上半身：彎腰分給脊椎和胸口兩節；骨盆已經轉的要扣掉
    this.torso.to(lean, twist, roll - tilt * 0.9 + s * 0.02 * run, j)
    const bend = this.qa.copy(hips).invert().multiply(this.torso.quat(this.qb))
    bones.spine.quaternion.copy(ONE).slerp(bend, 0.5)
    bones.chest.quaternion.copy(bones.spine.quaternion)
    // 吸氣時胸口抬一點
    bones.chest.quaternion.multiply(euler(this.qc, -0.012 * breath * (1 - this.downK), 0, 0))
    this.headTurn.to(headX - lean * 0.5, headY - twist * 0.7, headZ - roll * 0.5 + tilt * 0.5, j)
    euler(bones.neck.quaternion, this.headTurn.x * 0.35, this.headTurn.y * 0.35, this.headTurn.z * 0.35)
    euler(bones.head.quaternion, this.headTurn.x * 0.65, this.headTurn.y * 0.65, this.headTurn.z * 0.65)

    // 手臂：先照上面算的角度；站著不動時改成手要搆到的位置
    const open = stance.open * (1 - this.downK)
    armL.up.to(armLx, 0, armLz + open * Math.max(0, 1 - Math.abs(armLz)), j).quat(armL.upper.quaternion)
    armL.low.to(foreL, 0, 0, j).quat(armL.fore.quaternion)
    armR.up.to(armRx, 0, armRz - open * Math.max(0, 1 - Math.abs(armRz)), j).quat(armR.upper.quaternion)
    armR.low.to(foreR, 0, 0, j).quat(armR.fore.quaternion)
    if (calm > 0.01) {
      const chest = this.tmp2.set(0, p.hipY, 0).add(bones.spine.position).add(bones.chest.position)
      const place = (arm: Arm, at: [number, number, number], pole: [number, number, number]) => {
        const target = this.tmp.set(at[0], at[1] + breath * 0.004, at[2]).sub(chest)
        arm.reach(target, PULL.set(pole[0], pole[1], pole[2]), this.qa, this.qb)
        arm.upper.quaternion.slerp(this.qa, calm)
        arm.fore.quaternion.slerp(this.qb, calm)
      }
      place(armR, stance.right.at, stance.right.pole)
      if (stance.left.at && stance.left.pole) place(armL, stance.left.at, stance.left.pole)
    }
    // 手舉高時肩膀跟著抬
    for (const [arm, side] of [
      [armL, 1],
      [armR, -1],
    ] as const) {
      const raised = this.tmp.set(0, -1, 0).applyQuaternion(arm.upper.quaternion).y
      euler(arm.shoulder.quaternion, 0, 0, side * clamp(raised + 0.35, 0, 1.2) * 0.28)
      arm.upper.quaternion.premultiply(this.qa.copy(arm.shoulder.quaternion).invert())
    }
    // 左手：叉腰、張開、放鬆；放招時張開手指
    const act = this.pose ? 1 : 0
    const left = stance.left
    const leftCurl = act ? 0.12 : RELAXED + 0.25 * run + (left.curl - RELAXED) * calm
    armL.grip(leftCurl, act ? 1 : (left.spread ?? 0) * calm, reset ? 1 : k)
    const wrist = left.hand ?? [0, 0, 0]
    euler(armL.hand.quaternion, wrist[0] * calm - 0.25 * act, wrist[1] * calm, wrist[2] * calm)
    armR.grip(FIST, 0, 1)

    // 法杖的角度是相對身體的（0 是直立、π/2 是指向正前方），手腕轉過去配合它：
    // 手掌盡量順著前臂，差太多時讓法杖在手心裡斜一點
    this.staffAngle += (staff - this.staffAngle) * j
    const arm = this.qa.copy(armR.shoulder.quaternion).multiply(armR.upper.quaternion).multiply(armR.fore.quaternion)
    const along = this.tmp.set(0, -1, 0).applyQuaternion(arm)
    const axis = this.tmp2.set(0, Math.cos(this.staffAngle), Math.sin(this.staffAngle))
    const palm = Y.copy(along).addScaledVector(axis, -along.dot(axis) * 0.62).normalize()
    const thumb = Z.copy(axis).addScaledVector(palm, -axis.dot(palm)).normalize()
    palm.negate()
    const hand = this.qb.setFromRotationMatrix(M.makeBasis(X.crossVectors(palm, thumb), palm, thumb))
    armR.hand.quaternion.copy(arm).invert().multiply(hand)
    // 站著不動時把法杖拄在地上：照手現在多高，讓法杖在手裡往下滑到杖尾碰到地
    this.plantK += ((plant > 0.6 && b.grounded ? 1 : 0) - this.plantK) * (reset ? 1 : 1 - Math.exp(-dt * 7))
    const pole = bones.staff
    if (pole) {
      const spec = p.model.extra.staff
      const inHand = this.qc.copy(hand).invert()
      pole.quaternion.copy(inHand).multiply(this.qd.setFromAxisAngle(AXIS_X, this.staffAngle))
      let slide = 0
      if (this.plantK > 0.01) {
        const y = armR.hand.getWorldPosition(this.tmp).y - b.y
        const upright = Math.max(0.5, Math.cos(this.staffAngle + this.torso.x))
        slide = clamp(y / upright - spec.butt - 0.012, -0.25, 0.35) * this.plantK
      }
      // 握在手心：手腕往手指那邊一點、往手心一點
      pole.position.set(0.028, -0.068, 0.006).addScaledVector(this.tmp2.set(0, 1, 0).applyQuaternion(pole.quaternion), -slide)
    }

    // 頭髮、裙子、披風：迎面的風（跑步、下墜、衝刺），加上放招時從腳底往上吹的風
    const liftTo = down ? 0 : (b.grounded ? 0 : clamp(-b.vy / 11, -0.5, 1.2)) + billow
    const swingTo = down ? 0 : clamp(-Math.sin(moveAngle) * pace * 0.6 - turn * 0.07, -1, 1)
    const h = Math.min(dt, 0.05)
    this.liftV = spring(this.lift, this.liftV, liftTo, 60, 8, h)
    this.lift += this.liftV * h
    this.swingV = spring(this.swing, this.swingV, swingTo, 60, 8, h)
    this.swing += this.swingV * h
    this.root.updateMatrixWorld(true)
    const gust = 0.5 + 0.5 * Math.sin(time * 0.9 + this.seed) * Math.sin(time * 0.37 + this.seed * 3)
    const calmWind = this.downK > 0.5 ? 0 : 0.5 + 0.7 * gust
    if (reset) p.sway.reset()
    // 迎面的風有上限：衝刺時裙子才不會整個掀過去
    const blow = Math.min(1, 7.5 / Math.max(speed, 0.01))
    p.sway.update(
      dt,
      b.x,
      b.y,
      b.z,
      -b.vx * blow + calmWind * 0.9 + Math.sin(time * 2.3 + this.seed) * 0.25,
      clamp(-b.vy * 0.55, -4, 5) + billow * 9,
      -b.vz * blow + calmWind * 0.5 + Math.cos(time * 1.9 + this.seed) * 0.25,
      -b.y,
    )

    // 光環、飄在旁邊的東西：慢慢轉，倒下時縮到看不見
    if (bones.halo) {
      const shine = 1 - this.downK
      bones.halo.scale.setScalar(Math.max(0.01, shine))
      const { spin, swing } = p.model.extra.halo ?? { spin: 0.25, swing: 0 }
      euler(bones.halo.quaternion, Math.sin(time * 1.3 + this.seed) * 0.04, 0, time * spin + Math.sin(time * 1.7 + this.seed) * swing)
    }

    // 表情：平常會眨眼
    this.blinkT -= dt
    if (this.blinkT < -0.13) this.blinkT = 1.6 + Math.random() * 3.4
    const want = [face === 1 ? 1 : face === 0 && this.blinkT < 0 ? 1 : 0, face === 3 ? 1 : 0, face === 2 ? 1 : 0, face === 0 ? 0.25 * calm : 0]
    for (let i = 0; i < 4; i++) {
      this.faceK[i] += (want[i] - this.faceK[i]) * (reset ? 1 : 1 - Math.exp(-dt * (i === 0 ? 45 : 18)))
      const slot = p.model.looks.indexOf(LOOKS[i])
      if (slot < 0) continue
      for (const mesh of [p.face, p.over]) if (mesh?.morphTargetInfluences) mesh.morphTargetInfluences[slot] = this.faceK[i]
    }

    // 水晶：慢慢轉、上下浮，施法時變亮變大（平常不要太亮：太亮顏色會被洗成白的）
    this.flare += (flare - this.flare) * fast
    const hot = Math.min(2, this.flare)
    const alive = 1 - this.downK * 0.8
    this.gemMaterial.uniforms.uHot.value = (0.25 + this.flare * 0.9 + Math.sin(time * 3.1) * 0.08) * alive
    this.gemMaterial.uniforms.uTime.value = time
    this.gem.rotation.y = time * p.model.extra.staff.turn
    this.gem.position.y = p.model.extra.staff.tip + Math.sin(time * 2.3) * 0.012
    this.gem.scale.setScalar(1 + hot * 0.16)
    this.halo.scale.setScalar(0.85 + hot * 0.45)
    this.haloColor.copy(this.glow).multiplyScalar((0.45 + 0.5 * hot) * alive)
    this.look.uGlow.value = (0.85 + 0.15 * Math.sin(time * 1.7 + this.seed) + hot * 0.6) * (1 - this.downK * 0.75)

    const ward = this.ward
    const warded = shield && !down
    this.wardT = warded ? this.wardT + dt : 0
    ward.mesh.visible = this.shieldK > 0.02
    if (ward.mesh.visible) {
      // 一格一格拼起來，剛套上去最亮；沒有了就往外碎開
      const u = ward.u
      u.uTime.value = time
      u.uShow.value = warded ? Math.min(1, this.wardT / 0.5) : 1
      u.uBreak.value = warded ? 0 : 1 - this.shieldK
      u.uAlpha.value = 0.5 + 0.6 * Math.exp(-this.wardT * 1.6)
      u.uHit.value.w = Math.max(0, u.uHit.value.w - dt * 1.9)
      ward.mesh.scale.set(1.16, 1.24, 1.16)
    }
  }

  /** 護盾被打到：從 (`x`, `z`) 那個方向往四周盪開一圈 */
  ripple(x: number, z: number) {
    const a = Math.atan2(x - this.root.position.x, z - this.root.position.z) - this.root.rotation.y
    const hit = this.ward.u.uHit.value
    hit.x = Math.sin(a) * 0.95
    hit.y = 0.3
    hit.z = Math.cos(a) * 0.95
    hit.w = 1
  }

  /**
   * 殘影：把上一格畫出來的姿勢凍起來的一份身體。`node` 不動的話就在原地，可以整個搬到別的地方；
   * `free` 把凍起來的骨頭丟掉（材質由放它的人丟）
   */
  ghost(pal: Palette): { node: Group; u: ShaderMaterial['uniforms']; free: () => void } {
    const { skeleton, model } = this.p
    const still = new Skeleton(skeleton.bones, skeleton.boneInverses)
    still.boneMatrices?.set(skeleton.boneMatrices?.subarray(0, still.boneMatrices.length) ?? [])
    still.update = () => {}
    const material = ghostLook(pal)
    material.uniforms.uFoot.value = this.root.position.y
    const node = new Group()
    // 範圍直接給：不給的話 three 會把每個頂點照骨頭算一遍，每一個殘影都要停一下
    const around = new Sphere(this.root.position.clone(), 2.6)
    for (const part of [model.parts.body, model.parts.face]) {
      if (!part) continue
      const mesh = new SkinnedMesh(part, material)
      mesh.boundingSphere = around
      // 骨頭已經是世界座標；身體不跟著 `node` 抵銷掉，搬得動
      mesh.bindMode = DetachedBindMode
      mesh.bind(still, new Matrix4())
      mesh.frustumCulled = false
      mesh.renderOrder = 4
      node.add(mesh)
    }
    return { node, u: material.uniforms, free: () => still.dispose() }
  }

  /** 描邊要不要畫（低畫質省下來） */
  outline(on: boolean) {
    this.materials.line.visible = on
  }

  /** 補光的顏色和亮度：場景給 */
  light(color: Color) {
    this.look.uKey.value.copy(color)
  }

  /** 角色中心（胸口）的位置 */
  chest(out: Vector3): Vector3 {
    return out.copy(this.root.position).setY(this.root.position.y + 1)
  }

  dispose() {
    this.strip()
    for (const material of Object.values(this.materials)) material.dispose()
    this.gemMaterial.dispose()
    this.haloMaterial.dispose()
    this.haloGeometry.dispose()
    this.ward.dispose()
    this.root.removeFromParent()
  }
}
/** 表情的順序，跟 `faceK` 一樣 */
const LOOKS = ['blink', 'shout', 'hurt', 'smile']
const PULL = new Vector3()
