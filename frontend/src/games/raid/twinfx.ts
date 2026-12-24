// 參商手上和頭上用光做的東西：「伐」那把劍和它拖出來的弧光、飛上天的星、兩張臉中間那隻眼、連著人的線。
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  CustomBlending,
  DoubleSide,
  GreaterDepth,
  Group,
  Matrix4,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  ShaderMaterial,
  Vector3,
  type Camera,
  type Texture,
} from 'three'
import type { StoneMaps } from './stone'

const UP = new Vector3(0.15, 1, 0.1)
const quadVertex = /* glsl */ `
  varying vec2 vP;
  void main() {
    vP = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
  }
`

// ───────────────────────── 伐 ─────────────────────────

const swordVertex = /* glsl */ `
  varying vec3 vP;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    vP = position;
    vec4 mv = modelViewMatrix * vec4( position, 1.0 );
    vN = normalMatrix * normal;
    vV = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }
`
const swordFragment = /* glsl */ `
  uniform sampler2D tDetail;
  uniform sampler2D tCracks;
  uniform float uCut;
  uniform float uOn;
  uniform float uTime;
  uniform float uGuard;
  varying vec3 vP;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    float f = 1.0 - abs( dot( normalize( vN ), normalize( vV ) ) );
    if ( uGuard > 0.5 ) {
      gl_FragColor = vec4( vec3( 0.32, 0.4, 0.6 ) * ( 0.25 + 1.4 * f * f ) + vec3( 0.2, 0.55, 1.0 ) * f * 1.2, 1.0 );
      return;
    }
    if ( vP.y > uCut ) discard;
    float w = 0.026 * mix( 1.0, 0.72, smoothstep( 0.5, 0.86, vP.y ) );
    float x = abs( vP.x ) / w;
    float n = texture2D( tDetail, vec2( vP.x * 9.0, vP.y * 2.6 - uTime * 0.35 ) ).b;
    vec4 pit = texture2D( tCracks, vec2( vP.x * 6.0, vP.y * 2.0 ) );
    float edge = smoothstep( 0.62, 0.98, x );
    float mid = smoothstep( 0.15, 0.05, x );
    float star = smoothstep( 0.4, 0.95, pit.a );
    float tip = smoothstep( 0.03, 0.0, uCut - vP.y ) * step( uCut, 1.0 );
    float power = 0.4 + smoothstep( 0.45, 0.8, n ) * 0.9 + edge * 3.0 + mid * 2.6 + star * 4.0 + tip * 8.0;
    vec3 c = mix( vec3( 0.16, 0.46, 1.0 ), vec3( 0.86, 0.95, 1.0 ), clamp( edge * 0.7 + mid * 0.5 + tip, 0.0, 1.0 ) );
    gl_FragColor = vec4( c * power * uOn * ( 0.75 + 0.5 * f ), 1.0 );
  }
`

/** 參從胸口拔出來的劍：握把在原點、沿著 +y，長度 1（放進場景時放大 `long` 倍） */
export class Sword {
  readonly group = new Group()
  readonly long = 23
  /** 握把、劍尖現在在哪、朝哪個方向 */
  readonly grip = new Vector3()
  readonly way = new Vector3(0, 1, 0)
  readonly tip = new Vector3()
  private readonly blade: Mesh<BufferGeometry, ShaderMaterial>
  private readonly guard: Mesh<BufferGeometry, ShaderMaterial>
  private readonly side = new Vector3()
  private readonly face = new Vector3()
  private readonly basis = new Matrix4()

  constructor(maps: StoneMaps) {
    const make = (geometry: BufferGeometry, guard: number) => {
      const uniforms = { tDetail: { value: maps.detail as Texture }, tCracks: { value: maps.cracks as Texture }, uCut: { value: 0 }, uOn: { value: 1 }, uTime: { value: 0 }, uGuard: { value: guard } }
      const mesh = new Mesh(geometry, new ShaderMaterial({ vertexShader: swordVertex, fragmentShader: swordFragment, uniforms }))
      mesh.frustumCulled = false
      mesh.castShadow = false
      return mesh
    }
    this.blade = make(bladeShape(), 0)
    this.guard = make(guardShape(), 1)
    this.group.add(this.blade, this.guard)
    this.group.matrixAutoUpdate = false
    this.group.visible = false
  }

  set(grip: Vector3, way: Vector3, grown: number, time: number) {
    this.group.visible = grown > 0.005
    this.grip.copy(grip)
    this.way.copy(way)
    this.tip.copy(grip).addScaledVector(way, this.long * Math.min(1, grown))
    if (!this.group.visible) return
    this.side.crossVectors(way, UP).normalize()
    this.face.crossVectors(this.side, way)
    const m = this.basis.makeBasis(this.side, way, this.face)
    const l = this.long
    m.scale(this.face.set(l, l, l)).setPosition(grip.x - way.x * 0.6, grip.y - way.y * 0.6, grip.z - way.z * 0.6)
    this.group.matrix.copy(m)
    this.group.matrixWorldNeedsUpdate = true
    const u = this.blade.material.uniforms
    u.uCut.value = grown >= 1 ? 1.1 : grown
    u.uOn.value = 1 + 1.2 * Math.exp(-Math.max(0, grown - 0.98) * 60) * (grown < 1 ? 1 : 0)
    u.uTime.value = time
  }

  hide() {
    this.group.visible = false
  }

  wear(maps: StoneMaps) {
    for (const m of [this.blade, this.guard]) {
      m.material.uniforms.tDetail.value = maps.detail
      m.material.uniforms.tCracks.value = maps.cracks
    }
  }

  dispose() {
    for (const m of [this.blade, this.guard]) {
      m.geometry.dispose()
      m.material.dispose()
    }
  }
}

function bladeShape(): BufferGeometry {
  const w = 0.026
  const ys = [0, 0.03, 0.3, 0.55, 0.72, 0.86, 1]
  const ws = [0.8, 1, 0.97, 0.92, 0.84, 0.72, 0.001]
  const at: number[] = []
  const quad = (a: number[], b: number[], c: number[], d: number[]) => at.push(...a, ...b, ...c, ...a, ...c, ...d)
  const ring = (i: number) => {
    const x = ws[i] * w
    const z = 0.0075 * ws[i] ** 0.6
    return [[x, ys[i], 0], [0, ys[i], z], [-x, ys[i], 0], [0, ys[i], -z]]
  }
  for (let i = 1; i < ys.length; i++) {
    const a = ring(i - 1)
    const b = ring(i)
    for (let k = 0; k < 4; k++) quad(a[k], b[k], b[(k + 1) % 4], a[(k + 1) % 4])
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(at), 3))
  g.computeVertexNormals()
  return g
}

/** 護手：一顆八角星 */
function guardShape(): BufferGeometry {
  const at: number[] = []
  const n = 16
  const p = (i: number) => {
    const a = (i / n) * Math.PI * 2
    const r = i % 2 ? 0.022 : i % 4 ? 0.04 : 0.06
    return [Math.sin(a) * r, 0.012 + Math.cos(a) * r * 0.55, 0]
  }
  for (const s of [1, -1]) {
    for (let i = 0; i < n; i++) {
      const [a, b] = s > 0 ? [p(i + 1), p(i)] : [p(i), p(i + 1)]
      at.push(0, 0.012, 0.014 * s, ...a, ...b)
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(at), 3))
  g.computeVertexNormals()
  return g
}

// ───────────────────────── 劍的弧光 ─────────────────────────

const trailVertex = /* glsl */ `
  attribute vec2 at;
  varying vec2 vAt;
  varying vec3 vView;
  void main() {
    vAt = at;
    vec4 view = modelViewMatrix * vec4( position, 1.0 );
    vView = view.xyz;
    gl_Position = projectionMatrix * view;
  }
`
const trailFragment = /* glsl */ `
  uniform vec3 uColor;
  varying vec2 vAt;
  varying vec3 vView;
  void main() {
    // x 是多久以前（0 剛劃過、1 散掉）、y 是從劍柄到劍尖
    float old = clamp( 1.0 - vAt.x, 0.0, 1.0 );
    float edge = smoothstep( 0.72, 1.0, vAt.y ) * smoothstep( 1.0, 0.985, vAt.y );
    float body = smoothstep( 0.1, 0.9, vAt.y );
    float streak = 0.7 + 0.3 * sin( vAt.y * 70.0 ) * sin( vAt.y * 31.0 + 1.3 );
    vec3 c = mix( uColor, vec3( 0.9, 0.97, 1.0 ), edge * old );
    // 從鏡頭旁邊劈過去的時候淡掉，不然半個畫面都是白的
    float far = smoothstep( 5.0, 19.0, length( vView ) );
    gl_FragColor = vec4( c * old * old * far * ( body * 0.42 * streak + edge * 1.9 ), 1.0 );
  }
`
const ROWS = 64
const KEEP = 0.3

export class Trail {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>
  private readonly spots = new Float32Array(ROWS * 6)
  private readonly age = new Float32Array(ROWS).fill(9)
  private readonly at = new BufferAttribute(new Float32Array(ROWS * 4), 2)
  private readonly position = new BufferAttribute(new Float32Array(ROWS * 6), 3)
  private n = 0

  constructor(color: Color) {
    const g = new BufferGeometry()
    g.setAttribute('position', this.position)
    g.setAttribute('at', this.at)
    const index: number[] = []
    for (let i = 1; i < ROWS; i++) index.push(i * 2 - 2, i * 2 - 1, i * 2 + 1, i * 2 - 2, i * 2 + 1, i * 2)
    g.setIndex(index)
    this.mesh = new Mesh(g, new ShaderMaterial({ vertexShader: trailVertex, fragmentShader: trailFragment, uniforms: { uColor: { value: color.clone() } }, blending: AdditiveBlending, transparent: true, depthWrite: false, side: DoubleSide }))
    this.mesh.frustumCulled = false
    this.mesh.visible = false
    this.mesh.renderOrder = 6
  }

  /** `on` 的時候把劍的這一格接上去 */
  step(dt: number, root: Vector3, tip: Vector3, on: number) {
    for (let i = 0; i < this.n; i++) this.age[i] += dt
    while (this.n && this.age[this.n - 1] > KEEP) this.n--
    if (on) {
      const last = this.n && this.age[0] < 0.12
      // 一格掃過去好幾公尺：中間照著圓弧補幾格
      const parts = last ? 3 : 1
      const s = this.spots
      const from = last ? s.slice(0, 6) : null
      const old = this.age[0]
      const step = Math.min(parts, ROWS)
      this.n = Math.min(ROWS, this.n + step)
      s.copyWithin(step * 6, 0, (this.n - step) * 6)
      this.age.copyWithin(step, 0, this.n - step)
      const to = [root.x, root.y, root.z, tip.x, tip.y, tip.z]
      for (let i = 0; i < step; i++) {
        const k = 1 - i / step
        this.age[i] = from ? old * (1 - k) : 0
        for (const o of [0, 3]) {
          if (!from) {
            for (let c = 0; c < 3; c++) s[i * 6 + o + c] = to[o + c]
            continue
          }
          const r0 = Math.hypot(from[o], from[o + 2])
          const r1 = Math.hypot(to[o], to[o + 2])
          const a0 = Math.atan2(from[o], from[o + 2])
          let d = Math.atan2(to[o], to[o + 2]) - a0
          d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2
          const r = r0 + (r1 - r0) * k
          const a = a0 + d * k
          s[i * 6 + o] = Math.sin(a) * r
          s[i * 6 + o + 1] = from[o + 1] + (to[o + 1] - from[o + 1]) * k
          s[i * 6 + o + 2] = Math.cos(a) * r
        }
      }
    }
    this.mesh.visible = this.n > 1
    if (!this.mesh.visible) return
    const p = this.position.array as Float32Array
    const a = this.at.array as Float32Array
    p.set(this.spots.subarray(0, this.n * 6))
    for (let i = 0; i < this.n; i++) {
      a[i * 4] = a[i * 4 + 2] = this.age[i] / KEEP
      a[i * 4 + 1] = 0
      a[i * 4 + 3] = 1
    }
    this.mesh.geometry.setDrawRange(0, (this.n - 1) * 6)
    this.position.needsUpdate = this.at.needsUpdate = true
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}

// ───────────────────────── 眼睛 ─────────────────────────

const eyeFragment = /* glsl */ `
  uniform sampler2D tDetail;
  uniform float uTime;
  uniform float uOpen;
  uniform float uOn;
  uniform float uHot;
  varying vec2 vP;
  void main() {
    float r = length( vP );
    float a = atan( vP.y, vP.x );
    float n = texture2D( tDetail, vec2( a * 0.9549, r * 0.55 - uTime * 0.12 ) ).b;
    float ray = n * 0.65 + texture2D( tDetail, vec2( a * 0.4775 + 0.3, r * 0.3 - uTime * 0.05 ) ).b * 0.35;
    // 眼瞼：兩道弧在左右眼角碰在一起，從一條縫睜開；d 是離眼瞼多遠（裡面是正的）
    float d = ( 0.045 + 0.6 * uOpen ) * max( 0.0, 1.0 - vP.x * vP.x * 1.24 ) - abs( vP.y );
    float inside = smoothstep( 0.0, 0.03, d );
    float rim = exp( -abs( d ) * 30.0 ) * smoothstep( 0.95, 0.88, abs( vP.x ) );
    float iris = smoothstep( 0.5, 0.46, r );
    float fibre = 0.22 + 1.2 * smoothstep( 0.32, 0.74, ray );
    float ring = exp( -abs( r - 0.475 ) * 44.0 ) + exp( -abs( r - 0.25 ) * 60.0 ) * 0.5;
    float pupil = smoothstep( 0.7, 1.0, abs( vP.x ) / ( 0.03 + 0.08 * uOpen ) + abs( vP.y ) * 2.2 );
    // 左邊是火、右邊是冰
    vec3 side = mix( vec3( 1.0, 0.27, 0.06 ), vec3( 0.14, 0.46, 1.0 ), smoothstep( -0.12, 0.12, vP.x + ( ray - 0.5 ) * 0.3 ) );
    vec3 pale = mix( side, vec3( 1.0, 0.95, 0.88 ), 0.6 );
    vec3 c = side * iris * fibre * ( 0.95 + uHot * 1.3 ) + pale * ring * 1.3 + pale * exp( -r * r * 22.0 ) * ( 0.4 + 1.6 * uHot );
    c = ( c * pupil + side * ( 1.0 - iris ) * ray * 0.16 ) * inside;
    c += pale * rim * 2.0;
    // 眼瞼外面的光往外散
    float halo = exp( min( 0.0, d ) * 5.5 ) * ( 1.0 - inside ) * smoothstep( 1.0, 0.62, r );
    c += side * halo * ( 0.22 + 0.7 * uHot + 0.9 * smoothstep( 0.56, 0.8, n ) );
    // 背後墊一圈暗的：天再亮也看得出那是一隻眼睛
    float dark = max( inside * 0.96, smoothstep( 1.0, 0.5, r ) * 0.5 );
    gl_FragColor = vec4( c * uOn, dark * uOn );
  }
`

export class Eye {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>
  /** 被東西擋住的部分：淡淡透出來（那一刻場上都是隊友的冰晶，看不到眼睛就不知道要打哪裡） */
  private readonly ghost: Mesh<BufferGeometry, ShaderMaterial>
  /** 睜開了多少（0 是沒有） */
  on = 0

  constructor(maps: StoneMaps) {
    this.mesh = new Mesh(
      new CircleGeometry(1, 56),
      new ShaderMaterial({
        vertexShader: quadVertex,
        fragmentShader: eyeFragment,
        uniforms: { tDetail: { value: maps.detail as Texture }, uTime: { value: 0 }, uOpen: { value: 0 }, uOn: { value: 0 }, uHot: { value: 0 } },
        transparent: true,
        depthWrite: false,
        blending: CustomBlending,
        blendSrc: OneFactor,
        blendDst: OneMinusSrcAlphaFactor,
        side: DoubleSide,
      }),
    )
    this.mesh.visible = false
    this.mesh.renderOrder = 5
    const behind = this.mesh.material.clone()
    behind.depthFunc = GreaterDepth
    behind.uniforms = { ...this.mesh.material.uniforms, uOn: { value: 0 } }
    this.ghost = new Mesh(this.mesh.geometry, behind)
    this.ghost.renderOrder = 60
    this.mesh.add(this.ghost)
  }

  set(at: Vector3, r: number, open: number, on: number, hot: number, time: number) {
    this.on = on
    this.mesh.visible = on > 0.01
    this.mesh.position.copy(at)
    this.mesh.scale.setScalar(r)
    const u = this.mesh.material.uniforms
    u.uTime.value = time
    u.uOpen.value = open
    u.uOn.value = on
    u.uHot.value = hot
    this.ghost.material.uniforms.uOn.value = on * 0.55
  }

  hide() {
    this.on = 0
    this.mesh.visible = false
  }

  face(camera: Camera) {
    if (this.mesh.visible) this.mesh.quaternion.copy(camera.quaternion)
  }

  wear(maps: StoneMaps) {
    this.mesh.material.uniforms.tDetail.value = maps.detail
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
    this.ghost.material.dispose()
  }
}

// ───────────────────────── 天上的星 ─────────────────────────

const starFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  varying vec2 vP;
  void main() {
    float r = length( vP );
    vec2 q = abs( vP );
    float cross4 = exp( -q.x * 26.0 ) * smoothstep( 1.0, 0.0, q.y ) + exp( -q.y * 26.0 ) * smoothstep( 1.0, 0.0, q.x );
    vec2 d = abs( vec2( vP.x + vP.y, vP.x - vP.y ) ) * 0.7071;
    float cross8 = exp( -d.x * 34.0 ) * smoothstep( 0.6, 0.0, d.y ) + exp( -d.y * 34.0 ) * smoothstep( 0.6, 0.0, d.x );
    float core = exp( -r * r * 60.0 ) * 9.0;
    float halo = exp( -r * 5.0 ) * smoothstep( 1.0, 0.5, r );
    float beat = 0.9 + 0.1 * sin( uTime * 5.0 );
    gl_FragColor = vec4( uColor * ( cross4 * 2.2 + cross8 * 0.9 + halo * 0.8 ) * beat + vec3( 1.0 ) * core, 1.0 );
  }
`

export class SkyStar {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>

  constructor(color: Color) {
    this.mesh = new Mesh(
      new PlaneGeometry(2, 2),
      new ShaderMaterial({ vertexShader: quadVertex, fragmentShader: starFragment, uniforms: { uColor: { value: color.clone() }, uTime: { value: 0 } }, blending: AdditiveBlending, transparent: true, depthWrite: false }),
    )
    this.mesh.visible = false
    this.mesh.renderOrder = 6
  }

  set(at: Vector3, r: number, time: number) {
    this.mesh.visible = r > 0.01
    this.mesh.position.copy(at)
    this.mesh.scale.setScalar(r * 2.4)
    this.mesh.material.uniforms.uTime.value = time
  }

  hide() {
    this.mesh.visible = false
  }

  face(camera: Camera) {
    if (this.mesh.visible) this.mesh.quaternion.copy(camera.quaternion)
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}

// ───────────────────────── 線 ─────────────────────────

const threadVertex = /* glsl */ `
  uniform vec3 uA;
  uniform vec3 uB;
  uniform float uWide;
  uniform float uSag;
  uniform float uTime;
  varying vec2 vAt;
  vec3 path( float t ) {
    vec3 p = mix( uA, uB, t );
    float far = distance( uA, uB );
    p.y -= sin( t * 3.14159 ) * uSag;
    p += vec3( sin( t * 9.0 + uTime * 3.1 ), sin( t * 7.0 - uTime * 2.3 + 1.0 ), cos( t * 8.0 + uTime * 2.7 ) ) * 0.004 * far * sin( t * 3.14159 );
    return p;
  }
  void main() {
    float t = position.x;
    vec4 a = viewMatrix * vec4( path( t ), 1.0 );
    vec4 b = viewMatrix * vec4( path( min( t + 0.02, 1.02 ) ), 1.0 );
    vec2 d = normalize( b.xy * a.z - a.xy * b.z + vec2( 1e-5, 0.0 ) );
    // 離得遠也看得到：至少兩個像素寬左右
    float w = max( uWide, -a.z * 0.0016 );
    a.xy += vec2( -d.y, d.x ) * position.y * w * 3.0;
    vAt = vec2( t, position.y );
    gl_Position = projectionMatrix * a;
  }
`
const threadFragment = /* glsl */ `
  uniform vec3 uColor;
  uniform float uAlpha;
  uniform float uTime;
  varying vec2 vAt;
  void main() {
    float x = abs( vAt.y );
    float core = smoothstep( 0.36, 0.1, x );
    float glow = exp( -x * 4.0 ) * smoothstep( 1.0, 0.7, x );
    float run = 0.65 + 0.35 * sin( vAt.x * 40.0 - uTime * 14.0 );
    gl_FragColor = vec4( ( uColor * ( glow * 1.2 + core * 1.6 * run ) + core * 0.6 ) * uAlpha, 1.0 );
  }
`

/** 兩點之間一條會流動的光 */
export class Thread {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>

  constructor(color: Color, parts: number) {
    const at: number[] = []
    const index: number[] = []
    for (let i = 0; i <= parts; i++) {
      at.push(i / parts, -1, 0, i / parts, 1, 0)
      if (i) index.push(i * 2 - 2, i * 2 - 1, i * 2 + 1, i * 2 - 2, i * 2 + 1, i * 2)
    }
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(at), 3))
    g.setIndex(index)
    this.mesh = new Mesh(
      g,
      new ShaderMaterial({
        vertexShader: threadVertex,
        fragmentShader: threadFragment,
        uniforms: { uA: { value: new Vector3() }, uB: { value: new Vector3() }, uWide: { value: 0.1 }, uSag: { value: 0 }, uAlpha: { value: 0 }, uTime: { value: 0 }, uColor: { value: color.clone() } },
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
      }),
    )
    this.mesh.frustumCulled = false
    this.mesh.visible = false
    this.mesh.renderOrder = 6
  }

  set(a: Vector3, b: Vector3, wide: number, sag: number, alpha: number, time: number) {
    this.mesh.visible = alpha > 0.01
    if (!this.mesh.visible) return
    const u = this.mesh.material.uniforms
    u.uA.value.copy(a)
    u.uB.value.copy(b)
    u.uWide.value = wide
    u.uSag.value = sag
    u.uAlpha.value = alpha
    u.uTime.value = time
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
