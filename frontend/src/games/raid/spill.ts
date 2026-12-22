// 火光：會發光的特效真的照亮周圍。幾盞點光源照不出「整片地在燒」的樣子（四個人同時放招時場上有上百片火舌），
// 所以每一格從正上方把所有會發光的東西各灑成一團柔和的光，疊成一張小小的光照圖，再一層一層縮小：
//   - 地板讀自己那一格；石頭翹起來的邊往它朝著的方向偏一點讀，靠火的那一側就比較亮
//   - 巨像、角色、石頭、草、煙：離地越高讀越小（越糊）的那一層，再往自己面對的方向偏，就知道火在哪一邊
// 火再多都照得到，成本只跟這張圖多大有關。五盞點光源（`Fx.light`）還在，留給爆炸那一下的反光。
//
// 誰會發光：小圖（`vfx.ts` 的火舌、火花…，直接拿同一份頂點資料再畫一次，見 `Sprites`），
// 還有自己報上來的燈（`point`、`column`、`line`、`ring`，每一格重報）：光柱、火球、龍捲、光束、閃電、衝擊波。
import {
  AdditiveBlending,
  DoubleSide,
  DynamicDrawUsage,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  WebGLRenderTarget,
  type BufferGeometry,
  type Color,
  type IUniform,
  type Texture,
  type WebGLRenderer,
} from 'three'

/** 光照圖涵蓋的範圍（公尺，正方形，中心在原點） */
export const SPILL_SPAN = 120
/** 一格最多幾盞燈、一盞最遠照多遠（公尺） */
const LAMPS = 160
const REACH = 42
/** 暗到這樣就當作照不到（決定每一團要畫多大） */
const FAINT = 0.012

/** 所有吃火光的材質共用這一份（`breathe` 會放進去） */
export const SPILL: Record<string, IUniform> = { uSpill: { value: null as Texture | null } }

/**
 * `spillAt( xz, 公尺 )`：那個位置附近（平均多大一塊）吃到的光；
 * `spill( 位置, 法線 )`：立體的東西表面上這一點吃到的光，都是世界座標
 */
export const SPILL_PARS = /* glsl */ `
  uniform sampler2D uSpill;
  vec3 spillAt( vec2 at, float wide ) {
    vec2 uv = vec2( at.x, -at.y ) / ${SPILL_SPAN.toFixed(1)} + 0.5;
    vec2 edge = abs( uv - 0.5 );
    float lod = log2( max( wide * float( textureSize( uSpill, 0 ).x ) / ${SPILL_SPAN.toFixed(1)}, 1.0 ) );
    vec3 e = textureLod( uSpill, uv, lod ).rgb * step( max( edge.x, edge.y ), 0.5 );
    // 疊再多火也只亮到一個程度，顏色留著
    return e * ( 2.0 / ( 1.0 + max( e.r, max( e.g, e.b ) ) * 0.4 ) );
  }
  vec3 spill( vec3 p, vec3 n ) {
    float y = max( p.y, 0.0 );
    // 離地高的地方：朝下、朝旁邊的面照得到，朝天的面照不到；越高越暗（縮小的那幾層是平均，沒有把距離算進去）
    float faces = mix( 1.0, 0.75 - 0.6 * n.y, smoothstep( 0.0, 2.0, y ) ) / ( 1.0 + y * y * 0.02 );
    return spillAt( p.xz + n.xz * ( 0.4 + 0.7 * y ), 0.5 + 0.85 * y ) * faces;
  }
`

/** 一團光畫多大：`I` 是多亮、`h` 是離地多高（算式和下面的 `POOL` 是一對） */
export const SPILL_SIZE = /* glsl */ `
  float poolSize( float I, float h ) {
    return min( sqrt( max( pow( I * h / ${FAINT.toFixed(4)}, 0.66667 ) - h * h, 0.0 ) ), ${REACH.toFixed(1)} );
  }
`
/** 離地 `h` 公尺的一點光照在地上，離正下方 `d` 公尺的地方多亮；到邊上收成 0，才看不到方塊的邊 */
export const SPILL_POOL = /* glsl */ `
  float pool( vec2 d, float h, float size ) {
    float r = dot( d, d );
    float q = h * h + r;
    float rim = max( 1.0 - r / ( size * size ), 0.0 );
    return h / ( q * sqrt( q ) ) * rim * rim;
  }
`

const lampVertex = /* glsl */ `
  attribute vec4 aA;
  attribute vec4 aB;
  attribute vec3 aC;
  varying vec2 vAt;
  varying vec4 vA;
  varying vec4 vB;
  varying vec3 vC;
  varying float vSize;
  ${SPILL_SIZE}
  void main() {
    vA = aA;
    vB = aB;
    vC = aC;
    float I = max( aC.r, max( aC.g, aC.b ) );
    float kind = aB.w;
    if ( kind < 0.5 ) vSize = poolSize( I, aA.y );
    else if ( kind < 1.5 ) vSize = min( pow( I * aB.y * aB.y / ${(FAINT * 2).toFixed(4)}, 0.33333 ), ${REACH.toFixed(1)} );
    else vSize = min( sqrt( I * 2.0 * ( min( aA.y, aB.y ) + aA.w ) / ${FAINT.toFixed(4)} ), ${REACH.toFixed(1)} );
    vec2 a = aA.xz;
    vec2 b = aB.xz;
    vec2 along = b - a;
    float len = length( along );
    along = len > 0.01 ? along / len : vec2( 1.0, 0.0 );
    vec2 side = vec2( -along.y, along.x );
    float R = vSize + ( kind > 2.5 ? aA.w : 0.0 );
    vAt = position.x < 0.0 ? a - along * R : b + along * R;
    vAt += side * position.y * 2.0 * R;
    gl_Position = I > 0.0 ? vec4( vAt.x, -vAt.y, 0.0, ${(SPILL_SPAN / 2).toFixed(1)} ) : vec4( 2.0, 2.0, 2.0, 1.0 );
  }
`
const lampFragment = /* glsl */ `
  varying vec2 vAt;
  varying vec4 vA;
  varying vec4 vB;
  varying vec3 vC;
  varying float vSize;
  ${SPILL_POOL}
  float rim( float d ) {
    float k = max( 1.0 - d * d / ( vSize * vSize ), 0.0 );
    return k * k;
  }
  void main() {
    vec2 off = vAt - vA.xz;
    float e;
    if ( vB.w < 0.5 ) {
      e = pool( off, vA.y, vSize );
    } else if ( vB.w < 1.5 ) {
      // 直立的一根：從 vA.y 到 vB.y 一路加起來
      float q = dot( off, off ) + vA.w * vA.w;
      e = ( inversesqrt( q + vA.y * vA.y ) - inversesqrt( q + vB.y * vB.y ) ) * rim( length( off ) );
    } else if ( vB.w < 2.5 ) {
      // 橫的一條：兩端是 vA、vB
      vec2 along = vB.xz - vA.xz;
      float len = max( length( along ), 0.01 );
      along /= len;
      float s = dot( off, along );
      float h = mix( vA.y, vB.y, clamp( s / len, 0.0, 1.0 ) ) + vA.w;
      vec2 away = off - along * s;
      float q = h * h + dot( away, away );
      e = h / q * ( ( len - s ) * inversesqrt( q + ( len - s ) * ( len - s ) ) + s * inversesqrt( q + s * s ) );
      e *= rim( length( off - along * clamp( s, 0.0, len ) ) );
    } else {
      // 貼著地面的一圈：半徑 vA.w
      float d = length( off ) - vA.w;
      e = 2.0 * vA.y / ( vA.y * vA.y + d * d ) * rim( min( abs( d ), vSize ) );
    }
    gl_FragColor = vec4( vC * e, 1.0 );
  }
`

/** 灑光用的材質：全部疊加、不看深度（從上往下看左右是反的，所以兩面都要畫） */
export function spillMaterial(vertexShader: string, fragmentShader: string, uniforms: Record<string, IUniform> = {}): ShaderMaterial {
  return new ShaderMaterial({ vertexShader, fragmentShader, uniforms, blending: AdditiveBlending, premultipliedAlpha: true, transparent: true, depthTest: false, depthWrite: false, side: DoubleSide })
}

export class Spill {
  private readonly target: WebGLRenderTarget
  private readonly scene = new Scene()
  private readonly camera = new OrthographicCamera()
  private readonly geometry = new InstancedBufferGeometry()
  private readonly material = spillMaterial(lampVertex, lampFragment)
  private readonly a = new InstancedBufferAttribute(new Float32Array(LAMPS * 4), 4)
  private readonly b = new InstancedBufferAttribute(new Float32Array(LAMPS * 4), 4)
  private readonly c = new InstancedBufferAttribute(new Float32Array(LAMPS * 3), 3)
  private n = 0

  /** `size` 是光照圖的邊長（像素） */
  constructor(size: number) {
    this.target = new WebGLRenderTarget(size, size, { type: HalfFloatType, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, generateMipmaps: true, depthBuffer: false })
    const quad = new PlaneGeometry(1, 1)
    this.geometry.index = quad.index
    this.geometry.setAttribute('position', quad.getAttribute('position'))
    for (const [name, attribute] of [
      ['aA', this.a],
      ['aB', this.b],
      ['aC', this.c],
    ] as const) {
      attribute.setUsage(DynamicDrawUsage)
      this.geometry.setAttribute(name, attribute)
    }
    this.geometry.instanceCount = 0
    this.attach(this.geometry, this.material)
    SPILL.uSpill.value = this.target.texture
  }

  /** 把別人做的光也灑進來（`vfx.ts` 的小圖） */
  attach(geometry: BufferGeometry, material: ShaderMaterial): Mesh {
    const mesh = new Mesh(geometry, material)
    mesh.frustumCulled = false
    mesh.matrixAutoUpdate = false
    this.scene.add(mesh)
    return mesh
  }

  private put(ax: number, ay: number, az: number, aw: number, bx: number, by: number, bz: number, kind: number, color: Color, power: number) {
    if (this.n >= LAMPS || !(power > 0.01)) return
    const i = this.n++
    this.a.setXYZW(i, ax, ay, az, aw)
    this.b.setXYZW(i, bx, by, bz, kind)
    this.c.setXYZ(i, color.r * power, color.g * power, color.b * power)
  }

  /** 一點光：`size` 是發光的東西多大（公尺），越大照得越柔 */
  point(x: number, y: number, z: number, size: number, color: Color, power: number) {
    const h = Math.max(0.3, y) + size * 0.6
    this.put(x, h, z, 0, x, h, z, 0, color, power)
  }

  /** 直立的一根（火柱、光柱、龍捲、落雷）：從 `y0` 到 `y1`、半徑 `r`；`power` 是每公尺多亮 */
  column(x: number, z: number, y0: number, y1: number, r: number, color: Color, power: number) {
    if (y1 - y0 > 0.05) this.put(x, Math.max(0, y0), z, Math.max(0.35, r), x, y1, z, 1, color, power)
  }

  /** 一條（光束、電弧）：兩端、半徑；很陡的當成直立的一根。`power` 是每公尺多亮 */
  line(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, color: Color, power: number) {
    const flat = Math.hypot(bx - ax, bz - az)
    if (Math.abs(by - ay) > flat * 1.5) {
      const low = ay < by
      this.column(low ? ax : bx, low ? az : bz, Math.min(ay, by), Math.max(ay, by), r, color, power)
    } else this.put(ax, Math.max(0, ay), az, Math.max(0.35, r), bx, Math.max(0, by), bz, 2, color, power)
  }

  /** 貼著地面的一圈（往外推的衝擊波）：半徑 `r`、牆高 `h`；`power` 是每公尺多亮 */
  ring(x: number, z: number, r: number, h: number, color: Color, power: number) {
    this.put(x, Math.max(0.3, h * 0.5), z, r, x, Math.max(0.3, h * 0.5), z, 3, color, power)
  }

  /** 先把著色器編好（`RaidGame.warm`）；要對著同一張貼圖編，編出來的版本才會一樣 */
  warm(renderer: WebGLRenderer) {
    const before = renderer.getRenderTarget()
    renderer.setRenderTarget(this.target)
    renderer.compile(this.scene, this.camera)
    renderer.setRenderTarget(before)
  }

  /** 每一格：把這一格報上來的燈和小圖灑成光照圖（地板的倒影、主畫面之前呼叫） */
  render(renderer: WebGLRenderer) {
    this.geometry.instanceCount = this.n
    if (this.n > 0) {
      for (const attribute of [this.a, this.b, this.c]) {
        attribute.clearUpdateRanges()
        attribute.addUpdateRange(0, this.n * attribute.itemSize)
        attribute.needsUpdate = true
      }
    }
    this.n = 0
    const before = renderer.getRenderTarget()
    renderer.setRenderTarget(this.target)
    renderer.setClearColor(0x000000, 0)
    renderer.clear()
    renderer.render(this.scene, this.camera)
    renderer.setRenderTarget(before)
  }

  resize(size: number) {
    this.target.setSize(size, size)
  }

  dispose() {
    if (SPILL.uSpill.value === this.target.texture) SPILL.uSpill.value = null
    this.target.dispose()
    this.geometry.dispose()
    this.material.dispose()
  }
}
