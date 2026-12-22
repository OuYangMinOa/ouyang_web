// 場景：雲海上的一座浮空祭壇。天空（星星、月亮、極光、日蝕）、雲海、浮島、刻著星圖的石板地（`floor.ts`）、會被風吹和被踩倒的草、
// 四周的石柱和拱門、飄在遠處的石碑。三個階段各有一套顏色（黃昏 → 星夜 → 蝕），換階段時慢慢轉過去。
import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  FogExp2,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OctahedronGeometry,
  PlaneGeometry,
  PMREMGenerator,
  Points,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
  BoxGeometry,
  type Camera,
  type Material,
  type PerspectiveCamera,
  type Texture,
  type WebGLRenderer,
} from 'three'
import { Floor, hash2, ISLAND, MEADOW, meadow, noise2, TELE_SPAN, TELE_TONE } from './floor'
import { Mirror, NO_MIRROR } from './mirror'
import type { Quality } from './spec'
import { createStoneMaps, type StoneMaps } from './stone'

/** 外圈的石柱、拱門：離中心多遠、各在哪個方向（弧度）；拱門是半徑 `ARCH_R` 的半個圓環，一腳落在靠場地的這一邊 */
const PILLAR_AT = ISLAND - 2.3
const PILLAR_TURN = Array.from({ length: 16 }, (_, i) => ((i + 0.5) / 16) * Math.PI * 2)
const ARCH_AT = ISLAND + 3
const ARCH_R = 7.5
const ARCH_TURN = [-1, 0, 1].map((i) => Math.PI + i * 1.15)
/**
 * 外圈會擋住鏡頭的東西，當成直立的圓柱（位置、半徑）：石柱，還有拱門落地的那一腳。
 * 鏡頭往後拉時要停在它們前面，不然會整根擋在鏡頭和角色中間
 */
export const BLOCKERS: readonly { x: number; z: number; r: number }[] = [
  ...PILLAR_TURN.map((a) => ({ x: Math.sin(a) * PILLAR_AT, z: Math.cos(a) * PILLAR_AT, r: 1.6 })),
  ...ARCH_TURN.map((a) => ({ x: Math.sin(a) * (ARCH_AT - ARCH_R + 1.7), z: Math.cos(a) * (ARCH_AT - ARCH_R + 1.7), r: 2.6 })),
]
const NOISE = /* glsl */ `
  float hash3( vec3 p ) {
    p = fract( p * 0.3183099 + 0.1 );
    p *= 17.0;
    return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
  }
  float noise3( vec3 x ) {
    vec3 i = floor( x );
    vec3 f = fract( x );
    f = f * f * ( 3.0 - 2.0 * f );
    return mix(
      mix( mix( hash3( i ), hash3( i + vec3( 1, 0, 0 ) ), f.x ), mix( hash3( i + vec3( 0, 1, 0 ) ), hash3( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
      mix( mix( hash3( i + vec3( 0, 0, 1 ) ), hash3( i + vec3( 1, 0, 1 ) ), f.x ), mix( hash3( i + vec3( 0, 1, 1 ) ), hash3( i + vec3( 1, 1, 1 ) ), f.x ), f.y ),
      f.z
    );
  }
  float fbm3( vec3 p ) {
    float a = 0.5;
    float s = 0.0;
    for ( int i = 0; i < 4; i++ ) {
      s += a * noise3( p );
      p = p * 2.03 + 11.7;
      a *= 0.5;
    }
    return s;
  }
`

const skyVertex = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    vec4 p = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    gl_Position = p.xyww;
  }
`
const skyFragment = /* glsl */ `
  uniform vec3 uTop;
  uniform vec3 uMid;
  uniform vec3 uHorizon;
  uniform vec3 uMoonDir;
  uniform vec3 uMoonColor;
  uniform vec3 uAuroraA;
  uniform vec3 uAuroraB;
  uniform float uStars;
  uniform float uAurora;
  uniform float uEclipse;
  uniform float uTime;
  varying vec3 vDir;
  ${NOISE}
  void main() {
    vec3 d = normalize( vDir );
    float h = d.y;
    vec3 col = mix( uHorizon, uMid, smoothstep( -0.06, 0.3, h ) );
    col = mix( col, uTop, smoothstep( 0.2, 0.9, h ) );
    // 星雲
    float neb = fbm3( d * 2.4 + vec3( 0.0, uTime * 0.004, 0.0 ) );
    col += uMid * smoothstep( 0.5, 0.9, neb ) * 0.7 * smoothstep( 0.05, 0.5, h );
    // 星星：把方向切成小格子，少數格子裡有一顆
    vec3 p = d * 150.0;
    vec3 c = floor( p );
    vec3 f = fract( p ) - 0.5;
    float hs = hash3( c );
    vec3 o = vec3( hash3( c + 1.3 ), hash3( c + 7.1 ), hash3( c + 3.7 ) ) - 0.5;
    float star = smoothstep( 0.17, 0.0, length( f - o * 0.6 ) ) * step( 0.972, hs );
    float tw = 0.55 + 0.45 * sin( uTime * ( 1.0 + hs * 6.0 ) + hs * 40.0 );
    col += mix( vec3( 0.7, 0.85, 1.0 ), vec3( 1.0, 0.9, 0.75 ), fract( hs * 17.0 ) ) * star * tw * uStars * 2.6 * smoothstep( -0.02, 0.22, h );
    // 極光：投影到頭頂的平面上找帶狀的雜訊，再加上直條的紋路
    if ( uAurora > 0.001 && h > 0.04 ) {
      vec2 q = d.xz / ( h + 0.32 );
      float band = fbm3( vec3( q * 0.85, uTime * 0.035 ) );
      float curtain = smoothstep( 0.4, 0.56, band ) * smoothstep( 0.82, 0.58, band );
      float rays = 0.5 + 0.5 * noise3( vec3( q * 8.0, uTime * 0.22 ) );
      float a = curtain * rays * smoothstep( 0.05, 0.3, h ) * smoothstep( 0.98, 0.5, h );
      col += mix( uAuroraA, uAuroraB, smoothstep( 0.15, 0.75, h ) ) * a * uAurora * 1.5;
    }
    // 月亮；「蝕」的時候是一個黑色的圓、周圍一圈日冕
    float md = distance( d, uMoonDir );
    float R = 0.085;
    float disc = smoothstep( R, R - 0.005, md );
    vec3 moon = uMoonColor * ( 0.8 + 0.55 * fbm3( d * 26.0 ) ) * 1.7;
    float halo = exp( -md * 8.0 ) * 0.5 + exp( -md * 38.0 ) * 0.9;
    float ang = atan( d.x - uMoonDir.x, d.y - uMoonDir.y );
    float corona = exp( -max( md - R, 0.0 ) * 22.0 ) * ( 0.65 + 0.35 * noise3( vec3( ang * 5.0, uTime * 0.35, 2.0 ) ) );
    col += uMoonColor * halo * ( 1.0 - uEclipse * 0.5 ) * step( -0.02, h + 0.2 );
    col += uMoonColor * corona * uEclipse * 3.4 * ( 1.0 - disc );
    col = mix( col, mix( moon, vec3( 0.012, 0.004, 0.01 ), uEclipse ), disc );
    gl_FragColor = vec4( col, 1.0 );
  }
`

const cloudVertex = /* glsl */ `
  varying vec3 vW;
  void main() {
    vec4 w = modelMatrix * vec4( position, 1.0 );
    vW = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`
const cloudFragment = /* glsl */ `
  uniform vec3 uLit;
  uniform vec3 uDark;
  uniform vec3 uHorizon;
  uniform float uTime;
  varying vec3 vW;
  ${NOISE}
  void main() {
    float n = fbm3( vec3( vW.xz * 0.011 + vec2( uTime * 0.012, 0.0 ), uTime * 0.01 ) );
    float n2 = fbm3( vec3( vW.xz * 0.035 - vec2( 0.0, uTime * 0.02 ), 4.0 ) );
    float c = smoothstep( 0.28, 0.72, n * 0.72 + n2 * 0.28 );
    vec3 col = mix( uDark, uLit, c * c );
    float dist = length( vW.xz - cameraPosition.xz );
    col = mix( col, uHorizon, smoothstep( 160.0, 1200.0, dist ) );
    gl_FragColor = vec4( col, 1.0 );
  }
`

const grassVertex = /* glsl */ `
  attribute vec4 aOffset;
  attribute vec4 aParam;
  uniform float uTime;
  uniform vec3 uHeroes[ 4 ];
  uniform sampler2D uTele;
  uniform float uTeleSpan;
  uniform vec3 uKey;
  varying float vY;
  varying float vThrough;
  varying float vShade;
  varying float vFlower;
  varying float vHue;
  varying vec3 vTele;
  varying float vDepth;
  ${TELE_TONE}
  void main() {
    float y = position.y;
    float h = aOffset.w;
    float flower = step( 0.5, aParam.z );
    float blade = 0.12 * ( 1.0 - pow( max( y, 0.0 ), 1.6 ) * 0.9 );
    float stalk = 0.035 + 0.3 * smoothstep( 0.68, 0.84, y ) * ( 1.0 - smoothstep( 0.9, 1.0, y ) * 0.7 );
    float c = cos( aOffset.z );
    float s = sin( aOffset.z );
    float px = position.x * mix( blade, stalk, flower );
    vec3 p = vec3( px * c, y * h, -px * s );
    vec3 base = vec3( aOffset.x, 0.0, aOffset.y );
    // 貼著鏡頭的草縮掉，不然會整片擋在畫面前面
    p *= smoothstep( 1.6, 5.0, distance( base.xz, cameraPosition.xz ) );
    // 風：每一根自己晃，加上一陣一陣吹過整片草的風
    float ph = uTime * 1.7 + base.x * 0.21 + base.z * 0.17 + aParam.x;
    float gust = sin( uTime * 0.55 + base.x * 0.06 - base.z * 0.045 ) * 0.5 + 0.5;
    vec2 wind = vec2( sin( ph ), cos( ph * 0.8 + 1.3 ) ) * ( 0.07 + 0.2 * gust ) + vec2( 0.16, 0.06 ) * gust;
    // 角色走過去把草推開、壓低
    vec2 push = vec2( 0.0 );
    float press = 0.0;
    for ( int i = 0; i < 4; i++ ) {
      vec2 dl = base.xz - uHeroes[ i ].xy;
      float k = max( 0.0, 1.0 - length( dl ) / 1.5 ) * uHeroes[ i ].z;
      push += normalize( dl + vec2( 0.0001 ) ) * k;
      press += k;
    }
    float bend = y * y;
    p.xz += ( wind * h + push * 0.8 ) * bend;
    p.y *= 1.0 - min( 0.7, press * 0.6 );
    vec4 mv = viewMatrix * vec4( base + p, 1.0 );
    gl_Position = projectionMatrix * mv;
    vY = y;
    vShade = aParam.w;
    vFlower = flower * smoothstep( 0.7, 0.8, y );
    vHue = fract( aParam.z * 7.0 );
    vTele = teleTone( texture2D( uTele, vec2( base.x / uTeleSpan + 0.5, 0.5 - base.z / uTeleSpan ) ).rgb );
    vDepth = -mv.z;
    // 朝著光看過去時草是透光的：尖端亮一圈
    vThrough = pow( max( dot( normalize( base - cameraPosition ), uKey ) * 0.5 + 0.5, 0.0 ), 5.0 );
  }
`
const grassFragment = /* glsl */ `
  uniform vec3 uBase;
  uniform vec3 uTip;
  uniform vec3 uLight;
  uniform vec3 uSun;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  varying float vY;
  varying float vShade;
  varying float vFlower;
  varying float vHue;
  varying vec3 vTele;
  varying float vDepth;
  varying float vThrough;
  void main() {
    vec3 col = mix( uBase, uTip, vY * vY ) * vShade * uLight;
    // 草根暗一點：一根一根才分得開
    col *= 0.35 + 0.65 * smoothstep( 0.0, 0.55, vY );
    col += ( uTip * 0.55 + 0.12 ) * uSun * vThrough * vY * vY * vShade;
    vec3 petal = vHue < 0.34 ? vec3( 0.75, 0.92, 1.0 ) : vHue < 0.67 ? vec3( 1.0, 0.55, 0.85 ) : vec3( 1.0, 0.86, 0.45 );
    col = mix( col, petal * 1.15, vFlower );
    col += vTele * ( 0.25 + vY * 0.9 );
    float fog = 1.0 - exp( -uFogDensity * uFogDensity * vDepth * vDepth );
    gl_FragColor = vec4( mix( col, uFogColor, fog ), 1.0 );
  }
`

const moteVertex = /* glsl */ `
  attribute vec4 aSeed;
  uniform float uTime;
  uniform float uScale;
  varying float vTwinkle;
  void main() {
    vec3 p = position;
    p.x += sin( uTime * 0.21 * aSeed.x + aSeed.y * 6.28 ) * 2.2;
    p.y += sin( uTime * 0.33 * aSeed.z + aSeed.x * 6.28 ) * 1.3 + uTime * 0.12 * aSeed.w;
    p.y = mod( p.y, 22.0 );
    p.z += cos( uTime * 0.19 * aSeed.y + aSeed.z * 6.28 ) * 2.2;
    vec4 mv = modelViewMatrix * vec4( p, 1.0 );
    gl_Position = projectionMatrix * mv;
    gl_PointSize = ( 0.1 + 0.14 * aSeed.w ) * uScale / max( 0.1, -mv.z );
    vTwinkle = 0.5 + 0.5 * sin( uTime * ( 1.0 + aSeed.x * 2.0 ) + aSeed.z * 30.0 );
  }
`
const moteFragment = /* glsl */ `
  uniform vec3 uColor;
  varying float vTwinkle;
  void main() {
    float d = length( gl_PointCoord - 0.5 ) * 2.0;
    float a = smoothstep( 1.0, 0.0, d );
    gl_FragColor = vec4( uColor, a * a * vTwinkle );
  }
`

/** 一個階段的顏色 */
type Mood = {
  top: number
  mid: number
  horizon: number
  fog: number
  fogDensity: number
  sun: number
  sunPower: number
  /** 照過來的光從哪個方向來：在月亮那一邊、壓得很低，影子才會往鏡頭這邊拉長 */
  key: [number, number, number]
  moonDir: [number, number, number]
  moonColor: number
  skyLight: number
  groundLight: number
  hemi: number
  stars: number
  aurora: number
  auroraA: number
  auroraB: number
  eclipse: number
  cloudLit: number
  cloudDark: number
  /** 地上刻紋的光 */
  glow: number
  grassBase: number
  grassTip: number
  mote: number
  exposure: number
}

const MOODS: Mood[] = [
  {
    top: 0x1b2763,
    mid: 0x74489a,
    horizon: 0xff9a66,
    fog: 0xa86f8a,
    fogDensity: 0.0042,
    sun: 0xffc59a,
    sunPower: 5,
    key: [-0.42, 0.62, -0.72],
    moonDir: [-0.42, 0.22, -0.88],
    moonColor: 0xffd2a0,
    skyLight: 0xa3a9ff,
    groundLight: 0x5a3c48,
    hemi: 0.58,
    stars: 0.4,
    aurora: 0,
    auroraA: 0x5cffb0,
    auroraB: 0x9a6cff,
    eclipse: 0,
    cloudLit: 0xffb08a,
    cloudDark: 0x5b4880,
    glow: 0x5fe3ff,
    grassBase: 0x1d4a36,
    grassTip: 0x9ad870,
    mote: 0xffd9a0,
    exposure: 1.02,
  },
  {
    top: 0x030717,
    mid: 0x0b1a4c,
    horizon: 0x1f418a,
    fog: 0x122454,
    fogDensity: 0.0046,
    sun: 0xa9c6ff,
    sunPower: 4.2,
    key: [-0.12, 0.62, -0.73],
    moonDir: [0.36, 0.5, -0.79],
    moonColor: 0xdfeaff,
    skyLight: 0x6f8cff,
    groundLight: 0x1b2242,
    hemi: 0.64,
    stars: 1,
    aurora: 1,
    auroraA: 0x44ffb0,
    auroraB: 0x8a5cff,
    eclipse: 0,
    cloudLit: 0x4d6cc4,
    cloudDark: 0x091030,
    glow: 0x7f9dff,
    grassBase: 0x10323f,
    grassTip: 0x52b8a4,
    mote: 0xa6d4ff,
    exposure: 1.08,
  },
  {
    top: 0x0a0212,
    mid: 0x3b0a30,
    horizon: 0x93202e,
    fog: 0x3c1026,
    fogDensity: 0.005,
    sun: 0xffa28c,
    sunPower: 2.7,
    key: [-0.32, 0.62, -0.74],
    moonDir: [0.0, 0.6, -0.8],
    moonColor: 0xff9c68,
    skyLight: 0xc0567a,
    groundLight: 0x220c18,
    hemi: 0.62,
    stars: 0.75,
    aurora: 0.4,
    auroraA: 0xff4a6a,
    auroraB: 0xb04aff,
    eclipse: 1,
    cloudLit: 0xa02c3e,
    cloudDark: 0x180614,
    glow: 0xff4f72,
    grassBase: 0x2a1c36,
    grassTip: 0xb8627c,
    mote: 0xff8f6a,
    exposure: 1.1,
  },
]

/** 浮空的石碑上發光的字 */
function slabTexture(): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 256
  const g = canvas.getContext('2d')!
  g.fillStyle = '#000'
  g.fillRect(0, 0, 128, 256)
  g.strokeStyle = '#fff'
  g.lineWidth = 5
  g.lineCap = 'round'
  let seed = 21
  const rnd = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  for (let row = 0; row < 5; row++) {
    g.beginPath()
    for (let i = 0; i < 4; i++) {
      g.moveTo(34 + rnd() * 60, 26 + row * 46 + rnd() * 30)
      g.lineTo(34 + rnd() * 60, 26 + row * 46 + rnd() * 30)
    }
    g.stroke()
  }
  return new CanvasTexture(canvas)
}

/** 把一顆球的頂點推得凹凸不平，變成一塊石頭 */
function roughen(geometry: BufferGeometry, amount: number, seed: number) {
  const p = geometry.getAttribute('position')
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i)
    const y = p.getY(i)
    const z = p.getZ(i)
    const k = 1 + (noise2(x * 0.9 + seed, z * 0.9 + y * 1.3) - 0.5) * amount
    p.setXYZ(i, x * k, y * (1 + (noise2(y + seed, x) - 0.5) * amount * 0.6), z * k)
  }
  geometry.computeVertexNormals()
}

const GRASS = { low: 18000, medium: 54000, high: 108000 } as const

export class World {
  readonly group = new Group()
  readonly sun: DirectionalLight
  private readonly hemi: HemisphereLight
  private readonly scene: Scene
  private readonly renderer: WebGLRenderer
  private readonly sky: Mesh
  private readonly skyMaterial: ShaderMaterial
  private readonly cloudMaterial: ShaderMaterial
  private readonly maps: StoneMaps
  private readonly floor: Floor
  /** 地板的倒影（只有「高」畫質） */
  readonly mirror: Mirror | null
  private readonly grassMaterial: ShaderMaterial
  private readonly grass: Mesh
  private readonly moteMaterial: ShaderMaterial
  private readonly crystalMaterial: MeshBasicMaterial
  private readonly slabMaterial: MeshBasicMaterial
  private readonly floaters: { mesh: Mesh; y: number; phase: number; orbit: number; radius: number; angle: number; spin: number }[] = []
  private readonly crystals: Mesh[] = []
  private readonly envs: Texture[] = []
  private readonly disposables: { dispose(): void }[] = []
  private readonly fog = new FogExp2(0x000000, 0.004)
  /** 現在的顏色（往 `target` 慢慢靠過去） */
  private readonly cur = {
    top: new Color(),
    mid: new Color(),
    horizon: new Color(),
    fog: new Color(),
    sun: new Color(),
    moonColor: new Color(),
    skyLight: new Color(),
    groundLight: new Color(),
    auroraA: new Color(),
    auroraB: new Color(),
    cloudLit: new Color(),
    cloudDark: new Color(),
    glow: new Color(),
    grassBase: new Color(),
    grassTip: new Color(),
    mote: new Color(),
    key: new Vector3(),
    moonDir: new Vector3(),
    fogDensity: 0,
    sunPower: 0,
    hemi: 0,
    stars: 0,
    aurora: 0,
    eclipse: 0,
    exposure: 1,
  }
  private target = 0
  private envIndex = -1
  private readonly heroUniform = [new Vector3(), new Vector3(), new Vector3(), new Vector3()]
  private readonly tmp = new Color()
  private readonly light = new Color()
  private readonly shine = new Color()
  private readonly dir = new Vector3()
  private readonly inlay = new Color()

  constructor(scene: Scene, renderer: WebGLRenderer, quality: Quality, tele: Texture) {
    this.scene = scene
    this.renderer = renderer
    scene.add(this.group)
    scene.fog = this.fog

    // 天空
    this.skyMaterial = new ShaderMaterial({
      vertexShader: skyVertex,
      fragmentShader: skyFragment,
      uniforms: {
        uTop: { value: this.cur.top },
        uMid: { value: this.cur.mid },
        uHorizon: { value: this.cur.horizon },
        uMoonDir: { value: this.cur.moonDir },
        uMoonColor: { value: this.cur.moonColor },
        uAuroraA: { value: this.cur.auroraA },
        uAuroraB: { value: this.cur.auroraB },
        uStars: { value: 0 },
        uAurora: { value: 0 },
        uEclipse: { value: 0 },
        uTime: { value: 0 },
      },
      side: BackSide,
      depthWrite: false,
      fog: false,
    })
    this.sky = new Mesh(this.own(new SphereGeometry(50, 32, 20)), this.skyMaterial)
    this.sky.frustumCulled = false
    this.sky.renderOrder = -10
    this.group.add(this.sky)

    // 雲海
    this.cloudMaterial = new ShaderMaterial({
      vertexShader: cloudVertex,
      fragmentShader: cloudFragment,
      uniforms: { uLit: { value: this.cur.cloudLit }, uDark: { value: this.cur.cloudDark }, uHorizon: { value: this.cur.horizon }, uTime: { value: 0 } },
      fog: false,
    })
    const clouds = new Mesh(this.own(new PlaneGeometry(3600, 3600)), this.cloudMaterial)
    clouds.rotation.x = -Math.PI / 2
    clouds.position.y = -38
    this.group.add(clouds)

    // 光
    this.hemi = new HemisphereLight(0xffffff, 0x222222, 1)
    this.sun = new DirectionalLight(0xffffff, 2)
    this.sun.castShadow = quality !== 'low'
    const shadow = this.sun.shadow
    const detail = quality === 'high' ? 4096 : 2048
    shadow.mapSize.set(detail, detail)
    // 光斜斜地照過來，整座島在光的方向上看起來是扁的：上下可以收窄，陰影就更細
    shadow.camera.left = -60
    shadow.camera.right = 60
    shadow.camera.top = 46
    shadow.camera.bottom = -46
    shadow.camera.near = 20
    shadow.camera.far = 260
    shadow.bias = -0.0005
    shadow.normalBias = 0.04
    shadow.radius = quality === 'high' ? 2 : 1.2
    this.group.add(this.hemi, this.sun, this.sun.target)

    // 地面
    this.maps = createStoneMaps(renderer, quality === 'high' ? 1024 : 512)
    this.mirror = quality === 'high' ? new Mirror() : null
    this.floor = new Floor(tele, this.maps, this.heroUniform, this.cur.grassBase, this.mirror)
    this.group.add(this.floor.mesh)

    const stone = this.own(new MeshStandardMaterial({ color: 0x7d829c, roughness: 0.92, flatShading: true }))
    const darkStone = this.own(new MeshStandardMaterial({ color: 0x4b4d63, roughness: 0.95, flatShading: true }))

    // 浮島的底：往下收成尖的岩石
    const profile = [
      new Vector2(ISLAND + 0.3, 0.02),
      new Vector2(ISLAND + 0.5, -0.9),
      new Vector2(ISLAND - 2.5, -3.2),
      new Vector2(ISLAND - 8, -9),
      new Vector2(ISLAND - 19, -19),
      new Vector2(15, -30),
      new Vector2(6, -41),
      new Vector2(0.2, -50),
    ]
    const under = this.own(new LatheGeometry(profile, 40))
    roughen(under, 0.16, 3.1)
    const belly = new Mesh(under, darkStone)
    this.group.add(belly)

    // 邊緣的石柱（有的斷了），柱頂浮著水晶
    this.crystalMaterial = this.own(new MeshBasicMaterial({ color: 0xffffff }))
    const shaft = this.own(new CylinderGeometry(0.85, 1.05, 1, 8))
    const cap = this.own(new BoxGeometry(2.5, 0.5, 2.5))
    const gem = this.own(new OctahedronGeometry(0.55, 0))
    for (let i = 0; i < PILLAR_TURN.length; i++) {
      const a = PILLAR_TURN[i]
      const broken = i % 3 === 1
      const h = broken ? 3 + hash2(i, 2) * 3 : 9 + hash2(i, 5) * 2.5
      const x = Math.sin(a) * PILLAR_AT
      const z = Math.cos(a) * PILLAR_AT
      const pillar = new Mesh(shaft, stone)
      pillar.scale.set(1, h, 1)
      pillar.position.set(x, h / 2, z)
      pillar.rotation.y = a
      pillar.castShadow = pillar.receiveShadow = true
      const foot = new Mesh(cap, stone)
      foot.position.set(x, 0.25, z)
      foot.rotation.y = a
      foot.receiveShadow = true
      this.group.add(pillar, foot)
      if (broken) {
        pillar.rotation.z = (hash2(i, 9) - 0.5) * 0.12
        continue
      }
      const top = new Mesh(cap, stone)
      top.position.set(x, h + 0.25, z)
      top.rotation.y = a
      top.castShadow = true
      const crystal = new Mesh(gem, this.crystalMaterial)
      crystal.position.set(x, h + 1.7, z)
      crystal.scale.set(1, 1.7, 1)
      this.crystals.push(crystal)
      this.group.add(top, crystal)
    }
    // 三座拱門（斷了一半）
    const arch = this.own(new TorusGeometry(ARCH_R, 0.95, 7, 22, Math.PI * 0.78))
    for (const a of ARCH_TURN) {
      const mesh = new Mesh(arch, stone)
      mesh.position.set(Math.sin(a) * ARCH_AT, -0.6, Math.cos(a) * ARCH_AT)
      mesh.rotation.y = a + Math.PI / 2
      mesh.castShadow = true
      this.group.add(mesh)
    }

    // 飄在外面的石頭、石碑
    const rockGeometry = this.own(new IcosahedronGeometry(1, 1))
    roughen(rockGeometry, 0.5, 8.2)
    for (let i = 0; i < 16; i++) {
      const mesh = new Mesh(rockGeometry, i % 2 ? stone : darkStone)
      const radius = ISLAND + 8 + hash2(i, 1) * 42
      const angle = hash2(i, 3) * Math.PI * 2
      const size = 1.2 + hash2(i, 4) * 4.5
      mesh.scale.set(size, size * (0.6 + hash2(i, 6) * 0.9), size)
      this.floaters.push({ mesh, y: -14 + hash2(i, 7) * 26, phase: i * 1.7, orbit: 0.004 + hash2(i, 8) * 0.008, radius, angle, spin: 0.05 + hash2(i, 2) * 0.1 })
      this.group.add(mesh)
    }
    const slabGlyphs = slabTexture()
    this.disposables.push(slabGlyphs)
    this.slabMaterial = this.own(new MeshBasicMaterial({ map: slabGlyphs, color: 0xffffff, blending: AdditiveBlending, transparent: true, depthWrite: false, side: DoubleSide }))
    const slab = this.own(new BoxGeometry(2.6, 5.4, 0.5))
    const face = this.own(new PlaneGeometry(2.3, 5))
    for (let i = 0; i < 8; i++) {
      const mesh = new Mesh(slab, darkStone)
      for (const side of [1, -1]) {
        const glyph = new Mesh(face, this.slabMaterial)
        glyph.position.z = 0.27 * side
        mesh.add(glyph)
      }
      this.floaters.push({ mesh, y: 7 + hash2(i, 12) * 12, phase: i * 2.3, orbit: 0.03 + hash2(i, 13) * 0.02, radius: ISLAND + 9 + hash2(i, 14) * 9, angle: (i / 8) * Math.PI * 2, spin: 0.2 })
      this.group.add(mesh)
    }
    // 遠處的浮島
    for (let i = 0; i < 6; i++) {
      const size = 18 + hash2(i, 21) * 30
      const far = this.own(
        new LatheGeometry([new Vector2(size, 0), new Vector2(size * 0.94, -size * 0.12), new Vector2(size * 0.5, -size * 0.7), new Vector2(0.2, -size * 1.5)], 14),
      )
      roughen(far, 0.3, i * 5.3)
      const mesh = new Mesh(far, darkStone)
      const a = (i / 6) * Math.PI * 2 + 0.5
      const d = 190 + hash2(i, 22) * 260
      mesh.position.set(Math.sin(a) * d, -20 + hash2(i, 23) * 60, Math.cos(a) * d)
      this.group.add(mesh)
    }

    // 草
    const count = GRASS[quality]
    const blade = new PlaneGeometry(1, 1, 1, 3)
    blade.translate(0, 0.5, 0)
    const geometry = new InstancedBufferGeometry()
    geometry.index = blade.index
    geometry.setAttribute('position', blade.getAttribute('position'))
    const offsets = new Float32Array(count * 4)
    const params = new Float32Array(count * 4)
    let n = 0
    let tries = 0
    while (n < count && tries < count * 30) {
      tries++
      const r = MEADOW - 0.5 + Math.sqrt(Math.random()) * (ISLAND - MEADOW + 0.5)
      const a = Math.random() * Math.PI * 2
      const x = Math.sin(a) * r
      const z = Math.cos(a) * r
      const m = meadow(x, z)
      if (Math.random() > m) continue
      const flower = Math.random() < 0.035
      offsets.set([x, z, Math.random() * Math.PI, (flower ? 0.5 : 0.26) + Math.random() * 0.36 * (0.5 + m)], n * 4)
      params.set([Math.random() * 6.28, 0, flower ? 0.5 + Math.random() * 0.49 : 0, 0.7 + Math.random() * 0.5], n * 4)
      n++
    }
    geometry.setAttribute('aOffset', new InstancedBufferAttribute(offsets, 4))
    geometry.setAttribute('aParam', new InstancedBufferAttribute(params, 4))
    geometry.instanceCount = n
    this.disposables.push(geometry, blade)
    this.grassMaterial = new ShaderMaterial({
      vertexShader: grassVertex,
      fragmentShader: grassFragment,
      uniforms: {
        uTime: { value: 0 },
        uHeroes: { value: this.heroUniform },
        uTele: { value: tele },
        uTeleSpan: { value: TELE_SPAN },
        uKey: { value: this.cur.key },
        uSun: { value: this.shine },
        uBase: { value: this.cur.grassBase },
        uTip: { value: this.cur.grassTip },
        uLight: { value: this.light },
        uFogColor: { value: this.cur.fog },
        uFogDensity: { value: 0.004 },
      },
      side: DoubleSide,
    })
    this.grass = new Mesh(geometry, this.grassMaterial)
    this.grass.frustumCulled = false
    this.group.add(this.grass)

    // 空中飄的光點
    const motes = quality === 'low' ? 250 : 700
    const moteGeometry = new BufferGeometry()
    const positions = new Float32Array(motes * 3)
    const seeds = new Float32Array(motes * 4)
    for (let i = 0; i < motes; i++) {
      const r = Math.sqrt(Math.random()) * (ISLAND + 12)
      const a = Math.random() * Math.PI * 2
      positions.set([Math.sin(a) * r, Math.random() * 22, Math.cos(a) * r], i * 3)
      seeds.set([0.4 + Math.random(), Math.random(), 0.4 + Math.random(), Math.random()], i * 4)
    }
    moteGeometry.setAttribute('position', new BufferAttribute(positions, 3))
    moteGeometry.setAttribute('aSeed', new BufferAttribute(seeds, 4))
    this.disposables.push(moteGeometry)
    this.moteMaterial = new ShaderMaterial({
      vertexShader: moteVertex,
      fragmentShader: moteFragment,
      uniforms: { uTime: { value: 0 }, uScale: { value: 600 }, uColor: { value: new Color() } },
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
    })
    const points = new Points(moteGeometry, this.moteMaterial)
    points.frustumCulled = false
    this.group.add(points)

    // 倒影裡不用畫的：地板自己、草、光點、雲海和島的底（在地板下面）
    for (const mesh of [this.floor.mesh, this.grass, points, clouds, belly]) mesh.layers.set(NO_MIRROR)

    this.setPhase(1, true)
    this.bakeEnvironments()
  }

  private own<T extends { dispose(): void }>(thing: T): T {
    this.disposables.push(thing)
    return thing
  }

  /** 三個階段的天空各烘一張環境貼圖：金屬的反光、背光面的顏色都從這裡來 */
  private bakeEnvironments() {
    const pmrem = new PMREMGenerator(this.renderer)
    const scene = new Scene()
    const material = this.skyMaterial.clone()
    const dome = new Mesh(this.sky.geometry, material)
    scene.add(dome)
    for (const mood of MOODS) {
      const u = material.uniforms
      u.uTop.value = new Color(mood.top)
      u.uMid.value = new Color(mood.mid)
      u.uHorizon.value = new Color(mood.horizon)
      u.uMoonDir.value = new Vector3(...mood.moonDir).normalize()
      u.uMoonColor.value = new Color(mood.moonColor)
      u.uAuroraA.value = new Color(mood.auroraA)
      u.uAuroraB.value = new Color(mood.auroraB)
      u.uStars.value = 0
      u.uAurora.value = mood.aurora * 0.5
      u.uEclipse.value = mood.eclipse
      this.envs.push(pmrem.fromScene(scene, 0, 1, 200).texture)
    }
    material.dispose()
    pmrem.dispose()
    this.applyEnvironment()
  }

  private applyEnvironment() {
    if (this.envIndex === this.target || !this.envs[this.target]) return
    this.envIndex = this.target
    this.scene.environment = this.envs[this.target]
    this.scene.environmentIntensity = 0.5
  }

  /** 換階段（1～3）；`instant` 是馬上換好（開局、重新整理） */
  setPhase(phase: number, instant = false) {
    this.target = Math.min(MOODS.length, Math.max(1, phase)) - 1
    if (instant) this.blend(1)
  }

  private blend(k: number) {
    const m = MOODS[this.target]
    const c = this.cur
    const mix = (color: Color, hex: number) => color.lerp(this.tmp.setHex(hex), k)
    mix(c.top, m.top)
    mix(c.mid, m.mid)
    mix(c.horizon, m.horizon)
    mix(c.fog, m.fog)
    mix(c.sun, m.sun)
    mix(c.moonColor, m.moonColor)
    mix(c.skyLight, m.skyLight)
    mix(c.groundLight, m.groundLight)
    mix(c.auroraA, m.auroraA)
    mix(c.auroraB, m.auroraB)
    mix(c.cloudLit, m.cloudLit)
    mix(c.cloudDark, m.cloudDark)
    mix(c.glow, m.glow)
    mix(c.grassBase, m.grassBase)
    mix(c.grassTip, m.grassTip)
    mix(c.mote, m.mote)
    c.moonDir.lerp(this.dir.set(...m.moonDir).normalize(), k).normalize()
    c.key.lerp(this.dir.set(...m.key).normalize(), k).normalize()
    c.fogDensity += (m.fogDensity - c.fogDensity) * k
    c.sunPower += (m.sunPower - c.sunPower) * k
    c.hemi += (m.hemi - c.hemi) * k
    c.stars += (m.stars - c.stars) * k
    c.aurora += (m.aurora - c.aurora) * k
    c.eclipse += (m.eclipse - c.eclipse) * k
    c.exposure += (m.exposure - c.exposure) * k
  }

  /**
   * `heroes` 是場上角色的位置（草會被推開）；`pulse` 是地上刻紋額外的亮度（boss 出招時閃一下）；
   * `dread` 是「蝕」詠唱到哪裡了（0～1，天色越來越暗）；`scale` 是粒子大小換算成像素的倍數
   */
  update(dt: number, time: number, camera: Camera, heroes: { x: number; z: number }[], pulse: number, dread: number, scale: number) {
    const c = this.cur
    this.blend(1 - Math.exp(-dt * 0.9))
    if (Math.abs(c.eclipse - MOODS[this.target].eclipse) < 0.5) this.applyEnvironment()

    this.sky.position.copy(camera.position)
    const sky = this.skyMaterial.uniforms
    sky.uStars.value = c.stars
    sky.uAurora.value = c.aurora
    sky.uEclipse.value = c.eclipse
    sky.uTime.value = time
    this.cloudMaterial.uniforms.uTime.value = time

    const dim = 1 - dread * 0.55
    this.fog.color.copy(c.fog).multiplyScalar(dim)
    this.fog.density = c.fogDensity
    this.sun.position.copy(c.key).multiplyScalar(130)
    this.sun.color.copy(c.sun)
    this.sun.intensity = c.sunPower * dim
    this.hemi.color.copy(c.skyLight)
    this.hemi.groundColor.copy(c.groundLight)
    this.hemi.intensity = c.hemi * dim
    this.renderer.toneMappingExposure = c.exposure * (1 - dread * 0.18)

    const beat = 0.75 + 0.25 * Math.sin(time * 1.3)
    this.inlay.copy(c.glow).multiplyScalar(0.55 * beat + pulse * 1.6)
    if (dread > 0) this.inlay.lerp(this.tmp.setRGB(2.2, 0.15, 0.2), dread * 0.8)
    this.floor.update(time, this.inlay)
    this.crystalMaterial.color.copy(c.glow).multiplyScalar(1.6 + 0.5 * Math.sin(time * 2.1) + pulse * 2)
    this.slabMaterial.color.copy(c.glow).multiplyScalar(1.3)
    for (let i = 0; i < this.crystals.length; i++) {
      const crystal = this.crystals[i]
      crystal.rotation.y = time * 0.7 + i
      crystal.position.y += Math.sin(time * 1.2 + i * 1.9) * 0.004
    }
    for (const f of this.floaters) {
      const a = f.angle + time * f.orbit
      f.mesh.position.set(Math.sin(a) * f.radius, f.y + Math.sin(time * 0.4 + f.phase) * 0.9, Math.cos(a) * f.radius)
      f.mesh.rotation.y = a + time * f.spin * 0.2
      f.mesh.rotation.x = Math.sin(time * 0.13 + f.phase) * 0.2
    }

    const grass = this.grassMaterial.uniforms
    grass.uTime.value = time
    grass.uFogDensity.value = c.fogDensity
    this.light.copy(c.skyLight).multiplyScalar(0.6 * c.hemi).add(this.tmp.copy(c.sun).multiplyScalar(0.11 * c.sunPower)).multiplyScalar(dim)
    this.shine.copy(c.sun).multiplyScalar(0.3 * c.sunPower * dim)
    for (let i = 0; i < 4; i++) {
      const h = heroes[i]
      if (h) this.heroUniform[i].set(h.x, h.z, 1)
      else this.heroUniform[i].set(0, 0, 0)
    }
    const mote = this.moteMaterial.uniforms
    mote.uTime.value = time
    mote.uScale.value = scale
    ;(mote.uColor.value as Color).copy(c.mote).multiplyScalar(1.8)
  }

  /** 開關地板的倒影（只有「高」畫質做得出來） */
  setMirror(on: boolean) {
    if (this.mirror) this.mirror.amount.value = on ? 1 : 0
  }

  /** 畫這一格的地板倒影（主畫面之前呼叫） */
  reflect(camera: PerspectiveCamera) {
    this.mirror?.render(this.renderer, this.scene, camera, this.sky, this.sun.shadow.map !== null)
  }

  /** 現在這個階段刻紋的顏色（特效、boss 的光跟著用） */
  get glow(): Color {
    return this.cur.glow
  }

  setShadows(on: boolean) {
    this.sun.castShadow = on
  }

  dispose() {
    for (const d of this.disposables) d.dispose()
    for (const env of this.envs) env.dispose()
    this.floor.dispose()
    this.mirror?.dispose()
    this.maps.dispose()
    this.sun.shadow.map?.dispose()
    for (const m of [this.skyMaterial, this.cloudMaterial, this.grassMaterial, this.moteMaterial] as Material[]) m.dispose()
    this.scene.environment = null
    this.scene.fog = null
    this.group.removeFromParent()
  }
}
