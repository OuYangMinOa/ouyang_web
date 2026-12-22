// 特效：粒子（位置在顯示卡上照初速、重力、阻力算，一個 draw call）、擴散的光環、閃光、閃電、光束、碎石、短暫的光源。
// 所有東西都是事先做好一池子重複用，打起來不會一直配置記憶體。
import {
  AddEquation,
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  CustomBlending,
  CylinderGeometry,
  DataTexture,
  DodecahedronGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  NormalBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  PointLight,
  Points,
  Quaternion,
  RepeatWrapping,
  RGBAFormat,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  UnsignedByteType,
  Vector3,
  type Camera,
  type Scene,
} from 'three'
import { aired } from './air'
import type { Spill } from './spill'

const UP = new Vector3(0, 1, 0)
const tmpColor = new Color()
const tmpA = new Vector3()
const tmpB = new Vector3()
const tmpC = new Vector3()
const tmpQ = new Quaternion()
const tmpM = new Matrix4()
const tmpS = new Vector3()

export const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo)

let noise: DataTexture | null = null

/**
 * 一張可以無縫重複的雜訊貼圖（四個頻道是四種粗細），火焰、煙、光束、衝擊波的著色器都拿它來扭、來咬邊。
 * 整個頁面共用一張，不用釋放。
 */
export function noiseMap(): DataTexture {
  if (noise) return noise
  const size = 128
  const data = new Uint8Array(size * size * 4)
  const lattice = (period: number, seed: number) => {
    const g = new Float32Array(period * period)
    let s = seed
    for (let i = 0; i < g.length; i++) {
      s = (s * 16807) % 2147483647
      g[i] = s / 2147483647
    }
    return (x: number, y: number) => {
      const fx = x * period
      const fy = y * period
      const ix = Math.floor(fx)
      const iy = Math.floor(fy)
      const tx = fx - ix
      const ty = fy - iy
      const ux = tx * tx * (3 - 2 * tx)
      const uy = ty * ty * (3 - 2 * ty)
      const x0 = ix % period
      const x1 = (ix + 1) % period
      const y0 = (iy % period) * period
      const y1 = ((iy + 1) % period) * period
      const a = g[y0 + x0]
      const b = g[y0 + x1]
      const c = g[y1 + x0]
      const d = g[y1 + x1]
      return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy
    }
  }
  const fbm = (periods: number[], seed: number) => {
    const layers = periods.map((p, i) => lattice(p, seed + i * 977))
    return (x: number, y: number) => {
      let v = 0
      let amp = 0.5
      let sum = 0
      for (const layer of layers) {
        v += layer(x, y) * amp
        sum += amp
        amp *= 0.5
      }
      return v / sum
    }
  }
  const channels = [fbm([4, 8, 16, 32], 11), fbm([8, 16, 32, 64], 4217), fbm([16, 32, 64], 90001), fbm([3, 6, 12, 24], 733)]
  // 每個頻道拉開到 0～1，著色器裡的門檻才好抓
  for (let c = 0; c < 4; c++) {
    const values = new Float32Array(size * size)
    let lo = 1
    let hi = 0
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const v = channels[c](x / size, y / size)
        values[y * size + x] = v
        if (v < lo) lo = v
        if (v > hi) hi = v
      }
    }
    for (let i = 0; i < values.length; i++) data[i * 4 + c] = Math.round(((values[i] - lo) / (hi - lo)) * 255)
  }
  noise = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType)
  noise.wrapS = noise.wrapT = RepeatWrapping
  noise.magFilter = LinearFilter
  noise.minFilter = LinearMipmapLinearFilter
  noise.generateMipmaps = true
  noise.needsUpdate = true
  return noise
}

const particleVertex = /* glsl */ `
  attribute vec3 aVel;
  attribute vec3 aColor;
  attribute vec4 aMisc;
  attribute vec2 aExtra;
  uniform float uTime;
  uniform float uScale;
  varying vec3 vColor;
  varying float vFade;
  void main() {
    float age = uTime - aMisc.x;
    float k = age / aMisc.y;
    if ( age < 0.0 || k >= 1.0 ) {
      gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
      gl_PointSize = 0.0;
      vFade = 0.0;
      vColor = vec3( 0.0 );
      return;
    }
    float drag = aExtra.x;
    float travel = drag > 0.001 ? ( 1.0 - exp( -drag * age ) ) / drag : age;
    vec3 p = position + aVel * travel + vec3( 0.0, -0.5 * aMisc.w * age * age, 0.0 );
    vec4 mv = modelViewMatrix * vec4( p, 1.0 );
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aMisc.z * ( 1.0 + aExtra.y * k ) * uScale / max( 0.1, -mv.z );
    vFade = smoothstep( 0.0, 0.06, k ) * pow( max( 1.0 - k, 0.0 ), 1.4 );
    vColor = aColor;
  }
`
const particleFragment = /* glsl */ `
  uniform float uSoft;
  varying vec3 vColor;
  varying float vFade;
  void main() {
    float d = length( gl_PointCoord - 0.5 ) * 2.0;
    float a = smoothstep( 1.0, 0.0, d );
    a = mix( a * a, a, uSoft );
    gl_FragColor = vec4( vColor, a * vFade * mix( 1.0, 0.55, uSoft ) );
  }
`

class Particles {
  readonly points: Points
  private readonly n: number
  private cursor = 0
  private readonly pos: BufferAttribute
  private readonly vel: BufferAttribute
  private readonly col: BufferAttribute
  private readonly misc: BufferAttribute
  private readonly extra: BufferAttribute
  private readonly material: ShaderMaterial
  private lo = Infinity
  private hi = -1
  private wrapped = false

  constructor(n: number, additive: boolean) {
    this.n = n
    const geometry = new BufferGeometry()
    const attr = (size: number) => {
      const a = new BufferAttribute(new Float32Array(n * size), size)
      a.setUsage(DynamicDrawUsage)
      return a
    }
    this.pos = attr(3)
    this.vel = attr(3)
    this.col = attr(3)
    this.misc = attr(4)
    this.extra = attr(2)
    // 還沒用過的粒子：出生時間很久以前
    for (let i = 0; i < n; i++) this.misc.setXYZW(i, -1e6, 1, 0, 0)
    geometry.setAttribute('position', this.pos)
    geometry.setAttribute('aVel', this.vel)
    geometry.setAttribute('aColor', this.col)
    geometry.setAttribute('aMisc', this.misc)
    geometry.setAttribute('aExtra', this.extra)
    this.material = new ShaderMaterial({
      vertexShader: particleVertex,
      fragmentShader: particleFragment,
      uniforms: { uTime: { value: 0 }, uScale: { value: 600 }, uSoft: { value: additive ? 0 : 1 } },
      blending: additive ? AdditiveBlending : NormalBlending,
      transparent: true,
      depthWrite: false,
    })
    this.points = new Points(geometry, this.material)
    this.points.frustumCulled = false
    this.points.renderOrder = additive ? 6 : 5
  }

  emit(
    time: number,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    r: number,
    g: number,
    b: number,
    size: number,
    life: number,
    gravity: number,
    drag: number,
    grow: number,
  ) {
    const i = this.cursor
    this.cursor = (i + 1) % this.n
    if (this.cursor === 0) this.wrapped = true
    this.pos.setXYZ(i, x, y, z)
    this.vel.setXYZ(i, vx, vy, vz)
    this.col.setXYZ(i, r, g, b)
    this.misc.setXYZW(i, time, life, size, gravity)
    this.extra.setXY(i, drag, grow)
    if (i < this.lo) this.lo = i
    if (i > this.hi) this.hi = i
  }

  flush(time: number, scale: number) {
    this.material.uniforms.uTime.value = time
    this.material.uniforms.uScale.value = scale
    if (this.hi < 0) return
    const lo = this.wrapped ? 0 : this.lo
    const hi = this.wrapped ? this.n - 1 : this.hi
    for (const a of [this.pos, this.vel, this.col, this.misc, this.extra]) {
      a.clearUpdateRanges()
      a.addUpdateRange(lo * a.itemSize, (hi - lo + 1) * a.itemSize)
      a.needsUpdate = true
    }
    this.lo = Infinity
    this.hi = -1
    this.wrapped = false
  }

  dispose() {
    this.points.geometry.dispose()
    this.material.dispose()
  }
}

const stripVertex = /* glsl */ `
  attribute vec4 aData;
  attribute vec3 aColor;
  varying vec4 vData;
  varying vec3 vColor;
  varying float vDepth;
  void main() {
    vData = aData;
    vColor = aColor;
    vec4 mv = viewMatrix * vec4( position, 1.0 );
    vDepth = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`
const stripFragment = /* glsl */ `
  uniform sampler2D uNoise;
  uniform float uTime;
  varying vec4 vData;
  varying vec3 vColor;
  varying float vDepth;
  void main() {
    // vData：x 是橫向（-1～1）、y 是沿著長度（0～1）、z 是透明度、w 是 1 閃電（中間一條白熱的芯）或 0 拖尾（被雜訊咬成一絲一絲）
    float across = 1.0 - abs( vData.x );
    float hot = vData.w;
    float halo = across * across;
    float core = smoothstep( 0.66, 0.94, across );
    float n = texture2D( uNoise, vec2( vData.y * 1.4 - uTime * 0.7, vData.x * 0.2 + 0.5 ) ).r;
    float trail = halo * smoothstep( 0.05, 0.55, n + across * 0.45 );
    // 貼著鏡頭掠過去的（巨像橫掃的弧光）淡掉：白熱的芯佔掉一大塊畫面，泛光會把下半個畫面糊成一片白
    float a = mix( trail, halo * across * 0.7 + core, hot ) * vData.z * ( 0.06 + 0.94 * smoothstep( 2.2, 8.5, vDepth ) );
    // 芯偏白、但留一點自己的顏色，亮度也有上限：全白又太亮的話，泛光會把旁邊一大片都糊成白霧
    float top = max( vColor.r, max( vColor.g, vColor.b ) );
    vec3 white = mix( vColor / max( top, 0.001 ), vec3( 1.0 ), 0.78 ) * min( top, 2.6 );
    vec3 col = mix( vColor, white, core * ( 0.3 + 0.7 * hot ) );
    // 蓋掉後面一部分：橘色的火帶飛過藍色的天才會是橘的，不會加成粉紅
    gl_FragColor = vec4( col * a, min( 1.0, a ) * 0.65 );
  }
`

const STRIP_POINTS = 3072
const STRIP_MAX = 192

/**
 * 永遠面向鏡頭的光帶：閃電、飛彈和法杖的拖尾都是它。每一格把所有光帶重新排成一個模型（一個 draw call）。
 * 用法：`open()` → 幾次 `point()` → `close()`。
 */
class Strips {
  readonly mesh: Mesh
  private readonly pos = new Float32Array(STRIP_POINTS * 2 * 3)
  private readonly data = new Float32Array(STRIP_POINTS * 2 * 4)
  private readonly col = new Float32Array(STRIP_POINTS * 2 * 3)
  private readonly index = new Uint16Array(STRIP_POINTS * 6)
  private readonly aPos: BufferAttribute
  private readonly aData: BufferAttribute
  private readonly aCol: BufferAttribute
  private readonly aIndex: BufferAttribute
  private readonly material: ShaderMaterial
  private verts = 0
  private indices = 0
  private readonly px = new Float32Array(STRIP_MAX * 3)
  private readonly pw = new Float32Array(STRIP_MAX)
  private readonly pa = new Float32Array(STRIP_MAX)
  private n = 0

  constructor() {
    const geometry = new BufferGeometry()
    const dynamic = (array: Float32Array | Uint16Array, size: number) => {
      const a = new BufferAttribute(array, size)
      a.setUsage(DynamicDrawUsage)
      return a
    }
    this.aPos = dynamic(this.pos, 3)
    this.aData = dynamic(this.data, 4)
    this.aCol = dynamic(this.col, 3)
    this.aIndex = dynamic(this.index, 1)
    geometry.setAttribute('position', this.aPos)
    geometry.setAttribute('aData', this.aData)
    geometry.setAttribute('aColor', this.aCol)
    geometry.setIndex(this.aIndex)
    geometry.setDrawRange(0, 0)
    this.material = new ShaderMaterial({
      vertexShader: stripVertex,
      fragmentShader: stripFragment,
      uniforms: { uNoise: { value: noiseMap() }, uTime: { value: 0 } },
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    })
    this.mesh = new Mesh(geometry, this.material)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 7
    this.mesh.visible = false
  }

  begin() {
    this.verts = 0
    this.indices = 0
  }

  open() {
    this.n = 0
  }

  /** `half` 是這一點的半寬（公尺） */
  point(x: number, y: number, z: number, half: number, alpha: number) {
    const i = this.n
    if (i >= STRIP_MAX) return
    this.px[i * 3] = x
    this.px[i * 3 + 1] = y
    this.px[i * 3 + 2] = z
    this.pw[i] = half
    this.pa[i] = alpha
    this.n = i + 1
  }

  /** `hot` 是 1 閃電、0 拖尾（中間的值是混合） */
  close(r: number, g: number, b: number, hot: number, cam: Vector3) {
    const n = this.n
    if (n < 2 || this.verts + n * 2 > STRIP_POINTS * 2) return
    const { px, pw, pa, pos, data, col } = this
    for (let i = 0; i < n; i++) {
      const i0 = Math.max(0, i - 1) * 3
      const i1 = Math.min(n - 1, i + 1) * 3
      const x = px[i * 3]
      const y = px[i * 3 + 1]
      const z = px[i * 3 + 2]
      const tx = px[i1] - px[i0]
      const ty = px[i1 + 1] - px[i0 + 1]
      const tz = px[i1 + 2] - px[i0 + 2]
      const cx = cam.x - x
      const cy = cam.y - y
      const cz = cam.z - z
      // 橫向：和光帶的走向、看過去的方向都垂直
      let sx = ty * cz - tz * cy
      let sy = tz * cx - tx * cz
      let sz = tx * cy - ty * cx
      const k = pw[i] / (Math.hypot(sx, sy, sz) || 1)
      sx *= k
      sy *= k
      sz *= k
      const v = this.verts + i * 2
      pos[v * 3] = x + sx
      pos[v * 3 + 1] = y + sy
      pos[v * 3 + 2] = z + sz
      pos[v * 3 + 3] = x - sx
      pos[v * 3 + 4] = y - sy
      pos[v * 3 + 5] = z - sz
      const along = i / (n - 1)
      data[v * 4] = 1
      data[v * 4 + 1] = along
      data[v * 4 + 2] = pa[i]
      data[v * 4 + 3] = hot
      data[v * 4 + 4] = -1
      data[v * 4 + 5] = along
      data[v * 4 + 6] = pa[i]
      data[v * 4 + 7] = hot
      col[v * 3] = col[v * 3 + 3] = r
      col[v * 3 + 1] = col[v * 3 + 4] = g
      col[v * 3 + 2] = col[v * 3 + 5] = b
    }
    let o = this.indices
    for (let i = 0; i < n - 1; i++) {
      const a = this.verts + i * 2
      this.index[o++] = a
      this.index[o++] = a + 1
      this.index[o++] = a + 2
      this.index[o++] = a + 1
      this.index[o++] = a + 3
      this.index[o++] = a + 2
    }
    this.indices = o
    this.verts += n * 2
  }

  end(time: number) {
    this.material.uniforms.uTime.value = time
    this.mesh.visible = this.indices > 0
    this.mesh.geometry.setDrawRange(0, this.indices)
    if (!this.indices) return
    for (const a of [this.aPos, this.aData, this.aCol]) {
      a.clearUpdateRanges()
      a.addUpdateRange(0, this.verts * a.itemSize)
      a.needsUpdate = true
    }
    this.aIndex.clearUpdateRanges()
    this.aIndex.addUpdateRange(0, this.indices)
    this.aIndex.needsUpdate = true
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.material.dispose()
  }
}

/** 把 a→b 這條線折成閃電的形狀（中點一層一層往旁邊推）；`n` 要是 2 的次方加 1 */
function jagged(a: Vector3, b: Vector3, out: Float32Array, n: number, jag: number) {
  const last = n - 1
  out[0] = a.x
  out[1] = a.y
  out[2] = a.z
  out[last * 3] = b.x
  out[last * 3 + 1] = b.y
  out[last * 3 + 2] = b.z
  let step = last
  let amp = jag
  while (step > 1) {
    const half = step >> 1
    for (let i = half; i < last; i += step) {
      const p = (i - half) * 3
      const q = (i + half) * 3
      out[i * 3] = (out[p] + out[q]) / 2 + (Math.random() - 0.5) * 2 * amp
      out[i * 3 + 1] = (out[p + 1] + out[q + 1]) / 2 + (Math.random() - 0.5) * 2 * amp
      out[i * 3 + 2] = (out[p + 2] + out[q + 2]) / 2 + (Math.random() - 0.5) * 2 * amp
    }
    amp *= 0.52
    step = half
  }
}

const TRAIL_POINTS = 26

/** 跟在一個會動的東西後面的拖尾：每一格呼叫 `move`，不用了呼叫 `end`（尾巴會自己收乾淨） */
export class Trail {
  readonly head = new Vector3()
  readonly pts = new Float32Array(TRAIL_POINTS * 3)
  readonly born = new Float32Array(TRAIL_POINTS)
  n = 0
  live = true
  fresh = true
  /** 半寬（公尺）、一個點留多久（秒） */
  half: number
  life: number
  r: number
  g: number
  b: number
  hot: number

  constructor(half: number, life: number, r: number, g: number, b: number, hot: number) {
    this.half = half
    this.life = life
    this.r = r
    this.g = g
    this.b = b
    this.hot = hot
  }

  move(p: Vector3) {
    this.head.copy(p)
  }

  end() {
    this.live = false
  }
}

const ringVertex = /* glsl */ `
  varying vec2 vUv;
  varying float vDepth;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4( position, 1.0 );
    vDepth = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`
const ringFragment = /* glsl */ `
  uniform sampler2D uNoise;
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uWidth;
  uniform float uSeed;
  uniform float uBreak;
  varying vec2 vUv;
  varying float vDepth;
  void main() {
    vec2 p = vUv - 0.5;
    float d = length( p ) * 2.0;
    float turn = atan( p.y, p.x + 1e-5 ) * 0.159155;
    // 像毛筆甩出來的幾道弧：忽粗忽細，斷開的地方收成尖的。整圈一樣粗的正圓看起來像泡泡，
    // 所以正對鏡頭的（uBreak 1）斷得最多，貼在地上的（uBreak 小）大致還是一整圈
    float n = texture2D( uNoise, vec2( turn + uSeed, uSeed * 3.7 ) ).r;
    float n2 = texture2D( uNoise, vec2( turn * 2.0 - uSeed * 1.7, uSeed * 5.1 + 0.3 ) ).g;
    float arc = smoothstep( uBreak * 0.5 - 0.04, uBreak * 0.5 + 0.16, n * 0.75 + n2 * 0.25 );
    float w = uWidth * ( 0.4 + 1.1 * n2 ) * ( 0.25 + 0.75 * arc );
    // 最外面一道亮邊，後面拖一小段淡掉的尾巴；中間是空的
    float edge = smoothstep( 1.0 - w * 0.5, 1.0 - w * 0.2, d ) * smoothstep( 1.0, 1.0 - w * 0.1, d );
    float tail = smoothstep( 1.0 - w * 2.4, 1.0 - w * 0.3, d ) * step( d, 1.0 - w * 0.2 ) * 0.22 * ( 1.0 - uBreak );
    // 貼著鏡頭的（自己腳下往外推的那一圈）淡掉，不然畫面下半整片發白
    float near = 0.12 + 0.88 * smoothstep( 4.0, 18.0, vDepth );
    float a = ( edge + tail ) * arc * uAlpha * near;
    // 蓋掉底下一部分：紅圈推過藍色的石板才會是紅的，不會加成粉紅
    gl_FragColor = vec4( uColor * a, min( 1.0, a * 1.2 ) * 0.8 );
  }
`

type Ring = { mesh: Mesh; material: ShaderMaterial; age: number; life: number; r0: number; r1: number; face: boolean; floor: boolean; alpha: number; width: number; tilt: Quaternion }
type Flash = { sprite: Sprite; age: number; life: number; size: number; grow: number; alpha: number }
type Glow = { light: PointLight; age: number; life: number; power: number; now: number }
/** 所有短暫光源加起來的亮度上限：四個人同時放招也不會把整個場地照到發白 */
const LIGHT_BUDGET = 13
type Bolt = {
  a: Vector3
  b: Vector3
  color: Color
  width: number
  age: number
  life: number
  jag: number
  /** 主幹有幾個點（2 的次方加 1） */
  n: number
  pts: Float32Array
  forks: Float32Array[]
  next: number
  flick: number
}
type Rock = {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  spin: number
  axis: Vector3
  size: number
  age: number
  life: number
  color: number
}

function glowTexture(): CanvasTexture {
  const size = 128
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  grad.addColorStop(0, 'rgba(255,255,255,1)')
  grad.addColorStop(0.18, 'rgba(255,255,255,0.75)')
  grad.addColorStop(0.45, 'rgba(255,255,255,0.22)')
  grad.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, size, size)
  return new CanvasTexture(canvas)
}

const FORK_POINTS = 9
const ROCKS = 150

export type BurstOptions = {
  /** 往外飛的速度（公尺／秒）、隨機的比例 */
  speed?: number
  /** 往上多飛一點 */
  up?: number
  size?: number
  life?: number
  gravity?: number
  drag?: number
  grow?: number
  /** 亮度倍數（超過 1 會泛光） */
  glow?: number
  /** 一開始散開的半徑 */
  spread?: number
  /** 煙（不發光、會擋住後面） */
  smoke?: boolean
  /** 只往這個方向的半球飛 */
  dir?: Vector3
}

export class Fx {
  readonly group = new Group()
  /** 鏡頭震動（0～1，自己會退） */
  trauma = 0
  /** 持續的微震（光束、蓄力）：要的人每一格自己設，沒人設就退掉 */
  rumble = 0
  /** 後座力：鏡頭往後退一下、視角瞬間拉寬（都會自己彈回來） */
  kick = 0
  punch = 0
  /** 還要定格幾秒（重擊的那一瞬間，畫面上的特效和動作幾乎停住）、定格時時間走多慢 */
  hold = 0
  private holdScale = 1
  /** 地鳴：一段時間內持續晃（慢慢變小） */
  private quakeK = 0
  private quakeT = 0
  private quakeLife = 1
  /** 系統設定了「減少動態效果」：不晃鏡頭、不定格、不閃 */
  readonly calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  /** 聽的人（鏡頭看著的地方）：離得遠的爆炸震得小 */
  readonly listener = new Vector3()
  /** 鏡頭的位置（在自己的角色後面六公尺多）：貼著鏡頭的東西要淡掉時用這個量，不是 `listener` */
  readonly eye = new Vector3()
  /** 特效的時間（秒；定格時走得很慢） */
  time = 0
  private readonly glowing: Particles
  private readonly smoke: Particles
  private readonly rings: Ring[] = []
  private readonly flashes: Flash[] = []
  private readonly glows: Glow[] = []
  private readonly bolts: Bolt[] = []
  private readonly trails: Trail[] = []
  private readonly strips = new Strips()
  private readonly rocks: Rock[] = []
  private readonly rockMesh: InstancedMesh
  /** 一團柔和的光（別的地方做發光的小圖也用這張） */
  readonly texture = glowTexture()
  private readonly ringGeometry = new PlaneGeometry(2, 2)
  /** 粒子數量的倍數（畫質低時少一點） */
  density = 1
  /** 火光：會發光的東西每一格把自己報上去（`spill.ts`） */
  readonly spill: Spill

  constructor(scene: Scene, particles: number, spill: Spill) {
    this.spill = spill
    scene.add(this.group)
    this.glowing = new Particles(particles, true)
    this.smoke = new Particles(Math.round(particles / 4), false)
    this.group.add(this.smoke.points, this.glowing.points)

    for (let i = 0; i < 56; i++) {
      const material = new ShaderMaterial({
        vertexShader: ringVertex,
        fragmentShader: ringFragment,
        uniforms: { uNoise: { value: noiseMap() }, uColor: { value: new Color() }, uAlpha: { value: 0 }, uWidth: { value: 0.25 }, uSeed: { value: 0 }, uBreak: { value: 0.35 } },
        blending: CustomBlending,
        blendEquation: AddEquation,
        blendSrc: OneFactor,
        blendDst: OneMinusSrcAlphaFactor,
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
      })
      const mesh = new Mesh(this.ringGeometry, material)
      mesh.visible = false
      mesh.renderOrder = 4
      this.group.add(mesh)
      this.rings.push({ mesh, material, age: 0, life: 0, r0: 0, r1: 1, face: false, floor: false, alpha: 1, width: 0.28, tilt: new Quaternion() })
    }
    for (let i = 0; i < 56; i++) {
      const material = new SpriteMaterial({ map: this.texture, blending: AdditiveBlending, transparent: true, depthWrite: false })
      const sprite = new Sprite(material)
      sprite.visible = false
      sprite.renderOrder = 7
      this.group.add(sprite)
      this.flashes.push({ sprite, age: 0, life: 0, size: 1, grow: 0.6, alpha: 1 })
    }
    for (let i = 0; i < 5; i++) {
      // 衰減用一次方（不是物理上的平方）：光源旁邊不會曝掉，遠一點的地面和角色也照得到
      const light = new PointLight(0xffffff, 0, 30, 1)
      this.group.add(light)
      this.glows.push({ light, age: 0, life: 0, power: 0, now: 0 })
    }
    this.group.add(this.strips.mesh)

    this.rockMesh = new InstancedMesh(new DodecahedronGeometry(1, 0), aired(new MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true })), ROCKS)
    this.rockMesh.instanceMatrix.setUsage(DynamicDrawUsage)
    this.rockMesh.setColorAt(0, tmpColor.setHex(0x6a6f82))
    this.rockMesh.count = 0
    this.rockMesh.frustumCulled = false
    this.rockMesh.castShadow = true
    this.group.add(this.rockMesh)
  }

  /** 一顆粒子；`color` 是 0xRRGGBB，`glow` 是亮度倍數 */
  spark(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    color: number,
    size: number,
    life: number,
    gravity = 0,
    drag = 0,
    glow = 1.6,
    grow = 0,
    smoke = false,
  ) {
    tmpColor.setHex(color)
    const k = smoke ? 1 : glow
    ;(smoke ? this.smoke : this.glowing).emit(this.time, x, y, z, vx, vy, vz, tmpColor.r * k, tmpColor.g * k, tmpColor.b * k, size, life, gravity, drag, grow)
  }

  /** 從一點炸開的一團粒子 */
  burst(at: Vector3, count: number, color: number, o: BurstOptions = {}) {
    const n = Math.max(1, Math.round(count * this.density))
    const speed = o.speed ?? 6
    const size = o.size ?? 0.35
    const life = o.life ?? 0.6
    const spread = o.spread ?? 0
    tmpColor.setHex(color)
    const k = o.smoke ? 1 : (o.glow ?? 1.8)
    const r = tmpColor.r * k
    const g = tmpColor.g * k
    const b = tmpColor.b * k
    const set = o.smoke ? this.smoke : this.glowing
    for (let i = 0; i < n; i++) {
      // 球面上均勻的方向
      const u = Math.random() * 2 - 1
      const a = Math.random() * Math.PI * 2
      const s = Math.sqrt(1 - u * u)
      let dx = s * Math.cos(a)
      let dy = u
      let dz = s * Math.sin(a)
      if (o.dir && dx * o.dir.x + dy * o.dir.y + dz * o.dir.z < 0) {
        dx = -dx
        dy = -dy
        dz = -dz
      }
      const v = speed * (0.35 + Math.random() * 0.65)
      set.emit(
        this.time,
        at.x + dx * spread,
        at.y + dy * spread,
        at.z + dz * spread,
        dx * v,
        dy * v + (o.up ?? 0),
        dz * v,
        r,
        g,
        b,
        size * (0.6 + Math.random() * 0.8),
        life * (0.6 + Math.random() * 0.8),
        o.gravity ?? 0,
        o.drag ?? 2.5,
        o.grow ?? 0,
      )
    }
  }

  /** 擴散的光環：平貼地面，或 `face` 是 true 時永遠面向鏡頭 */
  ring(at: Vector3, r0: number, r1: number, life: number, color: number, o: { width?: number; face?: boolean; glow?: number; normal?: Vector3 } = {}) {
    let ring = this.rings[0]
    for (const r of this.rings) {
      if (!r.mesh.visible) {
        ring = r
        break
      }
      if (r.life - r.age < ring.life - ring.age) ring = r
    }
    ring.age = 0
    ring.life = life
    ring.r0 = r0
    ring.r1 = r1
    ring.face = o.face === true
    ring.floor = !ring.face && !o.normal && at.y < 1.5
    ring.alpha = 1
    ring.mesh.visible = true
    ring.mesh.position.copy(at)
    if (o.normal) ring.mesh.quaternion.setFromUnitVectors(tmpA.set(0, 0, 1), o.normal)
    else if (!ring.face) ring.mesh.rotation.set(-Math.PI / 2, 0, 0)
    ring.mesh.scale.setScalar(r0)
    ;(ring.material.uniforms.uColor.value as Color).setHex(color).multiplyScalar((o.glow ?? 2.2) * 0.7)
    ring.width = o.width ?? 0.28
    ring.material.uniforms.uWidth.value = ring.width
    ring.material.uniforms.uAlpha.value = 1
    ring.material.uniforms.uSeed.value = Math.random()
    ring.material.uniforms.uBreak.value = ring.face || o.normal ? 0.75 : 0.35
    if (ring.face) {
      // 正對鏡頭的正圓看起來像泡泡：朝隨便一個方向倒下去五六十度，變成一個斜的橢圓
      const a = Math.random() * Math.PI * 2
      ring.tilt.setFromAxisAngle(tmpA.set(Math.cos(a), Math.sin(a), 0), rand(0.85, 1.2))
    }
  }

  /** 一團光（面向鏡頭），很快變大變淡 */
  flash(at: Vector3, size: number, color: number, life = 0.22, glow = 3, grow = 0.7) {
    let flash = this.flashes[0]
    for (const f of this.flashes) {
      if (!f.sprite.visible) {
        flash = f
        break
      }
      if (f.life - f.age < flash.life - flash.age) flash = f
    }
    // 柔光只是陪襯：太亮的話會把火焰、冰晶的形狀整個蓋成一片白
    glow *= 0.55
    flash.age = 0
    flash.life = life
    flash.size = size
    flash.grow = grow
    flash.sprite.visible = true
    flash.sprite.position.copy(at)
    flash.sprite.scale.setScalar(size)
    flash.sprite.material.color.setHex(color).multiplyScalar(glow)
    flash.sprite.material.opacity = 1
  }

  /** 短暫的光源：照亮附近的地面和角色 */
  light(at: Vector3, color: number, power: number, life: number, distance = 30) {
    let glow = this.glows[0]
    for (const g of this.glows) {
      if (g.life - g.age <= 0) {
        glow = g
        break
      }
      if (g.power * (1 - g.age / g.life) < glow.power * (1 - glow.age / glow.life)) glow = g
    }
    // 光源離表面太近會整塊曝掉：位置抬高一點，再大的爆炸亮度也有個上限
    power = 11 * (1 - Math.exp(-power / 260))
    glow.age = 0
    glow.life = life
    glow.power = power
    glow.light.position.copy(at)
    glow.light.position.y = Math.max(2.4, at.y + 0.6)
    glow.light.color.setHex(color)
    glow.light.distance = distance
    glow.now = power
    glow.light.intensity = power
  }

  /** 一道閃電：`width` 是白熱那條芯的粗細（公尺），`jag` 是彎折的幅度（公尺），`fork` 是分岔的數量 */
  bolt(a: Vector3, b: Vector3, color: number, o: { width?: number; life?: number; jag?: number; glow?: number; fork?: number } = {}) {
    if (this.bolts.length >= 36) this.bolts.shift()
    const length = a.distanceTo(b)
    const n = length < 5 ? 9 : length < 22 ? 17 : 33
    const forks: Float32Array[] = []
    for (let i = 0; i < (o.fork ?? 0); i++) forks.push(new Float32Array(FORK_POINTS * 3))
    this.bolts.push({
      a: a.clone(),
      b: b.clone(),
      color: new Color(color).multiplyScalar(o.glow ?? 3.2),
      width: o.width ?? 0.1,
      age: 0,
      life: o.life ?? 0.2,
      jag: o.jag ?? Math.min(2.4, 0.5 + length * 0.05),
      n,
      pts: new Float32Array(n * 3),
      forks,
      next: 0,
      flick: 1,
    })
  }

  /** 一條拖尾：`width` 是寬度（公尺）、`life` 是每一段留多久；`hot` 是 1 的話中間有一條白熱的芯 */
  trail(width: number, color: number, glow = 2.4, life = 0.25, hot = 0): Trail {
    tmpColor.setHex(color).multiplyScalar(glow)
    const trail = new Trail(width / 2, life, tmpColor.r, tmpColor.g, tmpColor.b, hot)
    if (this.trails.length >= 72) this.trails.shift()
    this.trails.push(trail)
    return trail
  }

  /** 飛出去的碎塊（石頭、冰塊）；`color` 是 0xRRGGBB */
  debris(at: Vector3, count: number, speed: number, o: { size?: number; color?: number; up?: number } = {}) {
    const n = Math.round(count * this.density)
    const size = o.size ?? 1
    for (let i = 0; i < n; i++) {
      if (this.rocks.length >= ROCKS) this.rocks.shift()
      const a = Math.random() * Math.PI * 2
      const v = speed * (0.3 + Math.random() * 0.7)
      this.rocks.push({
        x: at.x + Math.cos(a) * 0.6 * size,
        y: at.y + 0.2,
        z: at.z + Math.sin(a) * 0.6 * size,
        vx: Math.cos(a) * v,
        vy: speed * (0.6 + Math.random() * 0.9) * (o.up ?? 1),
        vz: Math.sin(a) * v,
        spin: rand(2, 9),
        axis: new Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(),
        size: rand(0.12, 0.42) * size,
        age: 0,
        life: rand(1.2, 2.4),
        color: o.color ?? 0x6a6f82,
      })
    }
  }

  /** 震一下；`at` 有給的話離得遠就震得小 */
  shake(amount: number, at?: Vector3) {
    // 系統設定了「減少動態效果」就不晃鏡頭
    if (this.calm) return
    const k = at ? 1 / (1 + at.distanceTo(this.listener) / 22) : 1
    this.trauma = Math.min(1, this.trauma + amount * k)
  }

  /** 後座力：鏡頭往後彈 `kick`、視角拉寬 `punch`（0～1） */
  recoil(kick: number, punch = 0) {
    if (this.calm) return
    this.kick = Math.min(1, this.kick + kick)
    this.punch = Math.min(1, this.punch + punch)
  }

  /** 定格 `seconds` 秒（重擊的那一瞬間）；`scale` 是這段時間裡特效的時間走多慢（給大一點、久一點就是慢動作） */
  freeze(seconds: number, scale = 0.06) {
    if (this.calm) return
    if (seconds >= this.hold) this.holdScale = scale
    this.hold = Math.max(this.hold, seconds)
  }

  /** 地鳴：接下來 `seconds` 秒持續晃，一開始 `amount`（0～1）慢慢變小 */
  quake(amount: number, seconds: number, at?: Vector3) {
    if (this.calm) return
    const k = at ? 1 / (1 + at.distanceTo(this.listener) / 30) : 1
    if (amount * k < this.quakeK * (this.quakeT / this.quakeLife)) return
    this.quakeK = amount * k
    this.quakeT = this.quakeLife = seconds
  }

  /** 特效的時間現在走多快（定格時很慢，平常是 1） */
  get pace(): number {
    return this.hold > 0 ? this.holdScale : 1
  }

  /** 鏡頭現在該晃多少：一次性的震動、持續的微震、地鳴加起來 */
  get shaking(): number {
    if (this.calm) return 0
    return this.trauma * this.trauma + this.rumble + (this.quakeT > 0 ? this.quakeK * (this.quakeT / this.quakeLife) : 0)
  }

  /** 鏡頭的震動、後座力照真實時間退掉（定格的時候也要繼續晃）；每一格呼叫一次 */
  tick(dt: number) {
    this.trauma = Math.max(0, this.trauma - dt * 1.55)
    this.rumble *= Math.exp(-dt * 9)
    this.kick *= Math.exp(-dt * 8)
    this.punch *= Math.exp(-dt * 5.5)
    this.hold = Math.max(0, this.hold - dt)
    this.quakeT = Math.max(0, this.quakeT - dt)
  }

  /** 爆炸：閃光、光環、火花、光源（各種法術打中、流星落地共用） */
  explode(at: Vector3, color: number, size: number, o: { sparks?: number; smoke?: boolean; ring?: boolean; shake?: number } = {}) {
    this.flash(at, size * 3.2, color, 0.24, 3.2)
    this.flash(at, size * 1.3, 0xffffff, 0.12, 4)
    if (o.ring !== false) this.ring(at, size * 0.3, size * 2.2, 0.35, color, { face: true, width: 0.35 })
    this.burst(at, o.sparks ?? 14 + size * 8, color, { speed: 5 + size * 5, size: 0.22 + size * 0.1, life: 0.5 + size * 0.12, gravity: 6, drag: 2.2 })
    if (o.smoke) this.burst(at, 5 + size * 3, 0x2a2630, { speed: 2 + size, size: 1.2 + size * 0.6, life: 1.1, drag: 1.6, grow: 1.6, up: 1.5, smoke: true })
    this.light(at, color, 50 + size * 60, 0.3, 14 + size * 8)
    if (o.shake) this.shake(o.shake, at)
  }

  update(dt: number, camera: Camera, scale: number) {
    this.time += dt
    this.eye.copy(camera.position)
    this.glowing.flush(this.time, scale)
    this.smoke.flush(this.time, scale)

    for (const r of this.rings) {
      if (!r.mesh.visible) continue
      r.age += dt
      const k = r.age / r.life
      if (k >= 1) {
        r.mesh.visible = false
        continue
      }
      const e = 1 - (1 - k) ** 3
      r.mesh.scale.setScalar(r.r0 + (r.r1 - r.r0) * e)
      r.material.uniforms.uAlpha.value = (1 - k) ** 1.5
      // 越推越遠、越來越細；很大的圈也不會變成一條好幾公尺寬的霧
      r.material.uniforms.uWidth.value = Math.min(r.width * (1 - 0.72 * e), 1.9 / r.mesh.scale.x)
      if (r.floor) this.spill.ring(r.mesh.position.x, r.mesh.position.z, r.mesh.scale.x * 0.9, 1.2, r.material.uniforms.uColor.value as Color, 0.28 * (1 - k) ** 1.5)
      if (r.face) r.mesh.quaternion.copy(camera.quaternion).multiply(r.tilt)
    }
    for (const f of this.flashes) {
      if (!f.sprite.visible) continue
      f.age += dt
      const k = f.age / f.life
      if (k >= 1) {
        f.sprite.visible = false
        continue
      }
      const size = f.size * (1 + f.grow * k)
      f.sprite.scale.setScalar(size)
      // 佔掉太多畫面的閃光自己變淡，幾個人的招式疊在一起也不會整片發白
      const cover = size / Math.max(2, f.sprite.position.distanceTo(camera.position))
      f.sprite.material.opacity = (1 - k) ** 2 * Math.min(1, 0.4 / cover) ** 2
    }
    let lit = 0
    for (const g of this.glows) {
      if (g.life <= 0) continue
      g.age += dt
      const k = g.age / g.life
      g.now = k >= 1 ? 0 : g.power * (1 - k) ** 2
      if (k >= 1) g.life = 0
      lit += g.now
    }
    const share = lit > LIGHT_BUDGET ? LIGHT_BUDGET / lit : 1
    for (const g of this.glows) {
      g.light.intensity = g.life > 0 ? g.now * share : 0
      const p = g.light.position
      if (g.life > 0) this.spill.point(p.x, p.y, p.z, 2, g.light.color, g.now * 1.6)
    }
    this.strips.begin()
    this.updateBolts(dt, camera.position)
    this.updateTrails(camera.position)
    this.strips.end(this.time)
    this.updateRocks(dt)
  }

  private updateBolts(dt: number, cam: Vector3) {
    const strips = this.strips
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i]
      b.age += dt
      if (b.age >= b.life) {
        this.bolts.splice(i, 1)
        continue
      }
      // 每隔一下重新折一次，才有電在跳的感覺
      if (b.age >= b.next) {
        b.next = b.age + 0.05
        b.flick = 0.7 + Math.random() * 0.3
        jagged(b.a, b.b, b.pts, b.n, b.jag)
        const length = b.a.distanceTo(b.b)
        tmpC.subVectors(b.b, b.a).normalize()
        for (const fork of b.forks) {
          // 分岔：從主幹中間某一點往旁邊岔出去
          const at = (2 + Math.floor(Math.random() * (b.n - 4))) * 3
          tmpA.set(b.pts[at], b.pts[at + 1], b.pts[at + 2])
          tmpB.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5)
            .normalize()
            .multiplyScalar(0.9)
            .addScaledVector(tmpC, 0.55)
            .normalize()
            .multiplyScalar(length * rand(0.1, 0.28))
            .add(tmpA)
          jagged(tmpA, tmpB, fork, FORK_POINTS, b.jag * 0.45)
        }
      }
      const fade = (1 - b.age / b.life) ** 1.1 * b.flick
      const half = b.width * 2.6
      this.spill.line(b.a.x, b.a.y, b.a.z, b.b.x, b.b.y, b.b.z, 0.6, b.color, half * fade * 1.1)
      const p = b.pts
      strips.open()
      for (let k = 0; k < b.n; k++) strips.point(p[k * 3], p[k * 3 + 1], p[k * 3 + 2], half, fade)
      strips.close(b.color.r, b.color.g, b.color.b, 1, cam)
      for (const fork of b.forks) {
        strips.open()
        for (let k = 0; k < FORK_POINTS; k++) {
          const t = 1 - k / (FORK_POINTS - 1)
          strips.point(fork[k * 3], fork[k * 3 + 1], fork[k * 3 + 2], half * (0.25 + 0.3 * t), fade * (0.25 + 0.6 * t))
        }
        strips.close(b.color.r, b.color.g, b.color.b, 1, cam)
      }
    }
  }

  private updateTrails(cam: Vector3) {
    const strips = this.strips
    const now = this.time
    for (let i = this.trails.length - 1; i >= 0; i--) {
      const t = this.trails[i]
      // 太舊的點從尾巴拿掉
      while (t.n > 0 && now - t.born[t.n - 1] >= t.life) t.n--
      if (t.live) {
        const moved = t.fresh || t.n === 0 || Math.hypot(t.head.x - t.pts[0], t.head.y - t.pts[1], t.head.z - t.pts[2]) > 0.06
        if (moved) {
          // 新的點放在最前面，其他的往後挪
          const keep = Math.min(t.n, TRAIL_POINTS - 1)
          t.pts.copyWithin(3, 0, keep * 3)
          t.born.copyWithin(1, 0, keep)
          t.pts[0] = t.head.x
          t.pts[1] = t.head.y
          t.pts[2] = t.head.z
          t.born[0] = now
          t.n = keep + 1
          t.fresh = false
        }
      } else if (t.n === 0) {
        this.trails.splice(i, 1)
        continue
      }
      if (t.n < 2) continue
      strips.open()
      for (let k = 0; k < t.n; k++) {
        const age = Math.min(1, (now - t.born[k]) / t.life)
        strips.point(t.pts[k * 3], t.pts[k * 3 + 1], t.pts[k * 3 + 2], t.half * (1 - age) ** 0.6, 1 - age)
      }
      strips.close(t.r, t.g, t.b, t.hot, cam)
    }
  }

  private updateRocks(dt: number) {
    let n = 0
    for (let i = this.rocks.length - 1; i >= 0; i--) {
      const r = this.rocks[i]
      r.age += dt
      if (r.age >= r.life) {
        this.rocks.splice(i, 1)
        continue
      }
      r.vy -= 24 * dt
      r.x += r.vx * dt
      r.y += r.vy * dt
      r.z += r.vz * dt
      if (r.y < r.size * 0.5 && r.vy < 0) {
        r.y = r.size * 0.5
        r.vy *= -0.32
        r.vx *= 0.55
        r.vz *= 0.55
        r.spin *= 0.5
      }
    }
    for (const r of this.rocks) {
      const fade = Math.min(1, (r.life - r.age) / 0.35)
      tmpQ.setFromAxisAngle(r.axis, r.age * r.spin)
      tmpM.compose(tmpA.set(r.x, r.y, r.z), tmpQ, tmpS.setScalar(r.size * fade))
      this.rockMesh.setColorAt(n, tmpColor.setHex(r.color))
      this.rockMesh.setMatrixAt(n++, tmpM)
    }
    this.rockMesh.count = n
    if (n > 0) {
      this.rockMesh.instanceMatrix.needsUpdate = true
      if (this.rockMesh.instanceColor) this.rockMesh.instanceColor.needsUpdate = true
    }
  }

  dispose() {
    this.glowing.dispose()
    this.smoke.dispose()
    for (const r of this.rings) r.material.dispose()
    for (const f of this.flashes) f.sprite.material.dispose()
    this.ringGeometry.dispose()
    this.texture.dispose()
    this.strips.dispose()
    this.rockMesh.geometry.dispose()
    ;(this.rockMesh.material as MeshStandardMaterial).dispose()
    this.group.removeFromParent()
  }
}

const beamVertex = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vV;
  varying float vDepth;
  void main() {
    vUv = uv;
    vN = normalize( normalMatrix * normal );
    vec4 mv = modelViewMatrix * vec4( position, 1.0 );
    vV = normalize( -mv.xyz );
    vDepth = length( mv.xyz );
    gl_Position = projectionMatrix * mv;
  }
`
const beamFragment = /* glsl */ `
  uniform sampler2D uNoise;
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uTime;
  uniform float uLen;
  uniform float uPow;
  uniform float uRag;
  uniform float uTwist;
  uniform float uFlow;
  uniform float uOcclude;
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vV;
  varying float vDepth;
  void main() {
    // 圓柱正對鏡頭的地方最亮、邊緣淡掉，看起來像一道有厚度的光
    float f = clamp( abs( dot( normalize( vN ), normalize( vV ) ) ), 0.0, 1.0 );
    float body = pow( f, uPow );
    // 沿著光束往前衝的紋路；uTwist 讓紋路繞著光束轉（外面那一圈螺旋的火舌）
    float along = vUv.y * uLen;
    vec2 nuv = vec2( vUv.x * 2.0 + along * uTwist - uTime * 0.9 * sign( uTwist + 0.001 ), along * 0.05 - uTime * uFlow );
    float n = texture2D( uNoise, nuv ).r * 0.62 + texture2D( uNoise, nuv * vec2( 2.0, 2.7 ) + 0.37 ).g * 0.38;
    float ends = smoothstep( 0.0, 0.02, vUv.y ) * smoothstep( 1.0, 0.985, vUv.y );
    // 貼著鏡頭的那一段淡掉：光束掃過自己時不會整個畫面發白
    float near = 0.1 + 0.9 * smoothstep( 2.0, 14.0, vDepth );
    // 邊緣被雜訊咬成一絲一絲往前衝的火，越靠中間越實、越燙；不是一塊兩邊筆直的色板
    float heat = body * 1.3 - ( 0.72 - n ) * uRag * 1.5;
    float a = smoothstep( 0.0, 0.55, heat ) * ends * uAlpha * near;
    float top = max( uColor.r, max( uColor.g, uColor.b ) );
    vec3 hot = uColor * 1.3 + top * vec3( 0.34, 0.42, 0.1 ) + vec3( 0.0, 0.0, uColor.b * 0.5 );
    vec3 col = mix( uColor * 0.55, uColor, smoothstep( 0.05, 0.4, heat ) );
    col = mix( col, hot, smoothstep( 0.45, 1.15, heat ) * uRag );
    gl_FragColor = vec4( col * a, a * uOcclude );
  }
`

/**
 * 一道光束：外面一層有顏色、被雜訊扯成一絲一絲往前衝的光，裡面一條白熱的芯；
 * `swirl` 是 true 的話最外面再包一圈繞著轉的火舌（玩家的大招用）。呼叫的人每一格給兩端的位置
 */
export class Beam {
  readonly group = new Group()
  private readonly outer: ShaderMaterial
  private readonly core: ShaderMaterial
  private readonly wrap: ShaderMaterial | null
  private readonly geometry: CylinderGeometry
  private readonly outerMesh: Mesh
  private readonly coreMesh: Mesh
  private readonly wrapMesh: Mesh | null
  private readonly coreSize: number
  private readonly white: number

  /** `thin`：很粗的光束用，中間的白芯細一點、帶多一點顏色（不然遠看是一條白色的霧） */
  constructor(color: number, glow = 2.4, swirl = false, thin = false) {
    this.coreSize = thin ? 0.22 : 0.38
    this.white = thin ? 0.3 : 0.6
    this.geometry = new CylinderGeometry(1, 1, 1, 24, 1, true)
    this.geometry.translate(0, 0.5, 0)
    // 顏色先乘過透明度、會擋住後面一部分：光束有自己的顏色，不會和背景疊成一片白
    const make = (c: Color, pow: number, rag: number, twist: number, flow: number, occlude: number) =>
      new ShaderMaterial({
        vertexShader: beamVertex,
        fragmentShader: beamFragment,
        uniforms: {
          uNoise: { value: noiseMap() },
          uColor: { value: c },
          uAlpha: { value: 1 },
          uTime: { value: 0 },
          uLen: { value: 1 },
          uPow: { value: pow },
          uRag: { value: rag },
          uTwist: { value: twist },
          uFlow: { value: flow },
          uOcclude: { value: occlude },
        },
        blending: CustomBlending,
        blendEquation: AddEquation,
        blendSrc: OneFactor,
        blendDst: OneMinusSrcAlphaFactor,
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
      })
    this.outer = make(new Color(color).multiplyScalar(glow * 0.55), 1.5, 0.75, 0, 2.6, 0.85)
    this.core = make(new Color(color).lerp(new Color(0xffffff), this.white).multiplyScalar(glow * 0.95), 2.4, 0.3, 0, 4.2, 0.9)
    this.wrap = swirl ? make(new Color(color).multiplyScalar(glow * 0.5), 0.6, 1, 0.16, 1.6, 0.6) : null
    this.outerMesh = new Mesh(this.geometry, this.outer)
    this.coreMesh = new Mesh(this.geometry, this.core)
    this.outerMesh.renderOrder = 6
    this.coreMesh.renderOrder = 7
    this.outerMesh.frustumCulled = this.coreMesh.frustumCulled = false
    this.group.add(this.outerMesh, this.coreMesh)
    this.wrapMesh = this.wrap ? new Mesh(this.geometry, this.wrap) : null
    if (this.wrapMesh) {
      this.wrapMesh.renderOrder = 6
      this.wrapMesh.frustumCulled = false
      this.group.add(this.wrapMesh)
    }
    this.group.visible = false
  }

  setColor(color: number, glow = 2.4) {
    ;(this.outer.uniforms.uColor.value as Color).setHex(color).multiplyScalar(glow * 0.55)
    ;(this.core.uniforms.uColor.value as Color).setHex(color).lerp(tmpColor.setRGB(1, 1, 1), this.white).multiplyScalar(glow * 0.95)
    if (this.wrap) (this.wrap.uniforms.uColor.value as Color).setHex(color).multiplyScalar(glow * 0.5)
  }

  /** `radius` 是外層的半徑，`alpha` 0～1，`time` 是秒；光束的光照在四周（`spill`） */
  set(from: Vector3, to: Vector3, radius: number, alpha: number, time: number, spill: Spill) {
    tmpB.subVectors(to, from)
    const len = tmpB.length()
    if (len < 1e-3 || alpha <= 0.001) {
      this.group.visible = false
      return
    }
    this.group.visible = true
    this.group.position.copy(from)
    this.group.quaternion.setFromUnitVectors(UP, tmpB.divideScalar(len))
    spill.line(from.x, from.y, from.z, to.x, to.y, to.z, radius, this.outer.uniforms.uColor.value as Color, Math.min(3, radius) * 1.5 * alpha)
    // 邊緣是咬破的，看起來會比實際細一點：畫的時候放寬一成
    this.outerMesh.scale.set(radius * 1.12, len, radius * 1.12)
    this.coreMesh.scale.set(radius * this.coreSize * 1.25, len, radius * this.coreSize * 1.25)
    this.wrapMesh?.scale.set(radius * 1.75, len, radius * 1.75)
    for (const m of [this.outer, this.core, this.wrap]) {
      if (!m) continue
      m.uniforms.uAlpha.value = alpha
      m.uniforms.uTime.value = time
      m.uniforms.uLen.value = len
    }
  }

  hide() {
    this.group.visible = false
  }

  dispose() {
    this.geometry.dispose()
    this.outer.dispose()
    this.core.dispose()
    this.wrap?.dispose()
    this.group.removeFromParent()
  }
}
