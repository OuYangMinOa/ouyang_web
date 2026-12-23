// 法師的模型和動作。模型全部用程式捏出來（沒有模型檔）：身體是一節一節收圓的肢體，臉是畫在畫布上的貼圖（會眨眼），
// 頭髮是一束一束掃出來的，四個流派各有自己的帽子、衣服、法杖。衣服的顏色寫在頂點上，所以一根骨頭只畫一次；
// 斗篷、圍巾、垂在背後的長髮是會飄的布，花樣也是畫在畫布上的。
// 動作全部照當下的狀態算（站、跑、跳、衝刺、各種施法姿勢、被打、倒下、救人），不用事先做好的動畫檔：
// 腳用兩節的反向運動學踩在地上，布、頭髮、帽子用彈簧跟在後面晃。
import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  DoubleSide,
  Euler,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  Matrix3,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OctahedronGeometry,
  Quaternion,
  SRGBColorSpace,
  ShaderMaterial,
  Sphere,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
  type Material,
  type Object3D,
  type Texture,
} from 'three'
import { breathe } from './air'
import { clamp, wrapAngle, type HeroBody } from './online'
import { CLASSES, type ClassId, type SpellDef } from './spec'

type Pose = SpellDef['pose']
type ClassDef = (typeof CLASSES)[ClassId]

/** 每種施法動作播多久（秒） */
const POSE_TIME: Record<Pose, number> = { thrust: 0.38, rapid: 0.22, raise: 0.7, sweep: 0.55, float: 1.1, lance: 0.6 }

/** 讓角色的輪廓在暗的場景裡亮一圈（背光也看得清楚） */
export function rim(material: MeshStandardMaterial, color: number | Color, power = 1) {
  // 傳 Color 進來的話直接用那一個（之後改它的值，輪廓光就跟著變）
  const value = typeof color === 'number' ? new Color(color).multiplyScalar(power) : color
  material.onBeforeCompile = (shader) => {
    breathe(shader)
    shader.uniforms.uRim = { value }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRim;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uRim * pow( 1.0 - clamp( dot( normalize( vViewPosition ), normal ), 0.0, 1.0 ), 2.4 );',
      )
  }
}

// 護盾：一顆一片一片切面拼起來的晶殼（圓滑的球殼看起來像肥皂泡）。切面的稜線是亮的，每一片各自一明一滅
const shieldVertex = /* glsl */ `
  attribute vec3 bary;
  attribute float face;
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vB;
  varying float vF;
  void main() {
    vN = normalize( normalMatrix * normal );
    vec4 mv = modelViewMatrix * vec4( position, 1.0 );
    vV = normalize( -mv.xyz );
    vB = bary;
    vF = face;
    gl_Position = projectionMatrix * mv;
  }
`
const shieldFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uTime;
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vB;
  varying float vF;
  void main() {
    float f = pow( clamp( 1.0 - abs( dot( normalize( vN ), normalize( vV ) ) ), 0.0, 1.0 ), 2.0 );
    float e = min( vB.x, min( vB.y, vB.z ) );
    float line = 1.0 - smoothstep( 0.0, fwidth( e ) * 1.5 + 0.012, e );
    float blink = pow( 0.5 + 0.5 * sin( uTime * 2.6 + vF * 6.2832 ), 4.0 );
    float a = line * ( 0.22 + 0.78 * f ) * 0.85 + ( 0.03 + 0.3 * blink ) * ( 0.25 + 0.75 * f );
    // 背面那一半淡一點：前後兩層稜線疊在一起太花
    if ( ! gl_FrontFacing ) a *= 0.35;
    gl_FragColor = vec4( uColor, a * uAlpha );
  }
`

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

// ───────────────────────── 身材 ─────────────────────────
// 單位是公尺，角色面向 +z、左手邊是 +x。頭頂大約 1.58，頭身比約 4.6（頭大一點比較可愛）。

/** 腰（上半身和下半身從這裡分開轉）離地多高 */
const HIP = 0.8
/** 髖關節：離中線多遠、比腰低多少 */
const HIP_X = 0.08
const HIP_DROP = 0.03
const THIGH = 0.355
const SHIN = 0.335
/** 腳踝離鞋底多高 */
const ANKLE = 0.08
/** 肩關節（相對於腰） */
const SHOULDER_X = 0.17
const SHOULDER_Y = 0.345
const UPPER = 0.235
const FORE = 0.215
/** 手腕到手心 */
const HAND = 0.04
/** 脖子（頭從這裡轉，相對於腰）、頭的中心比脖子高多少、頭的三個半徑 */
const NECK = 0.44
const HEAD_Y = 0.165
const RX = 0.156
const RY = 0.17
const RZ = 0.162

const DEG = Math.PI / 180
const TAU = Math.PI * 2

// ───────────────────────── 造形的工具 ─────────────────────────

const v3 = (x: number, y: number, z: number) => new Vector3(x, y, z)
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
/** 兩個顏色（0xRRGGBB）中間的顏色 */
function mix(a: number, b: number, t: number): number {
  const ch = (shift: number) => Math.round(((a >> shift) & 255) + (((b >> shift) & 255) - ((a >> shift) & 255)) * t)
  return (ch(16) << 16) | (ch(8) << 8) | ch(0)
}
/** 調暗（k < 1）或調亮（k > 1） */
const shade = (c: number, k: number) => (k <= 1 ? mix(0, c, k) : mix(c, 0xffffff, k - 1))

const M4 = new Matrix4()
const M4B = new Matrix4()
const Q = new Quaternion()
const QB = new Quaternion()
const AXIS_X = new Vector3(1, 0, 0)
const EU = new Euler()
const TP = new Vector3()
const TS = new Vector3()
/** 位置、旋轉（弧度，XYZ）、縮放 → 矩陣。回傳的是共用的那一個，要馬上用掉 */
function place(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx): Matrix4 {
  return M4.compose(TP.set(x, y, z), Q.setFromEuler(EU.set(rx, ry, rz)), TS.set(sx, sy, sz))
}
/** 擺在另一個東西（`parent`，例如歪著戴的帽子）上面的位置。一樣是共用的矩陣，要馬上用掉 */
const under = (parent: Matrix4, m: Matrix4) => M4B.multiplyMatrices(parent, m)

function finish(pos: number[], uv: number[], idx: number[]): BufferGeometry {
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

/** 一排一排的點之間補上三角形；`zero(j)` 是第 j 排整排收成一個點（只補一半，不畫沒有面積的三角形） */
function quads(idx: number[], rows: number, cols: number, wrap: boolean, zero: (row: number) => boolean, flip = false) {
  const n = wrap ? cols : cols - 1
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < n; i++) {
      const i1 = (i + 1) % cols
      const a = j * cols + i
      const b = j * cols + i1
      const c = (j + 1) * cols + i1
      const d = (j + 1) * cols + i
      if (!zero(j)) {
        if (flip) idx.push(a, c, b)
        else idx.push(a, b, c)
      }
      if (!zero(j + 1)) {
        if (flip) idx.push(a, d, c)
        else idx.push(a, c, d)
      }
    }
  }
}

type LatheOpt = {
  /** 左右、前後各壓扁或拉寬幾倍 */
  sx?: number
  sz?: number
  /** 半徑照角度、輪廓走到哪裡再乘上多少（衣服的褶） */
  wave?: (a: number, v: number) => number
  /** 只轉一段（弧度，0 是正前方、往左手邊轉） */
  from?: number
  to?: number
}

/**
 * 繞著 y 軸轉出來的面。`profile` 是 [半徑, 高度, 半徑, 高度…]：面朝著「沿輪廓走的時候的右手邊」，
 * 所以由下往上寫的輪廓面朝外；同一點寫兩次是一道稜線；半徑 0 是收成一個尖。
 */
function lathe(profile: number[], sides = 12, o: LatheOpt = {}): BufferGeometry {
  const pos: number[] = []
  const uv: number[] = []
  const idx: number[] = []
  const rows = profile.length / 2
  const wrap = o.from === undefined
  const from = o.from ?? 0
  const to = o.to ?? TAU
  const cols = wrap ? sides : sides + 1
  const sx = o.sx ?? 1
  const sz = o.sz ?? 1
  for (let j = 0; j < rows; j++) {
    const r = profile[j * 2]
    const v = j / (rows - 1)
    for (let i = 0; i < cols; i++) {
      const a = from + ((to - from) * i) / sides
      const k = o.wave ? o.wave(a, v) : 1
      pos.push(Math.sin(a) * r * sx * k, profile[j * 2 + 1], Math.cos(a) * r * sz * k)
      uv.push(i / sides, v)
    }
  }
  quads(idx, rows, cols, wrap, (j) => profile[j * 2] === 0)
  return finish(pos, uv, idx)
}

/** 橢圓球（沒有接縫，之後可以再捏） */
function ball(rx: number, ry = rx, rz = rx, sides = 10, rings = 6): BufferGeometry {
  const profile: number[] = []
  for (let i = 0; i <= rings; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / rings
    profile.push(i === 0 || i === rings ? 0 : Math.cos(a), Math.sin(a))
  }
  const g = lathe(profile, sides)
  g.scale(rx, ry, rz)
  g.computeVertexNormals()
  return g
}

/** 一節肢體：從原點往下 `len`，上下兩頭各是一顆球（關節），中間由 `r0` 收到 `r1` */
function limb(len: number, r0: number, r1: number, sides = 9): BufferGeometry {
  const profile: number[] = []
  const n = 3
  for (let i = 0; i <= n; i++) {
    const a = ((i / n) * Math.PI) / 2
    profile.push(i === 0 ? 0 : Math.sin(a) * r1, -len - Math.cos(a) * r1)
  }
  for (let i = 0; i <= n; i++) {
    const a = ((i / n) * Math.PI) / 2
    profile.push(i === n ? 0 : Math.cos(a) * r0, Math.sin(a) * r0)
  }
  return lathe(profile, sides)
}

/** 一圈毛：鼓鼓的環，沿著圈有一團一團的起伏 */
function fluff(R: number, r: number, lumps: number, amp = 0.1, sides = 18): BufferGeometry {
  const profile: number[] = []
  const n = 8
  for (let i = 0; i <= n; i++) {
    const a = -Math.PI / 2 + (i / n) * TAU
    profile.push(R + Math.cos(a) * r, Math.sin(a) * r)
  }
  const g = lathe(profile, sides, { wave: (a, v) => 1 + amp * Math.sin(a * lumps + v * 9) * (0.6 + 0.4 * Math.sin(a * lumps * 0.5 + 1)) })
  const p = g.getAttribute('position')
  for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getX(i), p.getZ(i))
    p.setY(i, p.getY(i) * (1 + amp * 1.4 * Math.sin(a * lumps + 1.3)))
  }
  g.computeVertexNormals()
  return g
}

type SweepOpt = {
  sides?: number
  steps?: number
  /** 厚度 ÷ 寬度（1 是圓的） */
  flat?: number | ((t: number) => number)
  /** 厚的那個方向大概朝哪 */
  up?: Vector3
  /** 折線（不要彎成圓弧） */
  sharp?: boolean
  roll?: number
}

const ST = new Vector3()
const SN = new Vector3()
const SB = new Vector3()
const SC = new Vector3()

/** 沿著一條線掃出一根管子：`radius(t)` 是粗細（0 就收成一個尖）。頭髮、帽尖、法杖、圍巾都是這樣做的 */
function sweep(points: Vector3[], radius: (t: number) => number, o: SweepOpt = {}): BufferGeometry {
  const sides = o.sides ?? 7
  const steps = o.steps ?? 8
  const curve = o.sharp ? new CatmullRomCurve3(points, false, 'catmullrom', 0) : new CatmullRomCurve3(points, false, 'centripetal')
  const pos: number[] = []
  const uv: number[] = []
  const idx: number[] = []
  const radii: number[] = []
  if (o.up) SN.copy(o.up)
  else SN.set(0, 0, 1)
  for (let j = 0; j <= steps; j++) {
    const t = j / steps
    curve.getPoint(t, SC)
    curve.getTangent(t, ST)
    // 沿路把「上面」帶著走，管子才不會自己扭起來
    SN.addScaledVector(ST, -SN.dot(ST))
    if (SN.lengthSq() < 1e-8) {
      SN.set(ST.y, ST.z, ST.x)
      SN.addScaledVector(ST, -SN.dot(ST))
    }
    SN.normalize()
    SB.crossVectors(SN, ST)
    const r = radius(t)
    radii.push(r)
    const flat = typeof o.flat === 'function' ? o.flat(t) : (o.flat ?? 1)
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * TAU + (o.roll ?? 0)
      const w = Math.cos(a) * r
      const h = Math.sin(a) * r * flat
      pos.push(SC.x + SB.x * w + SN.x * h, SC.y + SB.y * w + SN.y * h, SC.z + SB.z * w + SN.z * h)
      uv.push(i / sides, t)
    }
  }
  quads(idx, steps + 1, sides, true, (j) => radii[j] === 0)
  return finish(pos, uv, idx)
}

/** 一張網格狀的面：`fn(u, v, out)` 給每個點的位置；`wrap` 是 u 方向頭尾接起來 */
function surface(nu: number, nv: number, wrap: boolean, fn: (u: number, v: number, out: Vector3) => void, flip = false): BufferGeometry {
  const pos: number[] = []
  const uv: number[] = []
  const idx: number[] = []
  const cols = wrap ? nu : nu + 1
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i < cols; i++) {
      fn(i / nu, j / nv, SC)
      pos.push(SC.x, SC.y, SC.z)
      uv.push(i / nu, j / nv)
    }
  }
  quads(idx, nv + 1, cols, wrap, () => false, flip)
  return finish(pos, uv, idx)
}

/** 把每個點搬一搬（捏形狀） */
function warp(g: BufferGeometry, fn: (p: Vector3) => void): BufferGeometry {
  const p = g.getAttribute('position')
  for (let i = 0; i < p.count; i++) {
    SC.fromBufferAttribute(p, i)
    fn(SC)
    p.setXYZ(i, SC.x, SC.y, SC.z)
  }
  g.computeVertexNormals()
  return g
}

/** 一片一片的切面（水晶、金屬的稜角） */
function facet(g: BufferGeometry): BufferGeometry {
  const flat = g.index ? g.toNonIndexed() : g
  flat.computeVertexNormals()
  if (flat !== g) g.dispose()
  return flat
}

const gem = (r: number) => new OctahedronGeometry(r, 0)
const box = (w: number, h: number, d: number) => new BoxGeometry(w, h, d)
/** 一個環（躺在 xy 平面上，要套在柱子上的話繞 x 轉 90 度） */
const ring = (R: number, r: number, around = 14, tube = 6) => new TorusGeometry(R, r, tube, around)
/** 兩頭收圓的粗細（`e0`、`e1` 是頭尾各用多長收圓） */
const round = (t: number, e0: number, e1: number) => {
  let k = 1
  if (t < e0) k *= Math.sqrt(1 - (1 - t / e0) ** 2)
  if (t > 1 - e1) k *= Math.sqrt(1 - (1 - (1 - t) / e1) ** 2)
  return k
}

/** 單色，或是照著形狀的方向從第一個顏色漸層到第二個（第三個數字大於 1 的話，第二個顏色只出現在尾端） */
type Paint = number | readonly [from: number, to: number, power?: number]
/** 表面：[粗糙度, 金屬感, 自己發多少光] */
type Surf = readonly [number, number, number]
const CLOTH: Surf = [0.86, 0, 0]
const FUR: Surf = [1, 0, 0]
const LEATHER: Surf = [0.6, 0, 0]
const SKIN: Surf = [0.7, 0, 0]
const HAIR: Surf = [0.56, 0, 0]
const METAL: Surf = [0.46, 0.45, 0]
const lit = (k: number): Surf => [0.4, 0, k]

const CA = new Color()
const CB = new Color()
const CC = new Color()
const VA = new Vector3()
const VB = new Vector3()
const NM = new Matrix3()
const UV = new Vector2()

/** 把很多小塊併成一個網格：顏色、表面寫在頂點上，整塊只畫一次 */
class Mold {
  private readonly pos: number[] = []
  private readonly nor: number[] = []
  private readonly col: number[] = []
  private readonly srf: number[] = []
  private readonly idx: number[] = []

  get empty() {
    return this.idx.length === 0
  }

  /** 加一塊（`g` 用完就丟）：`m` 是擺在哪 */
  add(g: BufferGeometry, paint: Paint, surf: Surf = CLOTH, m: Matrix4 | null = null): this {
    const base = this.pos.length / 3
    const p = g.getAttribute('position')
    const n = g.getAttribute('normal')
    const uv = g.getAttribute('uv')
    const two = typeof paint !== 'number'
    CA.setHex(two ? paint[0] : paint)
    if (two) CB.setHex(paint[1])
    const power = two ? (paint[2] ?? 1) : 1
    if (m) NM.getNormalMatrix(m)
    for (let i = 0; i < p.count; i++) {
      VA.fromBufferAttribute(p, i)
      VB.fromBufferAttribute(n, i)
      if (m) {
        VA.applyMatrix4(m)
        VB.applyMatrix3(NM).normalize()
      }
      this.pos.push(VA.x, VA.y, VA.z)
      this.nor.push(VB.x, VB.y, VB.z)
      if (two && uv) {
        CC.copy(CA).lerp(CB, clamp(uv.getY(i), 0, 1) ** power)
        this.col.push(CC.r, CC.g, CC.b)
      } else this.col.push(CA.r, CA.g, CA.b)
      this.srf.push(surf[0], surf[1], surf[2])
    }
    // 鏡射過的（縮放是負的）三角形要反過來繞
    const mirrored = m !== null && m.determinant() < 0
    const index = g.getIndex()
    const count = index ? index.count : p.count
    for (let i = 0; i < count; i += 3) {
      const a = base + (index ? index.getX(i) : i)
      const b = base + (index ? index.getX(i + 1) : i + 1)
      const c = base + (index ? index.getX(i + 2) : i + 2)
      if (mirrored) this.idx.push(a, c, b)
      else this.idx.push(a, b, c)
    }
    g.dispose()
    return this
  }

  /** `uv` 有給的話照每個點的位置算貼圖座標（臉） */
  build(uv?: (p: Vector3, out: Vector2) => void): BufferGeometry {
    const g = new BufferGeometry()
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new Float32BufferAttribute(this.nor, 3))
    if (uv) {
      const out: number[] = []
      for (let i = 0; i < this.pos.length; i += 3) {
        uv(VA.set(this.pos[i], this.pos[i + 1], this.pos[i + 2]), UV)
        out.push(UV.x, UV.y)
      }
      g.setAttribute('uv', new Float32BufferAttribute(out, 2))
    } else {
      g.setAttribute('color', new Float32BufferAttribute(this.col, 3))
      g.setAttribute('surf', new Float32BufferAttribute(this.srf, 3))
    }
    g.setIndex(this.idx)
    return g
  }
}

/** 角色自己發的一點底光（顏色的一成）：場景再暗、光的顏色再偏，還是看得出衣服原本的顏色 */
const FILL = '0.1'

/**
 * 角色身上的材質：顏色、粗糙度、金屬感、發不發光都寫在頂點上（`color`、`surf`），再加一圈輪廓光。
 * 一個流派共用一個，一根骨頭上的東西不管有幾種質感都只畫一次。`drape` 是布的花樣（兩面都畫、透明的地方剪掉）。
 */
function heroMaterial(rimColor: Color, drape: Texture | null = null): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ vertexColors: true })
  if (drape) {
    material.map = drape
    material.side = DoubleSide
    material.alphaTest = 0.5
    material.alphaToCoverage = true
  }
  material.onBeforeCompile = (shader) => {
    breathe(shader)
    shader.uniforms.uRim = { value: rimColor }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 surf;\nvarying vec3 vSurf;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurf = surf;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRim;\nvarying vec3 vSurf;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurf.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.y;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * ( vSurf.z + ${FILL} ) + uRim * pow( 1.0 - clamp( dot( normalize( vViewPosition ), normal ), 0.0, 1.0 ), 2.4 );`,
      )
  }
  return material
}

// ───────────────────────── 臉 ─────────────────────────
// 臉畫在一張畫布上，貼在頭的正面（左右各 50 度、從下巴到額頭）；畫布分四格：平常、眨眼、被打、施法時喊出聲，
// 換表情只是換貼圖的位移。畫的時候用公釐當單位：原點在頭的中心，x 往角色的左手邊、y 往下。

type Pen = CanvasRenderingContext2D

const CELL = 256
const FACE_ARC = 0.87
const FACE_DOWN = 0.172
const FACE_H = 0.256
const FACE_TOP = CELL * (1 - FACE_DOWN / FACE_H)
const FACE_KX = CELL / 2 / FACE_ARC / 155

type FaceStyle = {
  skin: number
  blush: number
  /** 眼睛的顏色：上面深、下面亮 */
  iris: readonly [number, number]
  lash: number
  brow: number
  /** 眼尾往上吊（正的）還是往下垂（負的） */
  slant: number
  mouth: 'smirk' | 'calm' | 'grin' | 'smile'
}

const css = (c: number, a = 1) => `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a})`

const EYE_X = 57
const EYE_Y = 39
const EYE_W = 22.5
const EYE_H = 30.5

function drawEye(g: Pen, s: FaceStyle, side: number, state: number) {
  const cx = side * EYE_X
  const cy = EYE_Y
  const w = EYE_W
  const h = EYE_H
  g.lineCap = 'round'
  g.lineJoin = 'round'
  // 眉毛：施法時壓低、往中間皺
  const by = cy - h - 9
  const fierce = state === 3 ? 1 : 0
  g.strokeStyle = css(s.brow)
  g.lineWidth = 3.6
  g.beginPath()
  if (state === 2) {
    g.moveTo(cx - side * 16, by - 5)
    g.quadraticCurveTo(cx + side * 2, by + 1, cx + side * 18, by + 5)
  } else {
    g.moveTo(cx - side * 16, by + 2 + fierce * 7)
    g.quadraticCurveTo(cx + side * 2, by - 3.5 + fierce * 2, cx + side * 20, by + 0.5 - s.slant * 3 - fierce * 2)
  }
  g.stroke()
  if (state === 1) {
    // 閉著：一道往下彎的弧
    g.strokeStyle = css(s.lash)
    g.lineWidth = 3.8
    g.beginPath()
    g.moveTo(cx - side * (w - 1), cy + 7)
    g.quadraticCurveTo(cx, cy + 18, cx + side * (w + 1), cy + 6 - s.slant * 3)
    g.stroke()
    g.lineWidth = 2.2
    g.beginPath()
    g.moveTo(cx + side * (w + 1), cy + 6 - s.slant * 3)
    g.lineTo(cx + side * (w + 7), cy + 2 - s.slant * 4)
    g.stroke()
    return
  }
  if (state === 2) {
    // 被打：> <
    g.strokeStyle = css(s.lash)
    g.lineWidth = 4.6
    g.beginPath()
    g.moveTo(cx + side * 17, cy - 14)
    g.lineTo(cx - side * 13, cy + 1)
    g.lineTo(cx + side * 17, cy + 15)
    g.stroke()
    return
  }
  g.save()
  g.translate(cx, cy)
  g.rotate(-side * s.slant * 0.1)
  g.translate(-cx, -cy)
  // 眼白
  g.beginPath()
  g.ellipse(cx, cy, w, h, 0, 0, TAU)
  g.fillStyle = '#fffdfa'
  g.fill()
  g.save()
  g.clip()
  // 虹膜：上面深、下面亮；瞳孔；底下一彎亮的
  const iris = g.createLinearGradient(0, cy - h, 0, cy + h)
  iris.addColorStop(0, css(shade(s.iris[0], 0.5)))
  iris.addColorStop(0.42, css(s.iris[0]))
  iris.addColorStop(1, css(s.iris[1]))
  g.fillStyle = iris
  g.beginPath()
  g.ellipse(cx - side * 1.2, cy + 2.5, w * 0.87, h * 0.9, 0, 0, TAU)
  g.fill()
  g.fillStyle = css(shade(s.iris[0], 0.32))
  g.beginPath()
  g.ellipse(cx - side * 1.2, cy + 0.5, w * 0.42, h * 0.47, 0, 0, TAU)
  g.fill()
  g.fillStyle = css(shade(s.iris[1], 1.35), 0.8)
  g.beginPath()
  g.ellipse(cx - side * 1.2, cy + h * 0.66, w * 0.5, h * 0.2, 0, 0, TAU)
  g.fill()
  // 上眼皮壓下來的影子
  const lid = g.createLinearGradient(0, cy - h, 0, cy - h * 0.2)
  lid.addColorStop(0, 'rgba(30,14,40,0.5)')
  lid.addColorStop(1, 'rgba(30,14,40,0)')
  g.fillStyle = lid
  g.fillRect(cx - w, cy - h, w * 2, h)
  g.restore()
  // 高光：左上一大顆、右下一小顆
  g.fillStyle = '#ffffff'
  g.beginPath()
  g.ellipse(cx - 7.2, cy - 12, 6.4, 7.4, -0.3, 0, TAU)
  g.fill()
  g.beginPath()
  g.ellipse(cx + 7.8, cy + 12.5, 3, 3.3, 0, 0, TAU)
  g.fill()
  // 上睫毛：一道粗粗的弧，眼尾翹起來
  g.fillStyle = css(s.lash)
  g.beginPath()
  g.ellipse(cx, cy + 1.5, w + 3.6, h + 5 + fierce, 0, Math.PI * 1.06, Math.PI * 1.94)
  g.ellipse(cx, cy + 3.6, w + 0.4, h + 0.2 - fierce * 2.5, 0, Math.PI * 1.94, Math.PI * 1.06, true)
  g.closePath()
  g.fill()
  g.beginPath()
  g.moveTo(cx + side * (w + 0.5), cy - 8)
  g.quadraticCurveTo(cx + side * (w + 6.5), cy - 13, cx + side * (w + 10), cy - 20)
  g.lineTo(cx + side * (w + 3), cy - 3)
  g.closePath()
  g.fill()
  // 下睫毛：眼尾淡淡一道
  g.strokeStyle = css(s.lash, 0.55)
  g.lineWidth = 1.8
  g.beginPath()
  if (side > 0) g.ellipse(cx, cy, w + 0.8, h + 0.8, 0, Math.PI * 0.1, Math.PI * 0.4)
  else g.ellipse(cx, cy, w + 0.8, h + 0.8, 0, Math.PI * 0.6, Math.PI * 0.9)
  g.stroke()
  g.restore()
}

function drawMouth(g: Pen, s: FaceStyle, state: number) {
  const line = css(0x8a4338)
  const inside = css(0x74242a)
  g.lineCap = 'round'
  g.lineJoin = 'round'
  g.strokeStyle = line
  g.lineWidth = 2.8
  if (state === 2) {
    g.fillStyle = inside
    g.beginPath()
    g.ellipse(0, 106, 7.5, 8, 0, 0, TAU)
    g.fill()
    return
  }
  if (state === 3 || s.mouth === 'grin') {
    // 張開的嘴：上面一排牙、裡面一點舌頭
    const w = state === 3 ? 11 : 16
    const top = state === 3 ? 98 : 99
    const deep = state === 3 ? 17 : 15
    g.beginPath()
    g.moveTo(-w, top)
    g.lineTo(w, top)
    g.quadraticCurveTo(w * 0.85, top + deep, 0, top + deep)
    g.quadraticCurveTo(-w * 0.85, top + deep, -w, top)
    g.closePath()
    g.fillStyle = inside
    g.fill()
    g.save()
    g.clip()
    g.fillStyle = '#fff8f2'
    g.fillRect(-w, top, w * 2, 4.5)
    g.fillStyle = css(0xe98080)
    g.beginPath()
    g.ellipse(0, top + deep, w * 0.55, 5, 0, 0, TAU)
    g.fill()
    g.restore()
    g.lineWidth = 1.8
    g.stroke()
    return
  }
  g.beginPath()
  if (s.mouth === 'smirk') {
    g.moveTo(-14, 102)
    g.quadraticCurveTo(-1, 110, 13, 99)
    g.stroke()
    // 一顆小虎牙
    g.fillStyle = '#fff8f2'
    g.beginPath()
    g.moveTo(5.5, 103.5)
    g.lineTo(10.5, 101.5)
    g.lineTo(8.5, 108)
    g.closePath()
    g.fill()
  } else if (s.mouth === 'calm') {
    g.moveTo(-8, 103)
    g.quadraticCurveTo(0, 106.5, 8, 103)
    g.stroke()
  } else {
    g.moveTo(-13, 101)
    g.quadraticCurveTo(0, 111, 13, 101)
    g.stroke()
  }
}

function drawFace(g: Pen, s: FaceStyle, state: number) {
  // 瀏海在額頭上的影子
  const shadow = g.createLinearGradient(0, -84, 0, -6)
  shadow.addColorStop(0, css(mix(s.skin, 0x5a2a3a, 0.3)))
  shadow.addColorStop(1, css(mix(s.skin, 0x5a2a3a, 0.3), 0))
  g.fillStyle = shadow
  g.fillRect(-140, -84, 280, 80)
  // 腮紅
  for (const side of [-1, 1]) {
    const blush = g.createRadialGradient(side * 83, 76, 0, side * 83, 76, 26)
    blush.addColorStop(0, css(s.blush, state === 2 ? 0.75 : 0.55))
    blush.addColorStop(1, css(s.blush, 0))
    g.fillStyle = blush
    g.fillRect(side * 83 - 27, 49, 54, 54)
  }
  // 鼻子：一個小點
  g.fillStyle = css(mix(s.skin, 0x8a3a2a, 0.35), 0.6)
  g.beginPath()
  g.ellipse(0, 76, 2.3, 1.6, 0, 0, TAU)
  g.fill()
  drawEye(g, s, -1, state)
  drawEye(g, s, 1, state)
  drawMouth(g, s, state)
}

function faceTexture(s: FaceStyle): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = CELL * 2
  const g = canvas.getContext('2d')
  if (g) {
    g.fillStyle = css(s.skin)
    g.fillRect(0, 0, CELL * 2, CELL * 2)
    for (let i = 0; i < 4; i++) {
      const x = (i % 2) * CELL
      const y = (i >> 1) * CELL
      g.save()
      g.beginPath()
      g.rect(x, y, CELL, CELL)
      g.clip()
      g.setTransform(FACE_KX, 0, 0, 1, x + CELL / 2, y + FACE_TOP)
      drawFace(g, s, i)
      g.restore()
      g.setTransform(1, 0, 0, 1, 0, 0)
    }
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.repeat.set(0.5, 0.5)
  texture.anisotropy = 4
  return texture
}

/** 臉的貼圖座標：正面那一塊對到畫布，其他地方都落在畫布的邊上（邊上是純膚色） */
function faceUv(p: Vector3, out: Vector2) {
  const a = Math.atan2(p.x, p.z)
  out.set(clamp(0.5 + a / (2 * FACE_ARC), 0, 1), Math.abs(a) > 2.2 ? 0 : clamp((p.y - HEAD_Y + FACE_DOWN) / FACE_H, 0, 1))
}

/** 頭：圓圓的、臉頰鼓、下巴收尖一點，兩邊各一隻耳朵 */
function headGeometry(): BufferGeometry {
  const skull = warp(ball(1, 1, 1, 22, 14), (p) => {
    let kx = 1
    let kz = 1
    if (p.y < 0) {
      const s = (-p.y) ** 1.7
      kx = 1 - 0.3 * s
      kz = p.z > 0 ? 1 - 0.2 * s : kx
    }
    if (p.z > 0) kz *= 0.96
    const cheek = Math.exp(-((p.y + 0.4) ** 2) / 0.05) * Math.max(0, p.z) * 0.06
    p.set(p.x * RX * kx * (1 + cheek), HEAD_Y + p.y * RY, p.z * RZ * kz)
  })
  const mold = new Mold().add(skull, 0xffffff, SKIN)
  for (const side of [1, -1]) mold.add(ball(0.02, 0.036, 0.026, 7, 5), 0xffffff, SKIN, place(side * (RX - 0.002), HEAD_Y - 0.022, -0.012, 0, side * 0.35, 0))
  return mold.build(faceUv)
}

// ───────────────────────── 布上的花樣 ─────────────────────────
// 斗篷、圍巾、長髮的花樣也是畫在畫布上的。透明的地方那裡的布就沒有了，下緣的形狀（火舌、毛邊、燕尾、髮尾）是這樣剪出來的。

type ClothArt = { w: number; h: number; draw: (g: Pen) => void }

/** 0～1 之間固定的亂數（花樣每次畫出來都一樣） */
const hash = (i: number) => {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

/** 只畫在 (x, 0, w, h) 這一格裡 */
function cell(g: Pen, x: number, w: number, h: number, draw: () => void) {
  g.save()
  g.beginPath()
  g.rect(x, 0, w, h)
  g.clip()
  draw()
  g.restore()
}

/** 由上到下的漸層 */
function wash(g: Pen, x: number, y: number, w: number, h: number, top: number, bottom: number) {
  const fill = g.createLinearGradient(0, y, 0, y + h)
  fill.addColorStop(0, css(top))
  fill.addColorStop(1, css(bottom))
  g.fillStyle = fill
  g.fillRect(x, y, w, h)
}

function dot(g: Pen, x: number, y: number, r: number) {
  g.beginPath()
  g.arc(x, y, r, 0, TAU)
  g.fill()
}

function diamond(g: Pen, x: number, y: number, rx: number, ry: number) {
  g.beginPath()
  g.moveTo(x, y - ry)
  g.lineTo(x + rx, y)
  g.lineTo(x, y + ry)
  g.lineTo(x - rx, y)
  g.closePath()
  g.fill()
}

/** 剪掉一塊（那裡的布就沒有了） */
function cut(g: Pen, path: () => void) {
  g.save()
  g.globalCompositeOperation = 'destination-out'
  g.fillStyle = '#000'
  g.beginPath()
  path()
  g.fill()
  g.restore()
}

/**
 * 把下緣剪成一個一個的尖：`tips` 是每個尖多長（0～1，乘上 `depth`）。
 * `bulge` 是尖的形狀：負的往裡凹（像冰柱、筆尖），0 是直的，正的往外鼓（像花瓣）
 */
function fringe(g: Pen, x: number, w: number, bottom: number, depth: number, tips: number[], bulge = 0) {
  const n = tips.length
  const top = bottom - depth
  const k = 0.5 + 0.5 * bulge
  cut(g, () => {
    g.moveTo(x - 2, top)
    for (let i = 0; i < n; i++) {
      const x0 = x + (i / n) * w
      const x1 = x + ((i + 1) / n) * w
      const xm = (x0 + x1) / 2
      const ty = top + depth * tips[i]
      g.quadraticCurveTo(xm + (x0 - xm) * k, top + (ty - top) * k, xm, ty)
      g.quadraticCurveTo(xm + (x1 - xm) * k, top + (ty - top) * k, i === n - 1 ? x1 + 2 : x1, top)
    }
    g.lineTo(x + w + 2, bottom + 4)
    g.lineTo(x - 2, bottom + 4)
    g.closePath()
  })
}

/** 下緣中間剪一個三角形的缺口（燕尾） */
function notch(g: Pen, x: number, w: number, bottom: number, depth: number) {
  cut(g, () => {
    g.moveTo(x + w / 2, bottom - depth)
    g.lineTo(x + w * 0.92, bottom + 2)
    g.lineTo(x + w * 0.08, bottom + 2)
    g.closePath()
  })
}

/** 一絲一絲的頭髮 */
function strands(g: Pen, x: number, w: number, h: number, light: number, dark: number, seed: number) {
  g.lineCap = 'round'
  const n = Math.round(w / 8)
  for (let i = 0; i < n; i++) {
    const at = x + ((i + 0.5 + (hash(seed + i) - 0.5) * 0.7) / n) * w
    g.strokeStyle = css(i % 2 ? light : dark, 0.25 + 0.3 * hash(seed + i * 3))
    g.lineWidth = 1.5 + hash(seed + i * 7) * 3.5
    g.beginPath()
    g.moveTo(at, 0)
    g.bezierCurveTo(at + (hash(seed + i * 11) - 0.5) * 10, h * 0.35, at + (hash(seed + i * 13) - 0.5) * 10, h * 0.7, at + (hash(seed + i * 17) - 0.5) * 8, h)
    g.stroke()
  }
}

/** 一片雪花 */
function flake(g: Pen, cx: number, cy: number, r: number) {
  g.save()
  g.translate(cx, cy)
  g.lineCap = 'round'
  g.lineWidth = r * 0.12
  for (let i = 0; i < 6; i++) {
    g.rotate(Math.PI / 3)
    g.beginPath()
    g.moveTo(0, 0)
    g.lineTo(0, -r)
    for (const [at, len] of [
      [0.48, 0.32],
      [0.76, 0.2],
    ]) {
      g.moveTo(0, -r * at)
      g.lineTo(r * len * 0.87, -r * (at + len * 0.5))
      g.moveTo(0, -r * at)
      g.lineTo(-r * len * 0.87, -r * (at + len * 0.5))
    }
    g.stroke()
  }
  g.restore()
}

function clothTexture(art: ClothArt): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = art.w
  canvas.height = art.h
  const g = canvas.getContext('2d')
  if (g) art.draw(g)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

// ───────────────────────── 零件 ─────────────────────────

type Bone =
  | 'hips'
  | 'thighL'
  | 'thighR'
  | 'shinL'
  | 'shinR'
  | 'footL'
  | 'footR'
  | 'torso'
  | 'skirtF'
  | 'skirtB'
  | 'skirtS'
  | 'head'
  | 'upperL'
  | 'upperR'
  | 'foreL'
  | 'foreR'
  | 'grip'
  | 'staff'

/** 會晃的東西（帽子、頭髮、掛飾）：繞著 (x, y, z) 轉，用彈簧跟在身體後面 */
type SwaySpec = {
  x: number
  y: number
  z: number
  /** 彈簧多硬、多快停下來 */
  stiff: number
  damp: number
  /** 往前跑時往後倒多少（弧度；立著的東西給負的）、往下掉時掀起來多少、橫著動時歪多少 */
  back: number
  lift: number
  side: number
  /** 倒下時額外轉多少、往上（頭頂的方向）和往前（臉的方向）滑多少：帽子滑下來蓋住臉，不會插進地裡 */
  nod?: number
  slipY?: number
  slipZ?: number
}

type Piece = {
  bone: Bone
  geometry: BufferGeometry
  /** 左右對稱的肢體：右邊用左邊的鏡射 */
  mirror: boolean
  /** 貼著臉的那一塊（用每個角色自己的材質，才能各眨各的眼） */
  face: boolean
  sway: SwaySpec | null
  /** 自己慢慢轉（聖詠者的光環）：繞著 (x, y, z) 的 y 軸，每秒幾弧度 */
  spin: { x: number; y: number; z: number; speed: number; tilt: number } | null
}

/** 一條掛著的布（斗篷、圍巾的尾巴、垂在背後的長髮） */
type StripSpec = {
  cols: number
  rows: number
  /** 上緣中間的位置（相對於腰） */
  x: number
  y: number
  z: number
  /** 上緣多寬、彎成多大的弧（半角，弧度；0 是平的） */
  width: number
  arc?: number
  /** 彎成弧的布往下是整圈張開（斗篷），還是維持同一個弧（一束頭髮） */
  tube?: boolean
  /** 平的布條到下緣寬成幾倍 */
  spread?: number
  length: number
  /** 靜止時往外張多少（弧度）；`drape` 是最上面那一段再多張多少（要先翻過肩膀上的東西） */
  out: number
  drape?: number
  phase: number
  /** 直的褶有幾道、多深（公尺） */
  folds?: number
  fold?: number
  /** 靜止時左右彎來彎去多少（細長的帶子才不會像一片板子） */
  curl?: number
  /** 用花樣的哪一塊：[左, 上, 右, 下]（0～1，上面是掛著的那一頭） */
  uv: readonly [number, number, number, number]
}
type ClothSpec = {
  strips: StripSpec[]
  /** 多輕：越大越容易飄起來 */
  light: number
  /** 抖動的幅度 */
  flutter: number
  /** 自己發多少光（火焰色的圍巾） */
  glow?: number
  art: ClothArt
}

type StaffSpec = {
  /** 水晶在握的地方上面多高、杖尾在下面多長 */
  tip: number
  butt: number
  crystal: BufferGeometry
  /** 水晶拉長幾倍、每秒轉幾弧度 */
  stretch: number
  turn: number
}

/** 一個流派的衣服：做的時候一根骨頭一個模子，做完每個模子變成一個網格 */
class Tailor {
  readonly molds = new Map<Bone, Mold>()
  readonly extras: { bone: Bone; mold: Mold; sway: SwaySpec | null; spin: Piece['spin'] }[] = []

  on(bone: Bone): Mold {
    let mold = this.molds.get(bone)
    if (!mold) {
      mold = new Mold()
      this.molds.set(bone, mold)
    }
    return mold
  }

  /** 另外一塊會晃的 */
  sway(bone: Bone, spec: SwaySpec): Mold {
    const mold = new Mold()
    this.extras.push({ bone, mold, sway: spec, spin: null })
    return mold
  }

  spin(bone: Bone, spec: NonNullable<Piece['spin']>): Mold {
    const mold = new Mold()
    this.extras.push({ bone, mold, sway: null, spin: spec })
    return mold
  }
}

type LegLook = {
  thigh: Paint
  /** 大腿上下的粗細（寬褲子粗一點） */
  thighR?: readonly [number, number]
  shin: Paint
  boot: Paint
  /** 靴筒到小腿的哪裡（0 是腳踝、1 是膝蓋） */
  bootTop: number
  cuff: number | null
  cuffSurf?: Surf
  sole: number
  toe: 'round' | 'curl' | 'chunky'
}

/** 腿和靴子（做左腳，右腳是鏡射） */
function legs(t: Tailor, o: LegLook) {
  const [r0, r1] = o.thighR ?? [0.074, 0.056]
  t.on('thighL').add(limb(THIGH, r0, r1, 10), o.thigh)
  const shin = t.on('shinL')
  shin.add(limb(SHIN, 0.056, 0.043), o.shin)
  const wide = o.toe === 'chunky' ? 0.01 : 0
  const top = -SHIN * (1 - o.bootTop)
  shin.add(lathe([0.046 + wide, -SHIN - 0.012, 0.05 + wide, -SHIN + 0.07, 0.061 + wide, top], 9), o.boot, LEATHER)
  if (o.cuff !== null) shin.add(lathe([0.058 + wide, top - 0.032, 0.069 + wide, top - 0.028, 0.071 + wide, top + 0.006, 0.058 + wide, top + 0.012], 9), o.cuff, o.cuffSurf ?? METAL)
  const foot = t.on('footL')
  const big = o.toe === 'chunky' ? 1.16 : 1
  const curl = o.toe === 'curl'
  const path = curl
    ? [v3(0, -0.036, -0.058), v3(0, -0.04, 0), v3(0, -0.046, 0.075), v3(0, -0.042, 0.135), v3(0, -0.012, 0.172), v3(0, 0.024, 0.16)]
    : [v3(0, -0.036, -0.058), v3(0, -0.04, 0), v3(0, -0.046, 0.07), v3(0, -0.05, 0.128 * big)]
  const shoe = sweep(path, (u) => 0.05 * big * round(u, 0.16, curl ? 0.55 : 0.3), { sides: 8, steps: curl ? 11 : 7, flat: 0.86, up: v3(0, 1, 0) })
  // 鞋底是平的
  warp(shoe, (p) => {
    if (p.y < -ANKLE + 0.014) p.y = -ANKLE + 0.014
  })
  foot.add(shoe, o.boot, LEATHER)
  const y = -ANKLE + 0.008
  foot.add(sweep([v3(0, y, -0.064), v3(0, y, 0.02), v3(0, y, 0.13 * big)], (u) => 0.053 * big * round(u, 0.2, 0.3), { sides: 8, steps: 5, flat: 0.16, up: v3(0, 1, 0) }), o.sole, LEATHER)
}

type ArmLook = {
  upper: Paint
  upperSurf?: Surf
  fore: Paint
  foreSurf?: Surf
  hand: number
  handSurf?: Surf
}

/** 手臂和手：左手是張開、放鬆的，右手是握著法杖的拳頭（跟著法杖轉） */
function arms(t: Tailor, o: ArmLook) {
  t.on('upperL').add(limb(UPPER, 0.05, 0.043), o.upper, o.upperSurf ?? CLOTH)
  for (const bone of ['foreL', 'foreR'] as const) t.on(bone).add(limb(FORE, 0.043, 0.035), o.fore, o.foreSurf ?? CLOTH)
  const hs = o.handSurf ?? SKIN
  const left = t.on('foreL')
  left.add(ball(0.019, 0.04, 0.031, 8, 6), o.hand, hs, place(0, -FORE - 0.042, 0.004))
  left.add(ball(0.017, 0.03, 0.027, 8, 5), o.hand, hs, place(-0.005, -FORE - 0.072, 0.006, 0, 0, -0.2))
  left.add(ball(0.011, 0.024, 0.012, 6, 4), o.hand, hs, place(-0.008, -FORE - 0.046, 0.03, 0.5, 0, 0))
  const grip = t.on('grip')
  grip.add(ball(0.035, 0.04, 0.04, 8, 6), o.hand, hs)
  grip.add(ball(0.013, 0.022, 0.015, 6, 4), o.hand, hs, place(0.012, 0.028, 0.03, 0.4, 0, 0))
}

type SkirtLook = {
  sx: number
  sz: number
  /** 一圈有幾道褶、褶多深 */
  pleats: number
  depth: number
  /** 前面開衩的半角（度）；0 是不開 */
  gap?: number
  paint: Paint
  inside: number
  hem?: { color: number; width: number; surf?: Surf }
  /** 下緣上面再一條色帶：離下緣多高、多寬 */
  stripe?: { color: number; at: number; width: number }
  /** 長的下襬裡面再一層襯裙（給顏色）：跑起來前後兩片分開時，兩邊露出來的是布，不是腿 */
  under?: Paint
}

/** 下襬的褶：越靠近下緣越深 */
const pleat = (pleats: number, depth: number) => (a: number, v: number) => 1 + depth * Math.cos(a * pleats) * (1 - v) ** 1.2

/** 會擺的下襬：`profile` 由下襬寫到腰。分成前後兩片，各自繞著腰轉，腿往前踢、往後蹬時才不會穿出來 */
function skirt(t: Tailor, profile: number[], o: SkirtLook) {
  const wave = pleat(o.pleats, o.depth)
  const inner: number[] = []
  for (let i = profile.length - 2; i >= 0; i -= 2) inner.push(profile[i], profile[i + 1])
  const [r0, y0, r1, y1] = profile
  const v1 = 1 / (profile.length / 2 - 1)
  /** 貼在下襬最下面那一段外面的一圈（金邊、色帶）：每一排是 [高度, 浮出來多少]，褶跟著下襬走 */
  const band = (rows: [number, number][]) => {
    const fs = rows.map(([y]) => (y - y0) / (y1 - y0))
    return {
      profile: rows.flatMap(([y, lift], i) => [r0 + (r1 - r0) * fs[i] + lift, y]),
      wave: (a: number, v: number) => {
        const f = fs[Math.round(v * (rows.length - 1))]
        return (r0 * wave(a, 0) * (1 - f) + r1 * wave(a, v1) * f) / (r0 + (r1 - r0) * f)
      },
    }
  }
  const bands: { rows: [number, number][]; color: number; surf: Surf }[] = []
  if (o.hem) {
    bands.push({
      rows: [
        [y0 - 0.005, 0.003],
        [y0 + 0.003, 0.009],
        [y0 + o.hem.width, 0.006],
      ],
      color: o.hem.color,
      surf: o.hem.surf ?? CLOTH,
    })
  }
  if (o.stripe) {
    const a = y0 + o.stripe.at
    const b = a + o.stripe.width
    bands.push({
      rows: [
        [a - 0.004, 0.001],
        [a, 0.005],
        [b, 0.005],
        [b + 0.004, 0.001],
      ],
      color: o.stripe.color,
      surf: CLOTH,
    })
  }
  const part = (bone: Bone, from: number, to: number) => {
    const m = t.on(bone)
    const sides = Math.max(3, Math.round(((o.pleats * 4 + 8) * (to - from)) / TAU))
    m.add(lathe(profile, sides, { sx: o.sx, sz: o.sz, wave, from, to }), o.paint)
    m.add(lathe(inner, sides, { sx: o.sx * 0.975, sz: o.sz * 0.975, wave: (a, v) => wave(a, 1 - v), from, to }), o.inside)
    for (const b of bands) {
      const around = band(b.rows)
      m.add(lathe(around.profile, sides, { sx: o.sx, sz: o.sz, wave: around.wave, from, to }), b.color, b.surf)
    }
  }
  // 前後兩片在身體兩側疊一點，接縫才不會透光
  const side = Math.PI / 2 + 0.1
  const gap = (o.gap ?? 0) * DEG
  if (gap > 0) {
    part('skirtF', gap, side)
    part('skirtF', -side, -gap)
  } else part('skirtF', -side, side)
  part('skirtB', Math.PI - side, Math.PI + side)
  if (o.under !== undefined) {
    const m = t.on('skirtS')
    const sides = o.pleats * 4 + 8
    m.add(lathe(profile, sides, { sx: o.sx * 0.95, sz: o.sz * 0.95, wave }), o.under)
    for (const b of bands) {
      const around = band(b.rows)
      m.add(lathe(around.profile, sides, { sx: o.sx * 0.95, sz: o.sz * 0.95, wave: around.wave }), b.color, b.surf)
    }
  }
}

/** 上半身：一個左右比前後寬的筒子，`profile` 由腰寫到領口 */
const trunk = (profile: number[], sx = 1.2, sz = 0.94) => lathe(profile, 14, { sx, sz })
/** 脖子 */
const neck = (m: Mold, skin: number) => m.add(lathe([0.036, 0.385, 0.034, 0.475], 8), skin, SKIN)

/** 頭上的一點：從頭頂往下 `th` 度、從正面往左手邊轉 `ph` 度，`k` 是離頭皮多遠（1 是貼著） */
const hp = (th: number, ph: number, k = 1.08) =>
  v3(Math.sin(th * DEG) * Math.sin(ph * DEG) * RX * k, HEAD_Y + Math.cos(th * DEG) * RY * k, Math.sin(th * DEG) * Math.cos(ph * DEG) * RZ * k)

const LOCK_UP = new Vector3()
type LockOpt = { flat?: number; sharp?: number; steps?: number; sides?: number; root?: number }
/** 一束頭髮：沿著 `path` 走，`w` 是最寬的地方的半寬；根部圓圓的，尾巴收尖 */
function lock(path: Vector3[], w: number, o: LockOpt = {}): BufferGeometry {
  const mid = path[Math.min(1, path.length - 1)]
  // 扁的那一面朝外
  LOCK_UP.set(mid.x, mid.y - HEAD_Y, mid.z).normalize()
  const root = o.root ?? 0.12
  return sweep(path, (u) => w * Math.min(1, Math.sqrt(u / root)) * (1 - u) ** (0.7 * (o.sharp ?? 1)), { sides: o.sides ?? 6, steps: o.steps ?? 7, flat: o.flat ?? 0.5, up: LOCK_UP })
}

/** 蓋在頭上的那一層頭髮：髮際線在前面比較高（`front` 度）、兩邊蓋到耳朵（`side`）、後面到脖子（`back`） */
function hairCap(front: number, side: number, back: number, puff = 1.07): BufferGeometry {
  return surface(
    20,
    7,
    true,
    (u, v, out) => {
      const ph = u * TAU
      const c = Math.cos(ph)
      const f = smooth(0.3, 0.85, c)
      const b = smooth(0.1, -0.7, c)
      const th = v * (side + (front - side) * f + (back - side) * b) * DEG
      // 後腦勺蓬一點
      const k = puff + 0.05 * b * Math.sin(th)
      out.set(Math.sin(th) * Math.sin(ph) * RX * k, HEAD_Y + Math.cos(th) * RY * k, Math.sin(th) * Math.cos(ph) * RZ * k)
    },
    true,
  )
}

/** 水晶：一片一片的切面各有深淺（材質不吃光，深淺寫在頂點上，轉起來才看得出是立體的） */
function jewel(g: BufferGeometry): BufferGeometry {
  const flat = facet(g)
  const n = flat.getAttribute('normal')
  const color = new Float32Array(n.count * 3)
  for (let i = 0; i < n.count; i += 3) {
    VB.fromBufferAttribute(n, i)
    // 朝上的切面亮、朝下的暗，相鄰的再錯開一點
    const k = clamp(0.7 + 0.24 * VB.y + 0.16 * Math.sin(VB.x * 5 + VB.z * 3 + i), 0.42, 1)
    color.fill(k, i * 3, i * 3 + 9)
  }
  flat.setAttribute('color', new Float32BufferAttribute(color, 3))
  return flat
}

/** 這個流派除了網格以外的東西 */
type Outfit = {
  face: FaceStyle
  cloths: ClothSpec[]
  staff: StaffSpec
}

// ───────────────────────── 炎術士：大大的彎帽子、短短的蓬裙外套、火焰色的圍巾 ─────────────────────────

function pyro(t: Tailor, def: ClassDef): Outfit {
  const robe = def.robe
  const robeD = shade(robe, 0.7)
  const robeL = mix(robe, 0xe24a26, 0.45)
  const gold = def.trim
  const flame = 0xf2601a
  const flameL = 0xffc94f
  const ember = 0xc5380f
  const scarfA = 0xf7a826
  const scarfB = 0xffcb52
  const cream = 0xf7e9d0
  const dark = 0x2e2436
  const leather = 0x5e3a2a
  const skin = 0xf7d2b3
  const hairA = 0x8f2c18
  const hairB = 0xff9a3c
  const hat = 0x4f1c26
  const hatL = 0x73283a
  const lining = 0xb8431c

  legs(t, { thigh: dark, shin: dark, boot: [shade(leather, 0.8), leather], bootTop: 0.66, cuff: gold, sole: 0x2b1b16, toe: 'curl' })
  // 長襪上幾圈條紋
  const stripe = (bone: Bone, y: number, r: number) => t.on(bone).add(lathe([r, y - 0.014, r + 0.003, y - 0.01, r + 0.003, y + 0.01, r, y + 0.014], 9), flame)
  stripe('thighL', -0.29, 0.059)
  stripe('thighL', -0.338, 0.057)
  stripe('shinL', -0.03, 0.055)
  stripe('shinL', -0.078, 0.053)
  arms(t, { upper: robe, fore: [cream, shade(cream, 0.86)], hand: skin })
  // 袖子：肩膀蓬蓬的，手肘一圈金邊；前臂是襯衫的白袖子，袖口翻一圈外套的紅
  const upper = t.on('upperL')
  upper.add(ball(0.07, 0.064, 0.07, 9, 6), [robe, robeL], CLOTH, place(0.004, -0.022, 0))
  upper.add(lathe([0.047, -UPPER - 0.01, 0.053, -UPPER - 0.004, 0.053, -UPPER + 0.016, 0.047, -UPPER + 0.022], 9), gold, METAL)
  for (const bone of ['foreL', 'foreR'] as const) {
    const m = t.on(bone)
    m.add(lathe([0.047, -FORE - 0.006, 0.056, -FORE, 0.05, -FORE + 0.058, 0.042, -FORE + 0.064], 9), [robeD, robeL])
    m.add(lathe([0.05, -FORE + 0.052, 0.054, -FORE + 0.058, 0.05, -FORE + 0.066], 9), gold, METAL)
  }

  // 褲子
  t.on('hips').add(ball(0.118, 0.09, 0.1, 10, 6), dark, CLOTH, place(0, -0.04, 0))

  const torso = t.on('torso')
  torso.add(trunk([0.1, -0.035, 0.094, 0.03, 0.103, 0.13, 0.117, 0.24, 0.113, 0.31, 0.088, 0.365, 0.05, 0.4, 0.04, 0.425]), [robeD, robeL])
  neck(torso, skin)
  // 胸前露出一小塊襯衫、一排金扣子
  torso.add(ball(0.046, 0.062, 0.02, 8, 5), cream, CLOTH, place(0, 0.33, 0.094, -0.28, 0, 0))
  torso.add(sweep([v3(0, 0.275, 0.113), v3(0, 0.14, 0.106), v3(0, 0.02, 0.098)], () => 0.012, { sides: 4, steps: 3, flat: 0.5 }), gold, METAL)
  for (const y of [0.225, 0.15, 0.075]) torso.add(ball(0.012, 0.012, 0.008, 6, 4), gold, METAL, place(0.03, y, 0.1 + (y - 0.075) * 0.05))
  // 腰帶、帶扣、腰邊的小包和一瓶藥水
  torso.add(trunk([0.098, -0.016, 0.108, -0.012, 0.108, 0.03, 0.098, 0.034]), leather, LEATHER)
  torso.add(box(0.052, 0.048, 0.016), gold, METAL, place(0, 0.009, 0.103))
  torso.add(box(0.026, 0.024, 0.018), leather, LEATHER, place(0, 0.009, 0.105))
  torso.add(ball(0.04, 0.042, 0.028, 8, 5), leather, LEATHER, place(-0.122, -0.03, -0.02, 0, 0.2, 0))
  torso.add(ball(0.02, 0.028, 0.02, 7, 5), flameL, lit(0.6), place(0.124, -0.035, 0.0))
  torso.add(lathe([0.008, 0, 0.008, 0.016, 0, 0.018], 6), leather, LEATHER, place(0.124, -0.01, 0.0))
  // 背後腰上一個大蝴蝶結：從後面看不會只是一片紅
  for (const side of [1, -1]) {
    torso.add(ball(0.062, 0.042, 0.024, 8, 5), [shade(cream, 0.86), cream], CLOTH, place(side * 0.062, 0.022, -0.118, 0.1, 0, side * 0.42))
    torso.add(sweep([v3(side * 0.012, 0.0, -0.118), v3(side * 0.035, -0.06, -0.135), v3(side * 0.05, -0.125, -0.158)], (u) => 0.026 * round(u, 0.2, 0.01), { sides: 5, steps: 4, flat: 0.3, up: v3(0, 0, -1) }), [cream, shade(cream, 0.86)])
  }
  torso.add(ball(0.024, 0.026, 0.022, 7, 5), gold, METAL, place(0, 0.018, -0.124))
  // 圍巾：繞脖子兩圈，結打在左肩後面。金黃色的（頭髮是橘的、外套是紅的，三樣東西才分得開）
  torso.add(ring(0.08, 0.043, 16, 7), scarfA, CLOTH, place(0, 0.416, -0.004, Math.PI / 2 + 0.14, 0, 0, 1.12, 1.02, 0.78))
  torso.add(ring(0.072, 0.034, 16, 7), scarfB, CLOTH, place(0.004, 0.45, -0.012, Math.PI / 2 - 0.1, 0, 0.1, 1.1, 1, 0.8))
  torso.add(ball(0.04, 0.036, 0.034, 8, 5), scarfA, CLOTH, place(0.102, 0.425, -0.084))

  // 外套的下襬：一圈深深的褶，前面開衩
  skirt(t, [0.262, -0.3, 0.218, -0.19, 0.15, -0.07, 0.108, 0.006], { sx: 1.14, sz: 0.97, pleats: 9, depth: 0.06, gap: 16, paint: [robeD, robe], inside: shade(robe, 0.42), hem: { color: gold, width: 0.03, surf: METAL } })

  // 頭髮：瀏海往一邊撥、耳前兩束、後面到肩膀、髮尾往外翹
  const head = t.on('head')
  const tips = mix(hairA, hairB, 0.6)
  head.add(hairCap(50, 118, 128), [hairA, mix(hairA, hairB, 0.25)], HAIR)
  const bangs: [number, number, number, number, number][] = [
    [-8, 4, 28, 86, 0.046],
    [14, 27, 30, 89, 0.044],
    [-27, -23, 30, 87, 0.044],
    [37, 47, 34, 97, 0.04],
    [-45, -51, 34, 99, 0.04],
  ]
  for (const [p0, p1, t0, t1, w] of bangs) head.add(lock([hp(t0, p0, 1.07), hp(t0 + (t1 - t0) * 0.45, p0 + (p1 - p0) * 0.4, 1.13), hp(t0 + (t1 - t0) * 0.8, p1, 1.11), hp(t1, p1, 1.05)], w), [hairA, tips], HAIR)
  for (const side of [1, -1]) {
    head.add(lock([hp(50, side * 62, 1.08), hp(88, side * 66, 1.12), v3(side * 0.152, HEAD_Y - 0.1, 0.07), v3(side * 0.142, HEAD_Y - 0.2, 0.076), v3(side * 0.128, HEAD_Y - 0.27, 0.07)], 0.036, { steps: 8 }), [hairA, hairB], HAIR)
  }
  // 後面的頭髮：兩層，外層長、內層短，各自往外翹
  const back = t.sway('head', { x: 0, y: HEAD_Y + 0.04, z: -0.02, stiff: 70, damp: 9, back: 0.22, lift: 0.3, side: 0.18 })
  for (let i = 0; i < 9; i++) {
    const ph = 80 + (i * 200) / 8
    const sx = Math.sin(ph * DEG)
    const sz = Math.cos(ph * DEG)
    const long = (1 - 0.1 * Math.abs(i - 4)) * (i % 2 ? 0.86 : 1)
    back.add(
      lock([hp(56, ph, 1.06), hp(96, ph, 1.14), v3(sx * 0.19, HEAD_Y - 0.14 * long, sz * 0.195), v3(sx * 0.205, HEAD_Y - 0.25 * long, sz * 0.21), v3(sx * 0.275, HEAD_Y - 0.32 * long, sz * 0.28)], i % 2 ? 0.058 : 0.07, { steps: 8, flat: 0.55 }),
      [hairA, hairB, 1.3],
      HAIR,
    )
  }

  // 帽子：寬寬的帽簷、往後彎的尖頂，整頂往後戴一點（露出臉），會跟著動作晃；倒下時滑下來蓋住臉
  const hatMold = t.sway('head', { x: 0, y: HEAD_Y + 0.09, z: -0.01, stiff: 85, damp: 7, back: -0.07, lift: -0.1, side: -0.05, nod: 0.95, slipY: -0.06, slipZ: 0.13 })
  const H = new Matrix4().copy(place(0, HEAD_Y + 0.088, -0.014, -0.24, 0, 0.05))
  const wavy = (p: Vector3) => {
    const r = Math.hypot(p.x, p.z) / 0.41
    const a = Math.atan2(p.x, p.z)
    p.y += r * r * (0.026 * Math.cos(2 * a) + 0.014 * Math.sin(3 * a + 1))
  }
  hatMold.add(warp(lathe([0.15, 0.002, 0.3, -0.03, 0.41, -0.014, 0.416, -0.005], 20), wavy), [shade(lining, 0.7), lining], CLOTH, H)
  hatMold.add(warp(lathe([0.416, -0.005, 0.41, 0.004, 0.3, -0.012, 0.17, 0.022], 20), wavy), [hat, hatL], CLOTH, H)
  hatMold.add(
    sweep([v3(0, 0, 0), v3(0, 0.16, -0.004), v3(0, 0.32, -0.04), v3(0.012, 0.45, -0.125), v3(0.024, 0.53, -0.245), v3(0.03, 0.535, -0.36), v3(0.024, 0.495, -0.44)], (u) => (0.178 * (1 - u) ** 0.85 + 0.012 * (1 - u)) * (1 + 0.035 * Math.sin(u * 15)), {
      sides: 12,
      steps: 13,
      up: v3(0, 0, 1),
    }),
    [hatL, hat],
    CLOTH,
    H,
  )
  // 帽帶和帶扣（邊數和帽身一樣，才不會一段露出來、一段陷進去）
  hatMold.add(lathe([0.19, 0.006, 0.2, 0.01, 0.195, 0.072, 0.185, 0.076], 12), gold, METAL, H)
  hatMold.add(box(0.07, 0.06, 0.014), shade(gold, 1.25), METAL, under(H, place(0, 0.042, 0.2)))
  hatMold.add(box(0.04, 0.032, 0.016), hat, CLOTH, under(H, place(0, 0.042, 0.202)))
  // 帽尖掛一顆小火晶
  hatMold.add(gem(0.034), flameL, lit(0.8), under(H, place(0.024, 0.455, -0.45)))
  // 帽帶在後面打的蝴蝶結，兩條尾巴垂在帽簷上
  hatMold.add(ball(0.032, 0.028, 0.022, 7, 5), flame, CLOTH, under(H, place(0, 0.04, -0.19)))
  for (const side of [1, -1]) {
    hatMold.add(ball(0.05, 0.034, 0.02, 7, 5), flame, CLOTH, under(H, place(side * 0.058, 0.05, -0.178, 0.2, side * 0.3, side * 0.5)))
    hatMold.add(sweep([v3(side * 0.01, 0.035, -0.19), v3(side * 0.05, 0.01, -0.25), v3(side * 0.08, -0.005, -0.34)], (u) => 0.028 * round(u, 0.2, 0.5), { sides: 5, steps: 5, flat: 0.3, up: v3(0, 1, 0) }), [flame, flameL], CLOTH, H)
  }

  // 法杖：歪歪扭扭的木杖，頂端三根爪子抓著一顆火晶
  const st = t.on('staff')
  const wood = 0x70482f
  const woodD = 0x3e2a20
  st.add(sweep([v3(0, -0.62, 0), v3(0.012, -0.3, 0.004), v3(-0.008, 0.1, -0.006), v3(0.01, 0.5, 0.004), v3(-0.004, 0.85, -0.004), v3(0, 1.04, 0)], (u) => (0.017 + 0.009 * u) * (1 + 0.09 * Math.sin(u * 37)), { sides: 7, steps: 14 }), [woodD, wood], LEATHER)
  st.add(ball(0.024, 0.024, 0.024, 7, 5), gold, METAL, place(0, -0.625, 0))
  st.add(ball(0.032, 0.034, 0.032, 7, 5), wood, LEATHER, place(0, 1.04, 0))
  st.add(lathe([0.025, -0.075, 0.029, -0.07, 0.029, 0.09, 0.025, 0.095], 7), 0x7a2c20, LEATHER)
  for (const y of [-0.075, 0.095]) st.add(ring(0.028, 0.007, 10, 5), gold, METAL, place(0, y, 0, Math.PI / 2))
  const claw: [number, number][] = [
    [0.012, 1.0],
    [0.088, 1.07],
    [0.128, 1.2],
    [0.102, 1.34],
    [0.048, 1.44],
  ]
  for (let i = 0; i < 3; i++) {
    const a0 = (i / 3) * TAU + 0.5
    const pts = claw.map(([r, y], j) => v3(Math.sin(a0 + j * 0.3) * r, y, Math.cos(a0 + j * 0.3) * r))
    st.add(sweep(pts, (u) => 0.022 * (1 - u) ** 0.8 + 0.004, { sides: 6, steps: 9 }), [wood, 0x2c1b17], LEATHER)
    st.add(ball(0.012, 0.012, 0.012, 6, 4), flameL, lit(0.9), place(pts[4].x, pts[4].y, pts[4].z))
  }

  // 圍巾的兩條尾巴：金黃色的底，尾端像燒起來一樣轉成橘紅，剪成火舌的形狀
  const scarf: ClothArt = {
    w: 128,
    h: 256,
    draw: (g) => {
      for (const x of [0, 64]) {
        cell(g, x, 64, 256, () => {
          wash(g, x, 0, 64, 150, scarfB, scarfA)
          wash(g, x, 150, 64, 106, scarfA, ember)
          // 兩邊滾一道深色的邊，尾端兩道橫紋
          g.fillStyle = css(flame, 0.75)
          g.fillRect(x, 0, 6, 256)
          g.fillRect(x + 58, 0, 6, 256)
          g.fillStyle = css(ember)
          g.fillRect(x, 132, 64, 9)
          g.fillRect(x, 146, 64, 4)
          fringe(g, x, 64, 256, 92, x ? [0.62, 1] : [1, 0.55], 0.25)
        })
      }
    },
  }
  return {
    face: { skin, blush: 0xff8a70, iris: [0x9a3212, 0xffb23c], lash: 0x3a1a16, brow: 0x5e2418, slant: 0.5, mouth: 'smirk' },
    cloths: [
      {
        light: 1.25,
        flutter: 1.3,
        glow: 0.14,
        art: scarf,
        strips: [
          { cols: 2, rows: 7, x: 0.128, y: 0.42, z: -0.108, width: 0.085, spread: 1.2, length: 0.6, out: 0.22, phase: 0, curl: 0.18, uv: [0.006, 0, 0.494, 1] },
          { cols: 2, rows: 6, x: 0.084, y: 0.415, z: -0.12, width: 0.075, spread: 1.2, length: 0.44, out: 0.34, phase: 2.1, curl: -0.2, uv: [0.506, 0, 0.994, 1] },
        ],
      },
    ],
    staff: { tip: 1.25, butt: 0.62, crystal: jewel(gem(0.07)), stretch: 1.4, turn: 1.6 },
  }
}

// ───────────────────────── 霜語者：毛邊的兜帽、厚厚的長斗篷 ─────────────────────────

function cryo(t: Tailor, def: ClassDef): Outfit {
  const robe = def.robe
  const navy = shade(robe, 0.72)
  const ice = def.trim
  const fur = 0xf2f6fd
  const dress = 0x4a7cc2
  const dressL = 0x79aee6
  const silver = 0xc6d6e8
  const tights = 0xe6ecf6
  const skin = 0xfbe5da
  const hairA = 0xf0f5ff
  const hairB = 0xa9d2f5
  const hood = mix(robe, def.color, 0.3)
  const hoodD = mix(robe, def.color, 0.1)

  legs(t, { thigh: tights, shin: tights, boot: [shade(dress, 0.8), dress], bootTop: 0.5, cuff: null, sole: 0x1c2b4c, toe: 'chunky' })
  t.on('shinL').add(fluff(0.066, 0.026, 5, 0.12, 12), fur, FUR, place(0, -SHIN * 0.5, 0))
  arms(t, { upper: dress, fore: [dressL, dress], hand: 0xdcecfb, handSurf: CLOTH })
  // 寬袖口，鑲一圈毛
  for (const bone of ['foreL', 'foreR'] as const) {
    const m = t.on(bone)
    m.add(lathe([0.07, -FORE + 0.006, 0.062, -FORE + 0.06, 0.044, -0.02], 9), [dressL, dress])
    m.add(fluff(0.058, 0.024, 5, 0.12, 12), fur, FUR, place(0, -FORE + 0.004, 0))
  }
  t.on('upperL').add(ball(0.06, 0.055, 0.06, 9, 6), dress, CLOTH, place(0.002, -0.02, 0))
  t.on('hips').add(ball(0.116, 0.09, 0.1, 10, 6), tights, CLOTH, place(0, -0.04, 0))

  const torso = t.on('torso')
  torso.add(trunk([0.1, -0.035, 0.094, 0.03, 0.104, 0.14, 0.118, 0.25, 0.113, 0.31, 0.09, 0.365, 0.05, 0.4, 0.04, 0.425]), [dress, dressL])
  neck(torso, skin)
  // 前襟一條淺色的飾帶、三顆菱形的扣子
  torso.add(sweep([v3(0, 0.3, 0.114), v3(0, 0.15, 0.108), v3(0, 0.0, 0.098)], () => 0.03, { sides: 4, steps: 3, flat: 0.3 }), ice, CLOTH)
  for (const y of [0.24, 0.165, 0.09]) torso.add(gem(0.014), silver, METAL, place(0, y, 0.112 + (y - 0.09) * 0.03, 0, 0, 0, 1, 1.3, 0.6))
  // 腰帶和一顆冰晶
  torso.add(trunk([0.098, -0.014, 0.107, -0.01, 0.107, 0.028, 0.098, 0.032]), silver, METAL)
  torso.add(gem(0.026), ice, lit(0.7), place(0, 0.008, 0.106, 0, 0, 0, 1, 1.25, 0.6))
  // 肩上一圈厚厚的毛領，前面用冰晶扣住
  torso.add(fluff(0.172, 0.058, 8, 0.11, 20), fur, FUR, place(0, 0.365, -0.006, 0.08, 0, 0, 1.14, 1, 0.94))
  torso.add(gem(0.03), ice, lit(0.7), place(0, 0.345, 0.2, 0.2, 0, 0, 1, 1.3, 0.7))

  skirt(t, [0.278, -0.5, 0.236, -0.36, 0.166, -0.16, 0.108, 0.006], {
    sx: 1.1,
    sz: 0.98,
    pleats: 7,
    depth: 0.04,
    paint: [dress, dressL],
    inside: navy,
    hem: { color: fur, width: 0.045, surf: FUR },
    stripe: { color: ice, at: 0.062, width: 0.014 },
    under: [dress, dressL],
  })

  // 頭髮：齊瀏海、臉頰兩邊各一束
  const head = t.on('head')
  head.add(hairCap(46, 100, 104), hairA, HAIR)
  for (let i = 0; i < 7; i++) {
    const ph = -45 + i * 15
    const far = Math.abs(i - 3) / 3
    head.add(lock([hp(32, ph * 0.75, 1.08), hp(58, ph * 0.95, 1.13), hp(78 + far * 4, ph, 1.12), hp(87 + far * 6, ph * 1.02, 1.07)], 0.043, { sharp: 0.55, flat: 0.45 }), [hairA, hairB], HAIR)
  }
  for (const side of [1, -1]) {
    head.add(lock([hp(56, side * 60, 1.08), hp(90, side * 63, 1.11), v3(side * 0.136, HEAD_Y - 0.085, 0.094), v3(side * 0.12, HEAD_Y - 0.165, 0.105)], 0.036, { sharp: 0.6, steps: 7 }), [hairA, hairB], HAIR)
  }
  // 兜帽：繞著前後的軸轉出來的殼，往後鼓起來再收成一個軟軟的尖，臉旁邊一圈毛
  const hoodAt = (k: number) => (u: number, v: number, out: Vector3) => {
    const w = u * TAU
    const rho = (v < 0.3 ? 0.2 + 0.046 * Math.sin((v / 0.3) * (Math.PI / 2)) : 0.246 * Math.sqrt(Math.max(0, 1 - ((v - 0.3) / 0.7) ** 2))) * k
    const peak = smooth(0.4, 0.95, v) * (Math.max(0, Math.cos(w)) ** 2 * (1 - smooth(0.82, 1, v)) + smooth(0.82, 1, v))
    let y = HEAD_Y - 0.008 + Math.cos(w) * rho * 1.03 + peak * 0.07
    const floor = HEAD_Y - 0.185
    if (y < floor) y = floor + (y - floor) * 0.2
    out.set(Math.sin(w) * rho, y, 0.09 - v * 0.35 - peak * 0.11)
  }
  head.add(surface(18, 9, true, hoodAt(1)), [hood, hoodD], CLOTH)
  const lining = hoodAt(0.96)
  head.add(
    surface(18, 3, true, (u, v, out) => lining(u, v * 0.5, out), true),
    navy,
    CLOTH,
  )
  // 帽頂一條淺色的滾邊，從額頭一路到帽尖
  const seam = hoodAt(1.02)
  const at = new Vector3()
  const ridge = [0.02, 0.2, 0.4, 0.6, 0.8, 0.95].map((v) => {
    seam(0, v, at)
    return at.clone()
  })
  head.add(sweep(ridge, (u) => 0.024 * round(u, 0.05, 0.4), { sides: 6, steps: 12, flat: 0.3, up: v3(0, 1, 0) }), ice, CLOTH)
  head.add(fluff(0.196, 0.042, 9, 0.12, 22), fur, FUR, place(0, HEAD_Y - 0.008, 0.094, Math.PI / 2, 0, 0, 1, 1, 1.03))
  // 兩根冰角
  for (const side of [1, -1]) {
    head.add(
      facet(sweep([v3(side * 0.1, HEAD_Y + 0.17, -0.03), v3(side * 0.158, HEAD_Y + 0.27, -0.045), v3(side * 0.172, HEAD_Y + 0.39, -0.02)], (u) => 0.036 * (1 - u) ** 0.85, { sides: 5, steps: 4, up: v3(0, 0, 1) })),
      [ice, 0xffffff],
      lit(0.45),
    )
  }
  // 帽尖垂一顆毛球
  const pom = t.sway('head', { x: 0, y: HEAD_Y + 0.06, z: -0.36, stiff: 60, damp: 6, back: 0.5, lift: 0.7, side: 0.5 })
  pom.add(sweep([v3(0, HEAD_Y + 0.06, -0.36), v3(0, HEAD_Y - 0.01, -0.392), v3(0, HEAD_Y - 0.075, -0.395)], () => 0.012, { sides: 5, steps: 4 }), hoodD, CLOTH)
  pom.add(ball(0.046, 0.046, 0.046, 8, 6), fur, FUR, place(0, HEAD_Y - 0.11, -0.395))

  // 法杖：銀白的杖身，頂端兩片冰刃彎成月牙，托著一大顆冰晶
  const st = t.on('staff')
  st.add(lathe([0, -0.64, 0.019, -0.62, 0.016, -0.3, 0.017, 0.4, 0.022, 0.99, 0, 1.01], 8), [shade(silver, 0.75), silver], METAL)
  for (const y of [-0.6, 0.14, 0.96]) st.add(ring(0.025, 0.008, 10, 5), ice, METAL, place(0, y, 0, Math.PI / 2))
  for (const side of [1, -1]) {
    st.add(
      facet(sweep([v3(side * 0.015, 0.98, 0), v3(side * 0.12, 1.07, 0), v3(side * 0.158, 1.24, 0), v3(side * 0.118, 1.4, 0), v3(side * 0.05, 1.5, 0)], (u) => 0.036 * Math.min(1, Math.sqrt(u / 0.1)) * (1 - u) ** 0.9, { sides: 4, steps: 9, flat: 0.45, roll: Math.PI / 4 })),
      [ice, 0xffffff],
      lit(0.35),
    )
  }
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + Math.PI / 4
    st.add(gem(0.03), [ice, 0xffffff], lit(0.3), place(Math.sin(a) * 0.045, 1.03, Math.cos(a) * 0.045, Math.cos(a) * 0.6, 0, -Math.sin(a) * 0.6, 1, 2.4, 1))
  }

  // 斗篷：深藍的底、背上一大片雪花、下緣和前面的開口鑲毛；旁邊兩格是垂在斗篷外面的兩條長辮子
  const W = 384
  const cloak: ClothArt = {
    w: 512,
    h: 512,
    draw: (g) => {
      cell(g, 0, W, 512, () => {
        wash(g, 0, 0, W, 512, navy, mix(robe, def.color, 0.34))
        for (let i = 0; i < 44; i++) {
          g.fillStyle = css(ice, 0.3 + 0.5 * hash(i + 150))
          const r = 1.6 + hash(i + 100) * 2.6
          diamond(g, 20 + hash(i) * (W - 40), 40 + hash(i + 50) * 330, r, r * 1.6)
        }
        g.strokeStyle = css(ice)
        g.fillStyle = css(ice)
        flake(g, W / 2, 170, 64)
        diamond(g, W / 2, 170, 9, 9)
        g.fillRect(0, 398, W, 7)
        for (let x = 16; x < W; x += 32) diamond(g, x, 378, 6, 10)
        // 毛邊：先鋪一條，再把最下面剪掉、補上一團一團的下緣
        g.fillStyle = css(fur)
        g.fillRect(0, 440, W, 40)
        g.fillRect(0, 0, 13, 480)
        g.fillRect(W - 13, 0, 13, 480)
        for (let x = 12; x <= W; x += 26) dot(g, x, 440, 15)
        for (let y = 10; y < 440; y += 24) {
          dot(g, 13, y, 9)
          dot(g, W - 13, y, 9)
        }
        cut(g, () => g.rect(0, 472, W, 40))
        g.fillStyle = css(fur)
        for (let x = 14; x <= W; x += 28) dot(g, x, 468, 18)
        g.fillStyle = css(0xbccdea, 0.7)
        for (let x = 14; x <= W; x += 28) {
          g.beginPath()
          g.ellipse(x + 3, 477, 9, 4, 0, 0, TAU)
          g.fill()
        }
      })
      for (const x of [W, W + 64]) {
        cell(g, x, 64, 512, () => {
          wash(g, x, 0, 64, 512, hairA, hairB)
          strands(g, x, 64, 512, 0xffffff, 0x86aede, x)
          // 髮圈
          g.fillStyle = css(def.color)
          g.fillRect(x, 60, 64, 26)
          g.fillStyle = css(ice)
          g.fillRect(x, 68, 64, 6)
          fringe(g, x, 64, 512, 170, [1], -0.25)
        })
      }
    },
  }
  return {
    face: { skin, blush: 0xffa0a8, iris: [0x2f62b4, 0x8ee6ff], lash: 0x2c3350, brow: 0x9fb4d0, slant: -0.35, mouth: 'calm' },
    cloths: [
      {
        light: 0.72,
        flutter: 0.7,
        art: cloak,
        strips: [
          { cols: 16, rows: 10, x: 0, y: 0.35, z: -0.19, width: 0.62, arc: 1.5, length: 0.98, out: 0.17, phase: 0, folds: 4, fold: 0.02, uv: [0.002, 0, 0.748, 1] },
          { cols: 2, rows: 8, x: 0.088, y: 0.5, z: -0.215, width: 0.085, arc: 1.1, tube: true, length: 0.66, out: 0.2, drape: 0.35, phase: 1, uv: [0.756, 0, 0.87, 1] },
          { cols: 2, rows: 8, x: -0.088, y: 0.5, z: -0.215, width: 0.085, arc: 1.1, tube: true, length: 0.66, out: 0.2, drape: 0.35, phase: 2.3, uv: [0.88, 0, 0.994, 1] },
        ],
      },
    ],
    staff: { tip: 1.26, butt: 0.62, crystal: jewel(gem(0.062)), stretch: 1.9, turn: 1.1 },
  }
}

// ───────────────────────── 雷行者：往後炸開的頭髮、護目鏡、長長的圍巾 ─────────────────────────

function storm(t: Tailor, def: ClassDef): Outfit {
  const indigo = def.robe
  const indigoL = mix(indigo, 0x6a55c8, 0.5)
  const yellow = def.trim
  const violet = def.color
  const night = 0x282044
  const wrap = 0xe4dac6
  const brass = 0xc79a3e
  const strap = 0x3a2a26
  const skin = 0xeebd96
  const hairA = 0x3b2c74
  const hairB = 0xffe066

  legs(t, { thigh: [night, mix(night, indigo, 0.5)], thighR: [0.086, 0.07], shin: wrap, boot: [0x2b2440, 0x3a3158], bootTop: 0.46, cuff: yellow, cuffSurf: CLOTH, sole: yellow, toe: 'chunky' })
  // 寬褲管在膝蓋收口
  t.on('thighL').add(lathe([0.06, -THIGH - 0.012, 0.074, -THIGH - 0.006, 0.074, -THIGH + 0.03, 0.068, -THIGH + 0.036], 10), yellow, CLOTH)
  arms(t, { upper: skin, upperSurf: SKIN, fore: wrap, hand: 0x2b2440, handSurf: LEATHER })
  // 前臂纏著繃帶，左手一個護腕
  for (const bone of ['foreL', 'foreR'] as const) {
    const m = t.on(bone)
    for (let i = 0; i < 4; i++) m.add(ring(0.041 - i * 0.002, 0.007, 9, 4), shade(wrap, 0.86), CLOTH, place(0, -0.04 - i * 0.045, 0, Math.PI / 2 + 0.18, 0, 0))
  }
  t.on('foreL').add(lathe([0.043, -FORE + 0.01, 0.047, -FORE + 0.014, 0.05, -FORE + 0.075, 0.046, -FORE + 0.08], 9), strap, LEATHER)
  t.on('foreL').add(gem(0.016), violet, lit(0.7), place(0.048, -FORE + 0.045, 0, 0, 0, 0, 0.6, 1.2, 1))
  // 上臂一圈臂環
  t.on('upperL').add(lathe([0.046, -0.13, 0.05, -0.126, 0.05, -0.1, 0.046, -0.096], 9), yellow, METAL)

  const hips = t.on('hips')
  hips.add(ball(0.122, 0.094, 0.104, 10, 6), night, CLOTH, place(0, -0.04, 0))

  const torso = t.on('torso')
  torso.add(trunk([0.098, -0.035, 0.092, 0.03, 0.1, 0.13, 0.114, 0.24, 0.11, 0.31, 0.088, 0.362, 0.058, 0.392, 0.052, 0.41]), [indigo, indigoL])
  torso.add(lathe([0.04, 0.37, 0.036, 0.475], 8), skin, SKIN)
  // 背心的下襬、袖口和前面的拉鍊是黃色的滾邊
  torso.add(trunk([0.128, -0.1, 0.132, -0.092, 0.108, -0.02, 0.1, -0.016]), [indigo, indigoL])
  torso.add(trunk([0.13, -0.106, 0.136, -0.098, 0.13, -0.086]), yellow, CLOTH)
  for (const side of [1, -1]) torso.add(ring(0.05, 0.007, 12, 5), yellow, CLOTH, place(side * 0.156, SHOULDER_Y - 0.004, 0, 0, Math.PI / 2 + side * 0.25, 0))
  torso.add(sweep([v3(0, 0.36, 0.09), v3(0, 0.25, 0.109), v3(0, 0.12, 0.1), v3(0, -0.02, 0.095)], () => 0.009, { sides: 4, steps: 5, flat: 0.5 }), yellow, CLOTH)
  // 腰帶、帶扣、兩個小包
  torso.add(trunk([0.096, -0.014, 0.106, -0.01, 0.106, 0.03, 0.096, 0.034]), strap, LEATHER)
  torso.add(box(0.046, 0.044, 0.016), brass, METAL, place(0, 0.01, 0.1))
  torso.add(ball(0.036, 0.04, 0.028, 8, 5), strap, LEATHER, place(0.118, -0.03, -0.02, 0, 0.2, 0))
  torso.add(ball(0.034, 0.038, 0.026, 8, 5), strap, LEATHER, place(-0.1, -0.03, -0.07, 0, -0.8, 0))
  // 背上一道大大的閃電：上面一撇、往右折一小段、下面一撇收成尖
  torso.add(box(0.032, 0.1, 0.008), yellow, lit(0.55), place(0.03, 0.27, -0.108, 0.06, 0, -0.6))
  torso.add(box(0.03, 0.058, 0.008), yellow, lit(0.55), place(0.025, 0.225, -0.109, 0.06, 0, -1.73))
  torso.add(lathe([0, -0.13, 0.024, 0], 4, { sz: 0.2 }), yellow, lit(0.55), place(0.047, 0.23, -0.107, 0.1, 0, -0.6))
  // 圍巾：鬆鬆地繞一大圈，結打在右肩後面
  torso.add(ring(0.086, 0.046, 16, 7), yellow, CLOTH, place(0, 0.41, -0.006, Math.PI / 2 + 0.2, 0, 0, 1.12, 1.04, 0.8))
  torso.add(ball(0.042, 0.038, 0.036, 8, 5), shade(yellow, 0.9), CLOTH, place(-0.1, 0.418, -0.094))

  // 腰後垂兩片布
  const tail = t.on('skirtB')
  const tailShape = [0.2, -0.33, 0.16, -0.16, 0.112, 0.0]
  const tailIn = [0.112, 0.0, 0.16, -0.16, 0.2, -0.33]
  for (const [from, to] of [
    [Math.PI * 0.56, Math.PI * 0.97],
    [Math.PI * 1.03, Math.PI * 1.44],
  ]) {
    tail.add(lathe(tailShape, 5, { sx: 1.08, sz: 1, from, to }), [indigoL, indigo])
    tail.add(lathe(tailIn, 5, { sx: 1.05, sz: 0.975, from, to }), yellow)
    tail.add(lathe([0.203, -0.335, 0.208, -0.325, 0.196, -0.3], 5, { sx: 1.08, sz: 1, from, to }), yellow)
  }

  // 頭髮：頭頂和兩邊是往後、往上炸開的尖刺（輪廓），後腦勺是一層一層往下疊的髮束、髮尾往外翹；只有尖端是黃的
  const head = t.on('head')
  head.add(hairCap(48, 100, 140, 1.06), hairA, HAIR)
  // [從頭頂往下幾度, 從正面轉幾度, 多長, 多寬, 往後甩多少, 往上翹多少]（左右故意不一樣，才不會像一朵花）
  const spikes: [number, number, number, number, number, number][] = [
    [14, 0, 0.17, 0.076, 0.1, 0.05],
    [34, 60, 0.2, 0.082, 0.1, 0.06],
    [34, -60, 0.2, 0.082, 0.1, 0.06],
    [26, 172, 0.27, 0.094, 0.07, 0.11],
    [48, 128, 0.26, 0.09, 0.1, 0.07],
    [50, -120, 0.22, 0.086, 0.1, 0.04],
    [72, 100, 0.21, 0.08, 0.11, 0.02],
    [74, -102, 0.18, 0.076, 0.11, -0.01],
    [98, 116, 0.16, 0.072, 0.08, -0.06],
    [96, -118, 0.18, 0.074, 0.08, -0.05],
  ]
  const centre = v3(0, HEAD_Y, 0)
  for (const [th, ph, len, w, sweepBack, up] of spikes) {
    const root = hp(th, ph, 0.88)
    const out = hp(th, ph, 1).sub(centre).normalize()
    const mid = root.clone().addScaledVector(out, len * 0.5).add(v3(0, up * 0.3, -sweepBack * 0.3))
    const tipAt = root.clone().addScaledVector(out, len).add(v3(0, up, -sweepBack))
    head.add(lock([root, mid, tipAt], w, { sides: 6, steps: 5, flat: 0.6, root: 0.28 }), [hairA, hairB, 2.6], HAIR)
  }
  // [從正面轉幾度, 從哪裡（頭頂往下幾度）, 到哪裡, 多寬, 髮尾翹出來多少]
  const shag: [number, number, number, number, number][] = [
    [176, 40, 102, 0.074, 0.3],
    [146, 50, 110, 0.066, 0.27],
    [-152, 46, 104, 0.068, 0.28],
    [162, 86, 142, 0.062, 0.2],
    [-170, 80, 138, 0.064, 0.22],
    [126, 88, 136, 0.054, 0.18],
    [-134, 86, 138, 0.056, 0.2],
  ]
  for (const [ph, t0, t1, w, flick] of shag) {
    head.add(lock([hp(t0, ph, 1.03), hp(t0 + (t1 - t0) * 0.55, ph, 1.17), hp(t1, ph, 1.1 + flick)], w, { sides: 6, steps: 6, flat: 0.55, root: 0.2 }), [hairA, hairB, 2.6], HAIR)
  }
  const fringeLocks: [number, number, number, number, number][] = [
    [6, -10, 30, 84, 0.044],
    [-20, -34, 32, 90, 0.042],
    [30, 22, 32, 82, 0.042],
    [-44, -56, 36, 98, 0.038],
    [50, 50, 36, 92, 0.038],
  ]
  for (const [p0, p1, t0, t1, w] of fringeLocks) head.add(lock([hp(t0, p0, 1.07), hp(t0 + (t1 - t0) * 0.5, p0 + (p1 - p0) * 0.5, 1.14), hp(t1, p1, 1.08)], w, { sharp: 1.15, steps: 6 }), [hairA, mix(hairA, hairB, 0.7), 2], HAIR)
  // 頭頂一根呆毛
  const ahoge = t.sway('head', { x: 0, y: HEAD_Y + 0.17, z: 0.02, stiff: 55, damp: 5, back: -0.5, lift: -0.4, side: -0.5 })
  ahoge.add(lock([v3(0, HEAD_Y + 0.16, 0.02), v3(0.01, HEAD_Y + 0.26, 0.05), v3(0.02, HEAD_Y + 0.31, 0.11), v3(0.024, HEAD_Y + 0.28, 0.16)], 0.02, { sides: 5, steps: 7, flat: 0.7, root: 0.08 }), [hairA, hairB], HAIR)
  // 護目鏡推在額頭上
  head.add(lathe([0.164, -0.016, 0.17, -0.012, 0.17, 0.014, 0.164, 0.018], 18, { sx: 0.99, sz: 1.03 }), strap, LEATHER, place(0, HEAD_Y + 0.07, 0, -0.16, 0, 0))
  for (const side of [1, -1]) {
    const L = () => place(side * 0.066, HEAD_Y + 0.094, 0.154, Math.PI / 2 - 0.16, 0, -side * 0.34)
    head.add(lathe([0.03, -0.012, 0.043, -0.008, 0.045, 0.018, 0.037, 0.024], 10), brass, METAL, L())
    head.add(lathe([0.037, 0.02, 0.02, 0.028, 0, 0.03], 10), violet, lit(0.55), L())
  }
  head.add(box(0.03, 0.022, 0.02), brass, METAL, place(0, HEAD_Y + 0.1, 0.166, -0.16, 0, 0))

  // 法杖：一根金屬桿，頂端兩支閃電形的叉，中間浮著一顆雷球
  const st = t.on('staff')
  const steel = 0x4a4466
  st.add(lathe([0, -0.6, 0.018, -0.58, 0.016, 0.3, 0.019, 0.96, 0, 0.98], 6), [shade(steel, 0.7), steel], METAL)
  for (const y of [-0.5, -0.24, 0.34, 0.6]) st.add(lathe([0.019, y - 0.018, 0.023, y - 0.014, 0.023, y + 0.014, 0.019, y + 0.018], 6), yellow, METAL)
  st.add(lathe([0.02, -0.08, 0.024, -0.076, 0.024, 0.09, 0.02, 0.094], 7), wrap, CLOTH)
  const coil: [number, number, number][] = [
    [0.04, 0.011, 0.895],
    [0.034, 0.01, 0.94],
    [0.028, 0.009, 0.98],
  ]
  for (const [R, r, y] of coil) st.add(ring(R, r, 12, 5), brass, METAL, place(0, y, 0, Math.PI / 2))
  for (const side of [1, -1]) {
    st.add(
      facet(sweep([v3(side * 0.02, 0.99, 0), v3(side * 0.108, 1.09, 0), v3(side * 0.066, 1.2, 0), v3(side * 0.138, 1.33, 0), v3(side * 0.088, 1.5, 0)], (u) => 0.02 * (1 - u * 0.86), { sides: 4, steps: 16, sharp: true, roll: Math.PI / 4 })),
      [brass, yellow],
      lit(0.25),
    )
  }

  // 圍巾的兩條長尾巴：黃底、兩道紫色的橫紋、尾端剪成燕尾
  const scarf: ClothArt = {
    w: 128,
    h: 256,
    draw: (g) => {
      for (const x of [0, 64]) {
        cell(g, x, 64, 256, () => {
          wash(g, x, 0, 64, 256, yellow, 0xfff2a8)
          g.fillStyle = css(shade(yellow, 0.8))
          g.fillRect(x, 0, 5, 256)
          g.fillRect(x + 59, 0, 5, 256)
          g.fillStyle = css(indigo)
          g.fillRect(x, 158, 64, 16)
          g.fillRect(x, 182, 64, 6)
          notch(g, x, 64, 256, 60)
        })
      }
    },
  }
  return {
    face: { skin, blush: 0xf08a6a, iris: [0x5a3fc8, 0xffdf5a], lash: 0x241a36, brow: 0x2c2350, slant: 0.7, mouth: 'grin' },
    cloths: [
      {
        light: 1.35,
        flutter: 1.4,
        glow: 0.12,
        art: scarf,
        strips: [
          { cols: 2, rows: 9, x: -0.124, y: 0.415, z: -0.114, width: 0.075, spread: 1.15, length: 0.92, out: 0.2, phase: 0, curl: 0.2, uv: [0.006, 0, 0.494, 1] },
          { cols: 2, rows: 7, x: -0.078, y: 0.41, z: -0.128, width: 0.066, spread: 1.15, length: 0.62, out: 0.34, phase: 1.9, curl: -0.22, uv: [0.506, 0, 0.994, 1] },
        ],
      },
    ],
    staff: { tip: 1.25, butt: 0.6, crystal: jewel(new IcosahedronGeometry(0.058, 0)), stretch: 1, turn: 2.6 },
  }
}

// ───────────────────────── 聖詠者：長袍、披肩、頭巾底下垂到腰的長髮、頭上一圈光環 ─────────────────────────

function lumen(t: Tailor, def: ClassDef): Outfit {
  const cream = shade(def.robe, 0.97)
  const creamD = shade(def.robe, 0.74)
  const white = 0xfaf5ea
  const gold = def.trim
  const teal = 0x3f9186
  const tealD = 0x2b6a66
  const skin = 0xf9dcc6
  const hairA = 0xd69c36
  const hairB = 0xf8dc8e

  legs(t, { thigh: white, shin: white, boot: 0xcdb98f, bootTop: 0.14, cuff: gold, sole: 0x7a5c34, toe: 'round' })
  arms(t, { upper: cream, fore: cream, hand: skin })
  // 寬寬的喇叭袖：裡面是青綠色的襯裡，袖口一圈金邊
  for (const bone of ['foreL', 'foreR'] as const) {
    const m = t.on(bone)
    m.add(lathe([0.088, -FORE - 0.012, 0.074, -FORE + 0.06, 0.046, -0.015], 10), [creamD, cream])
    m.add(lathe([0.046, -0.015, 0.072, -FORE + 0.06, 0.086, -FORE - 0.012], 10), tealD)
    m.add(lathe([0.089, -FORE - 0.016, 0.094, -FORE - 0.006, 0.086, -FORE + 0.012], 10), gold, METAL)
  }
  t.on('hips').add(ball(0.116, 0.09, 0.1, 10, 6), white, CLOTH, place(0, -0.04, 0))

  const torso = t.on('torso')
  torso.add(trunk([0.1, -0.035, 0.094, 0.03, 0.104, 0.14, 0.116, 0.25, 0.112, 0.31, 0.09, 0.365, 0.05, 0.4, 0.04, 0.425]), [creamD, cream])
  neck(torso, skin)
  // 腰上一條青綠色的帶子，前面一顆金扣
  torso.add(trunk([0.098, -0.018, 0.107, -0.014, 0.107, 0.034, 0.098, 0.038]), teal)
  for (const y of [-0.014, 0.034]) torso.add(trunk([0.106, y - 0.006, 0.11, y, 0.106, y + 0.006]), gold, METAL)
  torso.add(gem(0.026), gold, METAL, place(0, 0.01, 0.106, 0, 0, 0, 1.1, 1.1, 0.5))
  // 披肩：前後兩片掛在身上，蓋住肩膀的那兩片跟著手臂動（舉手時才不會穿出來）；下緣是波浪形的金邊
  const scallop = (a: number, v: number) => 1 + 0.03 * Math.cos(a * 8) * (1 - v) ** 2
  const cape = [0.228, 0.2, 0.222, 0.226, 0.18, 0.325, 0.1, 0.402, 0.05, 0.432]
  for (const [from, to, sz] of [
    [-1.05, 1.05, 0.9],
    [Math.PI - 1.05, Math.PI + 1.05, 0.8],
  ]) {
    torso.add(lathe(cape, 9, { sx: 1.14, sz, wave: scallop, from, to }), [shade(white, 0.9), white])
    torso.add(lathe([0.18, 0.32, 0.218, 0.226, 0.224, 0.203], 9, { sx: 1.12, sz: sz - 0.02, wave: (a, v) => scallop(a, 1 - v), from, to }), tealD)
    torso.add(lathe([0.231, 0.196, 0.238, 0.206, 0.226, 0.228], 9, { sx: 1.14, sz, wave: (a) => scallop(a, 0), from, to }), gold, METAL)
  }
  const shoulder = t.on('upperL')
  shoulder.add(lathe([0.094, -0.165, 0.09, -0.135, 0.07, -0.03, 0.04, 0.042, 0, 0.054], 10, { sz: 1.25 }), [shade(white, 0.9), white], CLOTH, place(0.012, 0, 0))
  shoulder.add(lathe([0.07, -0.035, 0.088, -0.135, 0.092, -0.162], 10, { sx: 0.97, sz: 1.22 }), tealD, CLOTH, place(0.012, 0, 0))
  shoulder.add(lathe([0.096, -0.17, 0.102, -0.16, 0.092, -0.138], 10, { sz: 1.25 }), gold, METAL, place(0.012, 0, 0))
  // 領口一圈金邊、一顆太陽形的扣子
  torso.add(lathe([0.05, 0.412, 0.058, 0.418, 0.056, 0.45, 0.046, 0.455], 10), gold, METAL)
  torso.add(lathe([0, 0, 0.03, 0.004, 0.03, 0.012, 0, 0.018], 8), gold, METAL, place(0, 0.385, 0.088, Math.PI / 2 - 0.5, 0, 0))
  torso.add(gem(0.016), 0xfff0b8, lit(0.9), place(0, 0.392, 0.1, -0.5, 0, 0, 1, 1, 0.6))

  // 長袍的下襬：最下面一圈金邊，上面再一條青綠色的帶子
  const robeShape = [0.262, -0.69, 0.236, -0.5, 0.16, -0.2, 0.108, 0.006]
  skirt(t, robeShape, {
    sx: 1.1,
    sz: 0.98,
    pleats: 8,
    depth: 0.035,
    paint: [creamD, cream],
    inside: shade(def.robe, 0.5),
    hem: { color: gold, width: 0.036, surf: METAL },
    stripe: { color: teal, at: 0.062, width: 0.06 },
    under: [creamD, cream],
  })
  // 前面垂一條青綠色的聖帶，兩邊滾金邊，中間一個太陽的徽
  const front = t.on('skirtF')
  const folds = pleat(8, 0.035)
  const stole = [0.262, -0.6, 0.246, -0.5, 0.17, -0.2, 0.114, 0.006]
  front.add(lathe(stole, 4, { sx: 1.1, sz: 0.98, wave: folds, from: -0.3, to: 0.3 }), [tealD, teal])
  for (const [from, to] of [
    [0.25, 0.35],
    [-0.35, -0.25],
  ]) {
    front.add(lathe(stole.map((value, i) => (i % 2 === 0 ? value + 0.004 : value)), 2, { sx: 1.1, sz: 0.98, wave: folds, from, to }), gold, METAL)
  }
  front.add(lathe([0.266, -0.615, 0.27, -0.6, 0.262, -0.566], 4, { sx: 1.1, sz: 0.98, wave: folds, from: -0.3, to: 0.3 }), gold, METAL)
  front.add(lathe([0, 0, 0.034, 0.004, 0.034, 0.012, 0, 0.016], 8), gold, METAL, place(0, -0.4, 0.232, Math.PI / 2 - 0.16, 0, 0))
  front.add(gem(0.016), 0xfff0b8, lit(0.8), place(0, -0.4, 0.244, 0, 0, 0, 1, 1, 0.6))

  // 頭髮：中分的瀏海往兩邊撥；後面的長髮是布（會飄）
  const head = t.on('head')
  head.add(hairCap(44, 116, 126), [hairA, mix(hairA, hairB, 0.4)], HAIR)
  for (const side of [1, -1]) {
    head.add(lock([hp(20, side * 6, 1.07), hp(48, side * 28, 1.13), hp(78, side * 50, 1.12), hp(102, side * 62, 1.07)], 0.056, { steps: 8 }), [hairA, hairB], HAIR)
    head.add(lock([hp(24, side * 3, 1.07), hp(60, side * 12, 1.12), hp(84, side * 20, 1.08)], 0.03, { steps: 6 }), [hairA, hairB], HAIR)
  }
  // 臉旁邊兩束長髮垂到胸前（會晃），各套一個金環
  const locks = t.sway('head', { x: 0, y: HEAD_Y + 0.02, z: 0.04, stiff: 60, damp: 7, back: 0.14, lift: 0.2, side: 0.18 })
  for (const side of [1, -1]) {
    locks.add(
      lock([hp(58, side * 66, 1.08), hp(92, side * 68, 1.12), v3(side * 0.158, HEAD_Y - 0.12, 0.072), v3(side * 0.16, HEAD_Y - 0.26, 0.118), v3(side * 0.152, HEAD_Y - 0.38, 0.158), v3(side * 0.146, HEAD_Y - 0.45, 0.172)], 0.04, { steps: 10, sharp: 0.8 }),
      [hairA, hairB],
      HAIR,
    )
    locks.add(ring(0.03, 0.009, 9, 5), gold, METAL, place(side * 0.157, HEAD_Y - 0.3, 0.132, Math.PI / 2 + 0.3, 0, 0))
  }
  // 頭巾：蓋住後腦勺，長髮從底下垂出來；前緣一條金色的髮箍、下緣滾一圈金邊，後面一輪太陽的徽，額頭一顆寶石
  head.add(
    surface(
      12,
      7,
      false,
      (u, v, out) => {
        const ph = (84 + u * 192) * DEG
        const th = v * 127 * DEG
        const k = 1.13 + 0.1 * v * v
        out.set(Math.sin(th) * Math.sin(ph) * RX * k, HEAD_Y + Math.cos(th) * RY * k, Math.sin(th) * Math.cos(ph) * RZ * k)
      },
      true,
    ),
    [white, shade(white, 0.92)],
    CLOTH,
  )
  const bandPath = [118, 80, 40, 0, -40, -80, -118].map((a) => {
    const th = Math.abs(a)
    const ph = a >= 0 ? 84 : -84
    return hp(th, th < 1 ? 0 : ph, 1.15)
  })
  head.add(sweep(bandPath, () => 0.013, { sides: 5, steps: 14, up: v3(0, 0, 1) }), gold, METAL)
  head.add(sweep([84, 116, 148, 180, 212, 244, 276].map((ph) => hp(127, ph, 1.235)), () => 0.011, { sides: 5, steps: 14, up: v3(0, 1, 0) }), gold, METAL)
  const emblem = hp(74, 180, 1.2)
  const E = new Matrix4().copy(place(emblem.x, emblem.y, emblem.z, -Math.PI / 2 + 0.26, 0, 0))
  head.add(lathe([0.024, 0, 0.034, 0.003, 0.034, 0.009, 0.024, 0.012], 10), gold, METAL, E)
  head.add(lathe([0.024, 0.008, 0.012, 0.016, 0, 0.018], 10), teal, lit(0.25), E)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU
    const R = i % 2 ? 0.048 : 0.054
    head.add(gem(0.012), gold, METAL, under(E, place(Math.sin(a) * R, 0.003, Math.cos(a) * R, 0, a, 0, 0.7, 0.3, i % 2 ? 1.1 : 1.7)))
  }
  head.add(sweep([hp(62, -70, 1.1), hp(52, -35, 1.13), hp(48, 0, 1.14), hp(52, 35, 1.13), hp(62, 70, 1.1)], () => 0.008, { sides: 5, steps: 10 }), gold, METAL)
  const brow = hp(50, 0, 1.15)
  head.add(gem(0.02), 0x7fe0cf, lit(0.7), place(brow.x, brow.y, brow.z, -0.5, 0, 0, 1, 1.3, 0.6))
  // 光環：浮在頭頂上慢慢轉的一圈金光
  const halo = t.spin('head', { x: 0, y: HEAD_Y + 0.33, z: -0.02, speed: 0.5, tilt: -0.22 })
  halo.add(ring(0.145, 0.013, 24, 6), 0xffdf8a, lit(0.85), place(0, HEAD_Y + 0.33, -0.02, Math.PI / 2, 0, 0))
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU
    halo.add(gem(0.016), 0xffdf8a, lit(0.85), place(Math.sin(a) * 0.145, HEAD_Y + 0.33, -0.02 + Math.cos(a) * 0.145, 0, a, 0, 0.8, 0.8, 1.9))
  }

  // 法杖：象牙白的杖身，頂端一輪太陽，光晶在中間
  const st = t.on('staff')
  const ivory = 0xefe5d0
  st.add(lathe([0, -0.64, 0.017, -0.62, 0.014, 0.2, 0.017, 1.08, 0, 1.1], 8), [shade(ivory, 0.8), ivory], CLOTH)
  for (const y of [-0.6, -0.09, 0.1, 1.05]) st.add(ring(0.021, 0.007, 10, 5), gold, METAL, place(0, y, 0, Math.PI / 2))
  st.add(gem(0.03), gold, METAL, place(0, 1.115, 0, 0, 0, 0, 1, 1.3, 1))
  st.add(ring(0.118, 0.014, 22, 6), gold, METAL, place(0, 1.26, 0))
  for (let i = 0; i < 8; i++) {
    if (i === 4) continue
    const a = (i / 8) * TAU
    const len = i % 2 ? 0.05 : 0.085
    st.add(lathe([0.016, 0, 0, len], 4), [gold, 0xfff0b8], lit(0.3), place(Math.sin(a) * 0.13, 1.26 + Math.cos(a) * 0.13, 0, 0, 0, -a))
  }

  // 從頭巾底下垂到腰的長髮：一絲一絲的、中間一道反光，髮尾剪成幾個尖；尾端用一條青綠色的緞帶鬆鬆地束著
  const hair: ClothArt = {
    w: 128,
    h: 512,
    draw: (g) => {
      wash(g, 0, 0, 128, 512, hairA, hairB)
      // 一束一束的：每一束兩邊深、中間亮
      for (let i = 0; i < 5; i++) {
        const x = (i * 128) / 5
        const lock = g.createLinearGradient(x, 0, x + 25.6, 0)
        lock.addColorStop(0, css(0x9a6a1c, 0.42))
        lock.addColorStop(0.3, css(0x9a6a1c, 0))
        lock.addColorStop(0.72, css(0x9a6a1c, 0))
        lock.addColorStop(1, css(0x9a6a1c, 0.28))
        g.fillStyle = lock
        g.fillRect(x, 0, 25.6, 512)
      }
      strands(g, 0, 128, 512, 0xfff0c0, 0xa8741f, 7)
      // 反光：一道淺色的橫帶，上下緣是鋸齒
      g.fillStyle = css(0xfff6d0, 0.55)
      g.beginPath()
      g.moveTo(0, 122)
      for (let x = 0; x < 128; x += 16) {
        g.lineTo(x + 8, 104)
        g.lineTo(x + 16, 122)
      }
      for (let x = 128; x > 0; x -= 16) {
        g.lineTo(x - 8, 166)
        g.lineTo(x - 16, 148)
      }
      g.closePath()
      g.fill()
      // 輪廓：往下慢慢收，在腰後束起來，底下一小撮髮尾
      for (const side of [1, -1]) {
        const X = (x: number) => 64 - side * (64 - x)
        cut(g, () => {
          g.moveTo(X(-3), 170)
          g.bezierCurveTo(X(4), 270, X(30), 318, X(40), 360)
          g.lineTo(X(40), 384)
          g.quadraticCurveTo(X(16), 440, X(64), 516)
          g.lineTo(X(-3), 516)
          g.closePath()
        })
      }
      // 緞帶：一個結、兩個圈、兩條尾巴
      g.fillStyle = css(tealD)
      for (const side of [1, -1]) {
        g.beginPath()
        g.moveTo(64 - side * 20, 374)
        g.lineTo(64 - side * 52, 446)
        g.lineTo(64 - side * 36, 452)
        g.lineTo(64 - side * 12, 384)
        g.closePath()
        g.fill()
      }
      g.fillStyle = css(teal)
      g.strokeStyle = css(gold)
      g.lineWidth = 3
      for (const side of [1, -1]) {
        g.beginPath()
        g.ellipse(64 - side * 38, 364, 24, 13, side * 0.3, 0, TAU)
        g.fill()
        g.stroke()
      }
      g.fillRect(36, 358, 56, 26)
      g.fillStyle = css(gold)
      g.fillRect(36, 356, 56, 4)
      g.fillRect(36, 382, 56, 4)
      diamond(g, 64, 371, 9, 11)
    },
  }
  return {
    face: { skin, blush: 0xff9aa0, iris: [0x2e8078, 0xa4f2d4], lash: 0x4a3226, brow: 0xb88a3c, slant: -0.6, mouth: 'smile' },
    cloths: [
      {
        light: 0.95,
        flutter: 0.9,
        art: hair,
        strips: [{ cols: 8, rows: 9, x: 0, y: 0.5, z: -0.14, width: 0.26, arc: 0.7, tube: true, spread: 1.15, length: 0.84, out: 0.1, drape: 0.9, phase: 0.7, folds: 2, fold: 0.009, uv: [0.004, 0, 0.996, 1] }],
      },
    ],
    staff: { tip: 1.26, butt: 0.62, crystal: jewel(gem(0.058)), stretch: 1.15, turn: 1.3 },
  }
}

const OUTFITS: Record<ClassId, (t: Tailor, def: ClassDef) => Outfit> = { pyro, cryo, storm, lumen }

// ───────────────────────── 一個流派的整套零件（場上同流派的角色共用） ─────────────────────────

type Drape = { spec: ClothSpec; map: CanvasTexture; material: MeshStandardMaterial }

type Kit = {
  cls: ClassId
  uses: number
  /** 身上的材質；布各有自己的（帶著花樣） */
  body: MeshStandardMaterial
  drapes: Drape[]
  rimSkin: Color
  face: CanvasTexture
  pieces: Piece[]
  staff: StaffSpec
}

const KITS = new Map<ClassId, Kit>()
/** 左右對稱的骨頭：右邊沒有自己的模子就用左邊的鏡射 */
const MIRROR: [Bone, Bone][] = [
  ['thighL', 'thighR'],
  ['shinL', 'shinR'],
  ['footL', 'footR'],
  ['upperL', 'upperR'],
]

function acquire(cls: ClassId): Kit {
  let kit = KITS.get(cls)
  if (!kit) {
    const def = CLASSES[cls]
    const tailor = new Tailor()
    const outfit = OUTFITS[cls](tailor, def)
    const pieces: Piece[] = [{ bone: 'head', geometry: headGeometry(), mirror: false, face: true, sway: null, spin: null }]
    for (const [bone, mold] of tailor.molds) if (!mold.empty) pieces.push({ bone, geometry: mold.build(), mirror: false, face: false, sway: null, spin: null })
    for (const [left, right] of MIRROR) {
      const piece = pieces.find((p) => p.bone === left && !p.face)
      if (piece && !tailor.molds.has(right)) pieces.push({ ...piece, bone: right, mirror: true })
    }
    for (const extra of tailor.extras) pieces.push({ bone: extra.bone, geometry: extra.mold.build(), mirror: false, face: false, sway: extra.sway, spin: extra.spin })
    const rimColor = new Color(def.color).multiplyScalar(0.45)
    kit = {
      cls,
      uses: 0,
      body: heroMaterial(rimColor),
      drapes: outfit.cloths.map((spec) => {
        const map = clothTexture(spec.art)
        return { spec, map, material: heroMaterial(rimColor, map) }
      }),
      rimSkin: new Color(def.color).multiplyScalar(0.3),
      face: faceTexture(outfit.face),
      pieces,
      staff: outfit.staff,
    }
    KITS.set(cls, kit)
  }
  kit.uses++
  return kit
}

function release(kit: Kit) {
  if (--kit.uses > 0) return
  KITS.delete(kit.cls)
  for (const geometry of new Set(kit.pieces.map((p) => p.geometry))) geometry.dispose()
  kit.staff.crystal.dispose()
  kit.body.dispose()
  for (const drape of kit.drapes) {
    drape.map.dispose()
    drape.material.dispose()
  }
  kit.face.dispose()
}

const shieldLook = () =>
  new ShaderMaterial({
    vertexShader: shieldVertex,
    fragmentShader: shieldFragment,
    uniforms: { uColor: { value: new Color(0xffb020).multiplyScalar(1.5) }, uAlpha: { value: 0 }, uTime: { value: 0 } },
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  })
/** 開場先編好著色器用的樣本（護盾要等第一次有人開才看得到） */
export const heroSamples = (): Object3D[] => [new Mesh(new IcosahedronGeometry(1, 0), shieldLook())]

/** 護盾的晶殼：所有角色共用一個 */
let shell: BufferGeometry | null = null
let shellUses = 0
function acquireShell(): BufferGeometry {
  if (!shell) {
    // 每個三角形三個角各給 (1,0,0)、(0,1,0)、(0,0,1)：片段著色器靠它知道離邊多遠，畫得出稜線
    shell = new IcosahedronGeometry(1.08, 1)
    const corners = shell.getAttribute('position').count
    const bary = new Float32Array(corners * 3)
    const face = new Float32Array(corners)
    for (let i = 0; i < corners; i += 3) {
      const id = Math.random()
      for (let j = 0; j < 3; j++) {
        bary[(i + j) * 3 + j] = 1
        face[i + j] = id
      }
    }
    shell.setAttribute('bary', new Float32BufferAttribute(bary, 3))
    shell.setAttribute('face', new Float32BufferAttribute(face, 1))
  }
  shellUses++
  return shell
}
function releaseShell() {
  if (--shellUses > 0 || !shell) return
  shell.dispose()
  shell = null
}

// ───────────────────────── 布 ─────────────────────────

/**
 * 斗篷、圍巾、背後的長髮：幾條從上緣掛著的布。不做真的布料模擬，每一格照「往後飄多少、往上掀多少、往旁邊甩多少」
 * 一節一節彎下去（長度不會變），加上往下傳的波；這三個量是外面用彈簧算的，所以停下來時會多晃一下。
 */
class Cloth {
  readonly mesh: Mesh
  private readonly spec: ClothSpec
  private readonly position: BufferAttribute
  private readonly normal: BufferAttribute

  constructor(spec: ClothSpec, material: Material) {
    this.spec = spec
    let count = 0
    for (const s of spec.strips) count += (s.cols + 1) * (s.rows + 1)
    const color = new Float32Array(count * 3).fill(1)
    const surf = new Float32Array(count * 3)
    const uv = new Float32Array(count * 2)
    const idx: number[] = []
    let base = 0
    let reach = 0
    for (const s of spec.strips) {
      const cols = s.cols + 1
      const [u0, v0, u1, v1] = s.uv
      for (let r = 0; r <= s.rows; r++) {
        for (let c = 0; c <= s.cols; c++) {
          const i = base + r * cols + c
          uv[i * 2] = u0 + ((u1 - u0) * c) / s.cols
          uv[i * 2 + 1] = 1 - (v0 + ((v1 - v0) * r) / s.rows)
          surf[i * 3] = CLOTH[0]
          surf[i * 3 + 2] = spec.glow ?? 0
        }
      }
      const local: number[] = []
      quads(local, s.rows + 1, cols, false, () => false)
      for (const i of local) idx.push(base + i)
      base += cols * (s.rows + 1)
      reach = Math.max(reach, Math.hypot(s.x, s.z) + s.length + s.width)
    }
    const geometry = new BufferGeometry()
    this.position = new BufferAttribute(new Float32Array(count * 3), 3)
    this.normal = new BufferAttribute(new Float32Array(count * 3), 3)
    geometry.setAttribute('position', this.position)
    geometry.setAttribute('normal', this.normal)
    geometry.setAttribute('uv', new BufferAttribute(uv, 2))
    geometry.setAttribute('color', new BufferAttribute(color, 3))
    geometry.setAttribute('surf', new BufferAttribute(surf, 3))
    geometry.setIndex(idx)
    // 頂點每一格都在動：給一個夠大的範圍，不用每次重算
    geometry.boundingSphere = new Sphere(new Vector3(0, spec.strips[0].y, 0), reach * 1.3)
    this.mesh = new Mesh(geometry, material)
    this.mesh.castShadow = true
    this.update(0, 0, 0, 0)
  }

  /** `flow` 往後飄（0～1.5）、`lift` 往上掀（往下掉時是正的）、`swing` 往旁邊甩（-1～1） */
  update(time: number, flow: number, lift: number, swing: number) {
    const p = this.position.array as Float32Array
    const n = this.normal.array as Float32Array
    const light = this.spec.light
    const flutter = this.spec.flutter
    const wind = Math.max(0, flow)
    const f = Math.min(1, wind * 1.1)
    let base = 0
    for (const s of this.spec.strips) {
      const cols = s.cols + 1
      const seg = s.length / s.rows
      const arc = s.arc ?? 0
      const widen = (((s.spread ?? 1) - 1) * s.width) / 2 / s.length
      const folds = (s.folds ?? 0) * Math.PI
      const deep = s.fold ?? 0
      const drape = s.drape ?? 0
      const curl = (s.curl ?? 0) * (1 - f)
      for (let c = 0; c <= s.cols; c++) {
        const u = (c / s.cols) * 2 - 1
        // 這一條掛在哪、靜止時往哪個方向張開
        let ox = 0
        let oz = -1
        let px = s.x + (u * s.width) / 2
        let pz = s.z
        if (arc > 0) {
          const R = s.width / (2 * arc)
          ox = Math.sin(u * arc)
          oz = -Math.cos(u * arc)
          px = s.x + ox * R
          pz = s.z + R + oz * R
          if (s.tube) {
            ox = 0
            oz = -1
          }
        }
        // 風把整塊布往後吹：兩邊的也跟著往後
        let hx = ox * (1 - f)
        let hz = oz * (1 - f) - f
        const hl = Math.hypot(hx, hz) || 1
        hx /= hl
        hz /= hl
        let py = s.y
        let i = (base + c) * 3
        p[i] = px
        p[i + 1] = py
        p[i + 2] = pz
        for (let r = 1; r <= s.rows; r++) {
          const t = r / s.rows
          const ripple = Math.sin(time * 6.5 - t * 4.6 + u * 1.3 + s.phase)
          const bend = clamp(
            s.out * (1 - 0.35 * t) +
              drape * Math.max(0, 1 - t / 0.3) +
              wind * light * (0.3 + 0.7 * Math.sqrt(t)) * 1.15 +
              lift * light * (0.25 + 0.75 * t) +
              ripple * t * (0.035 + 0.2 * f + 0.1 * Math.abs(lift)) * flutter,
            0.03,
            2.5,
          )
          const sb = Math.sin(bend)
          const cb = Math.cos(bend)
          const side = swing * t * 0.5 + Math.sin(time * 8.3 + t * 5 + s.phase * 1.7) * 0.03 * t * flutter * (0.4 + f) + curl * Math.sin(t * 5.5 + s.phase)
          px += (hx * sb + side + u * widen) * seg
          py -= cb * seg
          pz += hz * sb * seg
          // 直的褶：越往下越深，跟著波一起動一點
          const crease = deep * t * Math.cos(u * folds + s.phase + ripple * 0.25)
          i = (base + r * cols + c) * 3
          p[i] = px + hx * cb * crease
          p[i + 1] = py + sb * crease
          p[i + 2] = pz + hz * cb * crease
        }
      }
      // 法線：照旁邊的點算（不用每次配置新的陣列）
      for (let r = 0; r <= s.rows; r++) {
        for (let c = 0; c <= s.cols; c++) {
          const a = (base + r * cols + Math.max(0, c - 1)) * 3
          const b = (base + r * cols + Math.min(s.cols, c + 1)) * 3
          const d = (base + Math.max(0, r - 1) * cols + c) * 3
          const e = (base + Math.min(s.rows, r + 1) * cols + c) * 3
          const ux = p[b] - p[a]
          const uy = p[b + 1] - p[a + 1]
          const uz = p[b + 2] - p[a + 2]
          const vx = p[e] - p[d]
          const vy = p[e + 1] - p[d + 1]
          const vz = p[e + 2] - p[d + 2]
          const nx = uy * vz - uz * vy
          const ny = uz * vx - ux * vz
          const nz = ux * vy - uy * vx
          const l = Math.hypot(nx, ny, nz) || 1
          const i = (base + r * cols + c) * 3
          n[i] = nx / l
          n[i + 1] = ny / l
          n[i + 2] = nz / l
        }
      }
      base += cols * (s.rows + 1)
    }
    this.position.needsUpdate = true
    this.normal.needsUpdate = true
  }
}

// ───────────────────────── 角色 ─────────────────────────

type Arm = { upper: Group; fore: Group }
type Leg = { thigh: Group; shin: Group; foot: Group }
type Swayer = { group: Group; spec: SwaySpec; x: number; vx: number; z: number; vz: number }
type Spinner = { group: Group; speed: number; tilt: number }

const REACH = THIGH + SHIN
/** 彈簧往目標走一步（半隱式，格數掉到每秒 20 格也不會爆） */
function spring(value: number, speed: number, target: number, stiff: number, damp: number, dt: number): number {
  return speed + ((target - value) * stiff - speed * damp) * dt
}
/** 往目標的角度靠過去一點 */
function ease(object: Object3D, x: number, y: number, z: number, rate: number) {
  const r = object.rotation
  r.x += (x - r.x) * rate
  r.y += (y - r.y) * rate
  r.z += (z - r.z) * rate
}

export class HeroRig {
  /** 腳底在原點、面向 +z；位置和方向由 `update` 照 `HeroBody` 設定 */
  readonly root = new Group()
  /** 法杖上那顆水晶額外的亮度（施法時變亮） */
  flare = 0
  private cls: ClassId
  private kit: Kit
  private lastKit: Kit | null = null
  private readonly body = new Group()
  private readonly hips = new Group()
  private readonly torso = new Group()
  private readonly head = new Group()
  private readonly skirtF = new Group()
  private readonly skirtB = new Group()
  /** 長下襬裡面的襯裙：夾在前後兩片中間 */
  private readonly skirtS = new Group()
  private readonly legL: Leg
  private readonly legR: Leg
  private readonly armL: Arm
  private readonly armR: Arm
  /** 握著法杖的右手（跟著法杖的角度轉）、法杖（可以在手裡滑上滑下） */
  private readonly grip = new Group()
  private readonly staff = new Group()
  private readonly bones: Record<Bone, Group>
  private readonly crystal: Mesh
  private readonly crystalMaterial = new MeshBasicMaterial({ color: 0xffffff, vertexColors: true })
  private readonly halo: Mesh
  private readonly haloColor = new Color()
  private readonly haloMaterial: ShaderMaterial
  private readonly haloGeometry = new SphereGeometry(0.26, 14, 10)
  private readonly shield: Mesh
  private readonly shieldMaterial: ShaderMaterial
  private readonly faceRim = new Color()
  private readonly faceMaterial = new MeshStandardMaterial({ roughness: 0.72, emissive: 0xffffff, emissiveIntensity: 0.1 })
  private faceMap: Texture | null = null
  /** 這一身衣服掛上去的東西（換流派時拿掉） */
  private readonly parts: Object3D[] = []
  private readonly cloths: Cloth[] = []
  private readonly sways: Swayer[] = []
  private readonly spins: Spinner[] = []
  private readonly glow = new Color()
  private readonly tmpColor = new Color()
  private readonly tmp = new Vector3()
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
  private staffAngle = 0.1
  private landT = 1
  private landV = 0
  private wasGrounded = true
  private lastVy = 0
  private lastYaw = 0
  private fresh = true
  private blinkT = 1 + Math.random() * 3
  // 布、頭髮跟著的三個量（各自一根彈簧）
  private flow = 0
  private flowV = 0
  private lift = 0
  private liftV = 0
  private swing = 0
  private swingV = 0

  constructor(cls: ClassId) {
    this.cls = cls
    this.kit = acquire(cls)
    this.root.add(this.body)
    this.body.add(this.hips, this.torso)
    this.hips.position.y = HIP
    this.torso.position.y = HIP
    this.torso.add(this.skirtF, this.skirtB, this.skirtS, this.head)
    this.head.position.y = NECK
    const leg = (x: number): Leg => {
      const thigh = new Group()
      const shin = new Group()
      const foot = new Group()
      thigh.position.set(x, -HIP_DROP, 0)
      thigh.rotation.z = x > 0 ? 0.035 : -0.035
      shin.position.y = -THIGH
      foot.position.y = -SHIN
      foot.rotation.y = x > 0 ? 0.14 : -0.14
      foot.rotation.order = 'YXZ'
      thigh.add(shin)
      shin.add(foot)
      this.hips.add(thigh)
      return { thigh, shin, foot }
    }
    this.legL = leg(HIP_X)
    this.legR = leg(-HIP_X)
    const arm = (x: number): Arm => {
      const upper = new Group()
      const fore = new Group()
      upper.position.set(x, SHOULDER_Y, 0)
      fore.position.y = -UPPER
      upper.add(fore)
      this.torso.add(upper)
      return { upper, fore }
    }
    this.armL = arm(SHOULDER_X)
    this.armR = arm(-SHOULDER_X)
    this.grip.position.y = -FORE - HAND
    this.armR.fore.add(this.grip)
    this.grip.add(this.staff)
    this.bones = {
      hips: this.hips,
      thighL: this.legL.thigh,
      thighR: this.legR.thigh,
      shinL: this.legL.shin,
      shinR: this.legR.shin,
      footL: this.legL.foot,
      footR: this.legR.foot,
      torso: this.torso,
      skirtF: this.skirtF,
      skirtB: this.skirtB,
      skirtS: this.skirtS,
      head: this.head,
      upperL: this.armL.upper,
      upperR: this.armR.upper,
      foreL: this.armL.fore,
      foreR: this.armR.fore,
      grip: this.grip,
      staff: this.staff,
    }

    // 輪廓光的顏色是自己的一個 Color：換流派時只改它的值（材質不用重編）
    rim(this.faceMaterial, this.faceRim)
    this.crystal = new Mesh(this.kit.staff.crystal, this.crystalMaterial)
    this.haloMaterial = new ShaderMaterial({
      vertexShader: glowVertex,
      fragmentShader: glowFragment,
      uniforms: { uColor: { value: this.haloColor } },
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
    })
    this.halo = new Mesh(this.haloGeometry, this.haloMaterial)
    this.staff.add(this.crystal, this.halo)
    this.shieldMaterial = shieldLook()
    this.shield = new Mesh(acquireShell(), this.shieldMaterial)
    this.shield.position.y = 0.98
    this.shield.visible = false
    this.root.add(this.shield)
    this.build()
  }

  /** 換流派：衣服、頭髮、帽子、法杖整套換掉 */
  setClass(cls: ClassId) {
    if (cls === this.cls) return
    this.cls = cls
    const next = acquire(cls)
    // 上一套留到下次再換才收：新的那一套第一次畫的時候還有東西在用同樣的著色器，不用重編
    if (this.lastKit) release(this.lastKit)
    this.lastKit = this.kit
    this.kit = next
    this.build()
  }

  /** 把這個流派的零件掛到骨架上 */
  private build() {
    for (const part of this.parts) part.removeFromParent()
    this.parts.length = 0
    for (const cloth of this.cloths) cloth.mesh.geometry.dispose()
    this.cloths.length = 0
    this.sways.length = 0
    this.spins.length = 0
    const kit = this.kit
    this.glow.setHex(CLASSES[this.cls].color)
    // 臉：貼圖是共用的，位移（表情）是自己的
    this.faceMap?.dispose()
    const map = kit.face.clone()
    map.needsUpdate = true
    this.faceMap = map
    this.faceMaterial.map = map
    this.faceMaterial.emissiveMap = map
    this.faceRim.copy(kit.rimSkin)

    for (const piece of kit.pieces) {
      const mesh = new Mesh(piece.geometry, piece.face ? this.faceMaterial : kit.body)
      mesh.castShadow = true
      if (piece.mirror) mesh.scale.x = -1
      const bone = this.bones[piece.bone]
      const pivot = piece.sway ?? piece.spin
      if (pivot) {
        const group = new Group()
        group.position.set(pivot.x, pivot.y, pivot.z)
        mesh.position.set(-pivot.x, -pivot.y, -pivot.z)
        group.add(mesh)
        bone.add(group)
        this.parts.push(group)
        if (piece.sway) this.sways.push({ group, spec: piece.sway, x: 0, vx: 0, z: 0, vz: 0 })
        else if (piece.spin) this.spins.push({ group, speed: piece.spin.speed, tilt: piece.spin.tilt })
      } else {
        bone.add(mesh)
        this.parts.push(mesh)
      }
    }
    for (const drape of kit.drapes) {
      const cloth = new Cloth(drape.spec, drape.material)
      this.torso.add(cloth.mesh)
      this.parts.push(cloth.mesh)
      this.cloths.push(cloth)
    }
    this.crystal.geometry = kit.staff.crystal
    this.crystal.position.set(0, kit.staff.tip, 0)
    this.halo.position.copy(this.crystal.position)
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
    return this.crystal.getWorldPosition(out)
  }

  /** 腿：腳踝要在髖關節前面 `fz`、上面 `fy`（往下是負的）；`toe` 是腳掌的角度（腳尖往下是正的） */
  private step(leg: Leg, fz: number, fy: number, toe: number, rate: number) {
    const d = clamp(Math.hypot(fz, fy), 0.2, REACH * 0.999)
    const knee = Math.acos(clamp((THIGH * THIGH + SHIN * SHIN - d * d) / (2 * THIGH * SHIN), -1, 1))
    const alpha = Math.acos(clamp((THIGH * THIGH + d * d - SHIN * SHIN) / (2 * THIGH * d), -1, 1))
    const thigh = -(Math.atan2(fz, -fy) + alpha)
    leg.thigh.rotation.x += (thigh - leg.thigh.rotation.x) * rate
    leg.shin.rotation.x += (Math.PI - knee - leg.shin.rotation.x) * rate
    leg.foot.rotation.x = toe - leg.thigh.rotation.x - leg.shin.rotation.x
  }

  /** `shield` 是護盾還有沒有 */
  update(dt: number, time: number, b: HeroBody, down: boolean, shield: boolean) {
    const def = CLASSES[this.cls]
    const kit = this.kit
    const k = 1 - Math.exp(-dt * 12)
    const fast = 1 - Math.exp(-dt * 24)
    this.root.position.set(b.x, b.y, b.z)
    this.root.rotation.y = b.yaw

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

    const j = snappy ? fast : k
    // 倒下：整個人往後躺平，腳往前滑出去（身體躺在原本站的地方）
    const height = lift * (1 - this.downK)
    this.body.rotation.x = -1.5 * this.downK
    this.body.position.y = height + 0.06 * this.downK
    this.body.position.z = 0.55 * this.downK
    // 側著跑時下半身轉向跑的方向；站著時重心慢慢左右換
    const hipsYaw = running ? clamp(backward ? wrapAngle(moveAngle - Math.PI) : moveAngle, -0.9, 0.9) * run : 0
    const shift = sway * 0.012 * idle * (1 - this.downK)
    this.hips.position.x = shift
    ease(this.hips, 0, hipsYaw + s * 0.1 * run, sway * 0.025 * idle, k)
    // 腳：照髖關節現在離地多高，算出腳踝要放在哪
    const hipH = HIP - HIP_DROP + height
    const legRate = 1 - Math.exp(-dt * 36)
    const gLy = ANKLE + footLh - hipH
    const gRy = ANKLE + footRh - hipH
    this.step(this.legL, footLz + (airLz - footLz) * hang, gLy + (airLy - gLy) * hang, toeL + (toeAir - toeL) * hang, legRate)
    this.step(this.legR, footRz + (airRz - footRz) * hang, gRy + (airRy - gRy) * hang, toeR + (toeAir - toeR) * hang, legRate)
    this.legL.thigh.rotation.z = 0.035 - shift / REACH
    this.legR.thigh.rotation.z = -0.035 - shift / REACH

    ease(this.torso, lean, twist, roll - sway * 0.02 * idle, j)
    ease(this.head, headX - lean * 0.5, headY - twist * 0.7, headZ - roll * 0.5, j)
    ease(this.armL.upper, armLx, 0, armLz, j)
    ease(this.armL.fore, foreL, 0, 0, j)
    ease(this.armR.upper, armRx, 0, armRz, j)
    ease(this.armR.fore, foreR, 0, 0, j)
    // 下襬：前片被往前踢的腿推出去、後片被往後蹬的腿推出去（上半身前傾時扣回來，下襬才不會跟著翹）
    const thighL = this.legL.thigh.rotation.x
    const thighR = this.legR.thigh.rotation.x
    const tilt = this.torso.rotation.x
    const kickF = Math.max(0, -thighL, -thighR)
    const kickB = Math.max(0, thighL, thighR)
    const skirtRate = 1 - Math.exp(-dt * 18)
    // 躺著時不照腿擺：前片蓋在腿上、後片攤平在地上
    const lie = this.downK
    const frontTo = (-Math.max(0, kickF - 0.22) * 0.85 - tilt * 0.8 - this.lift * 0.25) * (1 - lie) - 0.08 * lie
    const backTo = (Math.max(0, kickB - 0.25) * 0.8 - tilt * 0.6 + this.flow * 0.12 + this.lift * 0.3) * (1 - lie) - 0.14 * lie
    this.skirtF.rotation.x += (frontTo - this.skirtF.rotation.x) * skirtRate
    this.skirtB.rotation.x += (backTo - this.skirtB.rotation.x) * skirtRate
    this.skirtS.rotation.x = (this.skirtF.rotation.x + this.skirtB.rotation.x) * 0.5
    this.skirtF.rotation.z = this.skirtB.rotation.z = this.skirtS.rotation.z = this.swing * 0.12

    // 法杖的角度是相對身體的（0 是直立、π/2 是指向正前方）：不管手臂怎麼轉，握著的手都把它轉回這個角度
    this.staffAngle += (staff - this.staffAngle) * j
    QB.copy(this.armR.upper.quaternion).multiply(this.armR.fore.quaternion).invert()
    this.grip.quaternion.copy(QB).multiply(Q.setFromAxisAngle(AXIS_X, this.staffAngle))
    // 站著不動時把法杖拄在地上：照手現在多高，讓法杖在手裡往下滑到杖尾碰到地
    this.plantK += ((plant > 0.6 && b.grounded ? 1 : 0) - this.plantK) * (1 - Math.exp(-dt * 7))
    let slide = 0
    if (this.plantK > 0.01) {
      const hand = this.grip.getWorldPosition(this.tmp).y - b.y
      const upright = Math.max(0.5, Math.cos(this.staffAngle + this.torso.rotation.x))
      slide = clamp(hand / upright - kit.staff.butt - 0.02, -0.06, 0.3) * this.plantK
    }
    this.staff.position.y = -slide

    // 布、頭髮、帽子跟著的三個量：往後飄、往上掀、往旁邊甩
    const flowTo = down ? 0 : clamp(Math.max(0, Math.cos(moveAngle)) * pace * 0.9 + Math.abs(Math.sin(moveAngle)) * pace * 0.35 + dash * 0.3, 0, 1.5)
    const liftTo = down ? 0 : (b.grounded ? 0 : clamp(-b.vy / 11, -0.5, 1.2)) + billow
    const swingTo = down ? 0 : clamp(-Math.sin(moveAngle) * pace * 0.6 - turn * 0.07, -1, 1)
    const h = Math.min(dt, 0.05)
    this.flowV = spring(this.flow, this.flowV, flowTo, 70, 10, h)
    this.flow += this.flowV * h
    this.liftV = spring(this.lift, this.liftV, liftTo, 60, 8, h)
    this.lift += this.liftV * h
    this.swingV = spring(this.swing, this.swingV, swingTo, 60, 8, h)
    this.swing += this.swingV * h
    for (const cloth of this.cloths) cloth.update(time, this.flow, this.lift, this.swing)
    for (const w of this.sways) {
      const o = w.spec
      w.vx = spring(w.x, w.vx, this.flow * o.back + this.lift * o.lift, o.stiff, o.damp, h)
      w.x = clamp(w.x + w.vx * h, -1.2, 1.2)
      w.vz = spring(w.z, w.vz, this.swing * o.side, o.stiff, o.damp, h)
      w.z = clamp(w.z + w.vz * h, -1, 1)
      w.group.rotation.x = w.x + (o.nod ?? 0) * this.downK
      w.group.rotation.z = w.z
      w.group.position.set(o.x, o.y + (o.slipY ?? 0) * this.downK, o.z + (o.slipZ ?? 0) * this.downK)
    }
    // 光環：倒下時熄掉（縮到看不見），起來時再亮回來
    const shine = 1 - this.downK
    for (const spinner of this.spins) {
      spinner.group.visible = shine > 0.03
      spinner.group.scale.setScalar(Math.max(0.03, shine))
      spinner.group.rotation.y = time * spinner.speed
      spinner.group.rotation.x = spinner.tilt + Math.sin(time * 1.3 + this.seed) * 0.04 - this.lift * 0.15
    }

    // 表情：平常會眨眼
    this.blinkT -= dt
    if (this.blinkT < -0.11) this.blinkT = 1.6 + Math.random() * 3.4
    if (face === 0 && this.blinkT < 0) face = 1
    this.faceMap?.offset.set((face % 2) * 0.5, face < 2 ? 0.5 : 0)

    // 水晶：慢慢轉、上下浮，施法時變亮變大（平常不要太亮：太亮顏色會被洗成白的）
    this.flare += (flare - this.flare) * fast
    const hot = Math.min(2, this.flare)
    const alive = 1 - this.downK * 0.8
    const glow = (1.05 + this.flare * 1.4 + Math.sin(time * 3.1) * 0.12) * alive
    this.crystalMaterial.color.copy(this.glow).lerp(this.tmpColor.setHex(def.glow), 0.3 + 0.3 * Math.min(1, this.flare)).multiplyScalar(glow)
    this.crystal.rotation.y = time * kit.staff.turn
    this.crystal.position.y = kit.staff.tip + Math.sin(time * 2.3) * 0.018
    const size = 1 + hot * 0.3
    this.crystal.scale.set(size, size * kit.staff.stretch, size)
    this.halo.scale.setScalar(0.85 + hot * 0.45)
    this.haloColor.copy(this.glow).multiplyScalar((0.5 + 0.5 * hot) * alive)

    this.shield.visible = this.shieldK > 0.02
    if (this.shield.visible) {
      this.shieldMaterial.uniforms.uAlpha.value = this.shieldK
      this.shieldMaterial.uniforms.uTime.value = time
      // 套上去的時候從外面一圈收進來，之後慢慢地轉
      const grow = 1 + (1 - this.shieldK) * 0.5
      this.shield.scale.set(grow, grow * 1.1, grow)
      this.shield.rotation.y = time * 0.45
    }
  }

  /** 角色中心（胸口）的位置 */
  chest(out: Vector3): Vector3 {
    return out.copy(this.root.position).setY(this.root.position.y + 1)
  }

  dispose() {
    for (const cloth of this.cloths) cloth.mesh.geometry.dispose()
    this.cloths.length = 0
    this.faceMap?.dispose()
    this.faceMaterial.dispose()
    this.crystalMaterial.dispose()
    this.haloMaterial.dispose()
    this.haloGeometry.dispose()
    this.shieldMaterial.dispose()
    releaseShell()
    release(this.kit)
    if (this.lastKit) release(this.lastKit)
    this.root.removeFromParent()
  }
}
