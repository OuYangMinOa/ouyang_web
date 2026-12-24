// 場景：雲海上的一座浮空祭壇。天空（星星、月亮、極光、日蝕）、雲海、浮島、刻著星圖的石板地（`floor.ts`）、會被風吹和被踩倒的草、
// 四周的石柱和拱門、飄在遠處的石碑。每一隻首領的每個階段各有一套顏色（巨像是黃昏 → 星夜 → 蝕），換階段時慢慢轉過去。
import {
  AdditiveBlending,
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
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { AIR, AIR_PARS, aired } from './air'
import { Floor, hash2, ISLAND, MEADOW, meadow, noise2, TELE_SPAN, TELE_TONE } from './floor'
import { Mirror, NO_MIRROR } from './mirror'
import { CloudSea, Sky } from './sky'
import type { Foe, Quality } from './spec'
import { SPILL, SPILL_PARS } from './spill'
import { createStoneMaps, type StoneMaps } from './stone'
import { SkyStar } from './twinfx'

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
  varying vec3 vFire;
  varying vec3 vRay;
  ${TELE_TONE}
  ${SPILL_PARS}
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
    vFire = spillAt( base.xz, 1.2 );
    vRay = base + p - cameraPosition;
    // 朝著光看過去時草是透光的：尖端亮一圈
    vThrough = pow( max( dot( normalize( base - cameraPosition ), uKey ) * 0.5 + 0.5, 0.0 ), 5.0 );
  }
`
const grassFragment = /* glsl */ `
  uniform vec3 uBase;
  uniform vec3 uTip;
  uniform vec3 uLight;
  uniform vec3 uSun;
  varying float vY;
  varying float vShade;
  varying float vFlower;
  varying float vHue;
  varying vec3 vTele;
  varying vec3 vFire;
  varying vec3 vRay;
  varying float vThrough;
  ${AIR_PARS}
  void main() {
    vec3 col = mix( uBase, uTip, vY * vY ) * vShade * uLight;
    // 草根暗一點：一根一根才分得開
    col *= 0.35 + 0.65 * smoothstep( 0.0, 0.55, vY );
    col += ( uTip * 0.55 + 0.12 ) * uSun * vThrough * vY * vY * vShade;
    vec3 petal = vHue < 0.34 ? vec3( 0.75, 0.92, 1.0 ) : vHue < 0.67 ? vec3( 1.0, 0.55, 0.85 ) : vec3( 1.0, 0.86, 0.45 );
    col = mix( col, petal * 1.15, vFlower );
    col += vTele * ( 0.25 + vY * 0.9 );
    col += mix( uBase, uTip, vY ) * vFire * ( 0.25 + 0.75 * vY ) * vShade;
    vec4 mist = air( vRay, cameraPosition.y + vRay.y );
    gl_FragColor = vec4( mix( col, mist.rgb, mist.a ), 1.0 );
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
  /** 月亮的光束多強 */
  beams: number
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
  /** 天空左邊紅、右邊藍分得多開；商星、參宿三星各多亮（參商才有） */
  half?: number
  omens?: [number, number]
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
    moonDir: [-0.1, 0.43, -0.9],
    moonColor: 0xffd2a0,
    beams: 0.6,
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
    moonDir: [0.2, 0.36, -0.91],
    moonColor: 0xb4c8ee,
    beams: 1.3,
    skyLight: 0x6f8cff,
    groundLight: 0x1b2242,
    hemi: 0.64,
    stars: 1,
    aurora: 1,
    auroraA: 0x44ffb0,
    auroraB: 0x8a5cff,
    eclipse: 0,
    cloudLit: 0x6b84c8,
    cloudDark: 0x0d1638,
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
    moonDir: [0.0, 0.38, -0.92],
    moonColor: 0xff9c68,
    beams: 1.5,
    skyLight: 0xc0567a,
    groundLight: 0x220c18,
    hemi: 0.62,
    stars: 0.75,
    aurora: 0.4,
    auroraA: 0xff4a6a,
    auroraB: 0xb04aff,
    eclipse: 1,
    cloudLit: 0xb8434a,
    cloudDark: 0x1c0716,
    glow: 0xff4f72,
    grassBase: 0x2a1c36,
    grassTip: 0xb8627c,
    mote: 0xff8f6a,
    exposure: 1.1,
  },
]

/** 參商：商在天（餘燼一樣的黃昏）→ 參在天（結霜的夜）→ 今夕何夕（左邊紅、右邊藍）→ 天亮了（同輝、打贏之後） */
const TWIN_MOODS: Mood[] = [
  {
    top: 0x1a0d33,
    mid: 0x7c2742,
    horizon: 0xff7d42,
    fog: 0x8c4038,
    fogDensity: 0.0043,
    sun: 0xffb27c,
    sunPower: 4.7,
    key: [-0.52, 0.62, -0.62],
    moonDir: [-0.1, 0.43, -0.9],
    moonColor: 0xffb482,
    beams: 0.8,
    skyLight: 0xc79ad8,
    groundLight: 0x5c2f34,
    hemi: 0.58,
    stars: 0.55,
    aurora: 0,
    auroraA: 0xff8a4a,
    auroraB: 0xff4a6a,
    eclipse: 0,
    cloudLit: 0xff9466,
    cloudDark: 0x4a2340,
    glow: 0xff9450,
    grassBase: 0x40261f,
    grassTip: 0xdd8c45,
    mote: 0xffb878,
    exposure: 1.03,
    half: 0,
    omens: [1, 0],
  },
  {
    top: 0x020a1f,
    mid: 0x0d2c62,
    horizon: 0x4a86bd,
    fog: 0x1a3c68,
    fogDensity: 0.0046,
    sun: 0xc0dcff,
    sunPower: 4.3,
    key: [-0.42, 0.62, -0.66],
    moonDir: [-0.36, 0.44, -0.82],
    moonColor: 0xd0e6ff,
    beams: 0.6,
    skyLight: 0x82b0ff,
    groundLight: 0x1a2a4a,
    hemi: 0.66,
    stars: 1,
    aurora: 0.7,
    auroraA: 0x5ae0ff,
    auroraB: 0x6a78ff,
    eclipse: 0,
    cloudLit: 0x86aad8,
    cloudDark: 0x0d1f42,
    glow: 0x66ccff,
    grassBase: 0x18343f,
    grassTip: 0xa6d6e2,
    mote: 0xcceeff,
    exposure: 1.08,
    half: 0,
    omens: [0, 1],
  },
  {
    top: 0x0a0820,
    mid: 0x3e2a5e,
    horizon: 0xa8788e,
    fog: 0x40304e,
    fogDensity: 0.0046,
    sun: 0xffdcc4,
    sunPower: 3.9,
    key: [-0.3, 0.62, -0.74],
    moonDir: [0.02, 0.4, -0.92],
    moonColor: 0xf6e2ea,
    beams: 1.2,
    skyLight: 0xa79bff,
    groundLight: 0x30213a,
    hemi: 0.64,
    stars: 1,
    aurora: 0,
    auroraA: 0xff8a6a,
    auroraB: 0x6a9cff,
    eclipse: 0,
    cloudLit: 0xb79ac0,
    cloudDark: 0x1c1430,
    glow: 0xffd8a0,
    grassBase: 0x2a2a3e,
    grassTip: 0xa695b4,
    mote: 0xffe4d2,
    exposure: 1.06,
    half: 1,
    omens: [1, 1],
  },
  {
    top: 0x120a30,
    mid: 0x5c2c5e,
    horizon: 0xffa662,
    fog: 0x5a3a4e,
    fogDensity: 0.0043,
    sun: 0xffdcb8,
    sunPower: 4.1,
    key: [-0.1, 0.62, -0.76],
    moonDir: [0, 0.13, -0.99],
    moonColor: 0xffd6a0,
    beams: 0.9,
    skyLight: 0xb09cff,
    groundLight: 0x4a2c3a,
    hemi: 0.6,
    stars: 0.9,
    aurora: 0.2,
    auroraA: 0xffa070,
    auroraB: 0x7aa8ff,
    eclipse: 0,
    cloudLit: 0xeaa090,
    cloudDark: 0x2a1638,
    glow: 0xffd890,
    grassBase: 0x2e2638,
    grassTip: 0xd0a088,
    mote: 0xffe6c8,
    exposure: 1.03,
    half: 0.5,
    omens: [1, 1],
  },
  {
    top: 0x5a78c8,
    mid: 0xe8a8a0,
    horizon: 0xffe0a8,
    fog: 0xe0b0a0,
    fogDensity: 0.004,
    sun: 0xffe6c0,
    sunPower: 4.6,
    key: [-0.1, 0.62, -0.76],
    moonDir: [0, 0.3, -0.95],
    moonColor: 0xfff0d0,
    beams: 1.5,
    skyLight: 0xc4ccff,
    groundLight: 0x7a5a50,
    hemi: 0.7,
    stars: 0.25,
    aurora: 0,
    auroraA: 0xffc890,
    auroraB: 0xffa0b0,
    eclipse: 0,
    cloudLit: 0xffdcb8,
    cloudDark: 0xa07a98,
    glow: 0xffe0a0,
    grassBase: 0x2c5a3e,
    grassTip: 0xc0dc88,
    mote: 0xfff0c8,
    exposure: 0.98,
    half: 0.12,
    omens: [0.7, 0.7],
  },
]
/** 商星（心宿二）、參宿三星在天上的哪裡、多大（一個單位是一弧度） */
const OMENS: { at: [number, number, number]; size: number; color: Color; who: 0 | 1 }[] = [
  { at: [-0.6, 0.5, -0.8], size: 0.25, color: new Color(1, 0.36, 0.12), who: 0 },
  ...[-1, 0, 1].map((i) => ({ at: [0.56 + i * 0.1, 0.5 + i * 0.05, -0.8] as [number, number, number], size: 0.075, color: new Color(0.4, 0.68, 1), who: 1 as const })),
]
/** 天上的星放在離鏡頭多遠的地方（公尺；鏡頭最遠看到 4200） */
const FAR = 1500
const SKIES: Record<Foe, Mood[]> = { colossus: MOODS, twins: TWIN_MOODS }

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

/** 遠處的浮島：亂數種子、多大、在哪裡 */
const ISLES = [
  [1.3, 34, -150, 26, -190],
  [4.1, 22, 118, 44, -170],
  [7.7, 44, 236, 36, -262],
  [9.2, 15, -72, 52, -150],
  [12.5, 40, -290, 20, 40],
  [15.1, 30, 210, 30, 120],
  [18.4, 44, -110, 14, 250],
  [21.9, 20, 90, 48, 190],
] as const
/** 一座浮島：上半壓平當地面，下半拉成一條一條的尖岩（大小是 1，顏色寫在頂點上） */
function isle(seed: number, detail: number): BufferGeometry {
  const geometry = new IcosahedronGeometry(1, detail)
  const p = geometry.getAttribute('position')
  const colors = new Float32Array(p.count * 3)
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i)
    const y = p.getY(i)
    const z = p.getZ(i)
    const rim = 1 + (noise2(x * 2 + seed, z * 2 + 3) - 0.5) * 0.7
    const ridge = 1 - Math.abs(noise2(x * 4 + seed, z * 4 + 9) * 2 - 1)
    const fine = noise2(x * 9 + y * 5 + seed, z * 9 - y * 7)
    const drop = y < 0 ? -((-y) ** 1.25) * (0.7 + ridge * ridge * 1.9) : y * (0.05 + 0.3 * noise2(x * 3 + seed, z * 3) ** 2)
    p.setXYZ(i, x * rim * (1 + fine * 0.08), drop + (fine - 0.5) * 0.06, z * rim * (1 + fine * 0.08))
    const tone = 0.6 + fine * 0.5
    if (y > 0.04) colors.set([0.09 * tone, 0.16 * tone, 0.1 * tone], i * 3)
    else colors.set([0.17 * tone, 0.16 * tone, 0.21 * tone], i * 3)
  }
  geometry.setAttribute('color', new BufferAttribute(colors, 3))
  geometry.deleteAttribute('uv')
  // 島上的廢墟：幾根殘柱、一道門、一座塔
  const parts: BufferGeometry[] = [geometry]
  const block = (w: number, h: number, x: number, y: number, z: number, lean = 0) => {
    const box = new BoxGeometry(w, h, w).toNonIndexed()
    box.deleteAttribute('uv')
    box.rotateZ(lean)
    box.translate(x, y + h / 2, z)
    const tint = new Float32Array(box.getAttribute('position').count * 3)
    for (let i = 0; i < tint.length; i += 3) tint.set([0.2, 0.19, 0.24], i)
    box.setAttribute('color', new BufferAttribute(tint, 3))
    parts.push(box)
  }
  const ground = (x: number, z: number) => 0.05 + 0.25 * noise2(x * 3 + seed, z * 3) ** 2
  for (let i = 0; i < 9; i++) {
    const a = hash2(seed, i) * Math.PI * 2
    const r = 0.2 + hash2(i, seed) * 0.5
    const x = Math.sin(a) * r
    const z = Math.cos(a) * r
    block(0.035 + hash2(i, 3) * 0.02, 0.12 + hash2(seed + i, 7) * 0.26, x, ground(x, z) - 0.03, z, (hash2(i, 11) - 0.5) * 0.2)
  }
  const gate = (hash2(seed, 5) - 0.5) * 0.7
  for (const side of [-1, 1]) block(0.06, 0.34, gate + side * 0.13, 0.04, 0.12)
  const beam = new BoxGeometry(0.42, 0.05, 0.08)
  beam.translate(gate, 0.4, 0.12)
  block(0.11, 0.62, gate * -0.8, 0.02, -0.1)
  block(0.15, 0.05, gate * -0.8, 0.62, -0.1)
  const lintel = beam.toNonIndexed()
  lintel.deleteAttribute('uv')
  lintel.setAttribute('color', new BufferAttribute(new Float32Array(lintel.getAttribute('position').count * 3).fill(0.2), 3))
  parts.push(lintel)
  const whole = mergeGeometries(parts)
  for (const part of parts) part.dispose()
  beam.dispose()
  whole.computeVertexNormals()
  return whole
}

const GRASS = { low: 18000, medium: 54000, high: 108000 } as const

export class World {
  readonly group = new Group()
  readonly sun: DirectionalLight
  private readonly hemi: HemisphereLight
  private readonly scene: Scene
  private readonly renderer: WebGLRenderer
  private readonly heaven: Sky
  private readonly sea: CloudSea
  /** 石頭的細節貼圖（巨像也用這一份） */
  readonly maps: StoneMaps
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
  /** 每一隻首領的環境貼圖：第一次用到才烘 */
  private readonly envs: Partial<Record<Foe, Texture[]>> = {}
  private readonly omens = OMENS.map((o) => new SkyStar(o.color))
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
    beams: 0,
    sunPower: 0,
    hemi: 0,
    stars: 0,
    aurora: 0,
    eclipse: 0,
    exposure: 1,
    half: 0,
    shang: 0,
    shen: 0,
  }
  /** 月亮現在的方向、顏色、光束多強（後製要用） */
  readonly moon = { dir: this.cur.moonDir, color: this.cur.moonColor, beams: 0 }
  private foe: Foe = 'colossus'
  private moods = MOODS
  private target = 0
  /** 天色變得特別快（1 是最快，自己退掉） */
  private rush = 0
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

    this.heaven = new Sky(renderer, quality, this.cur)
    this.sea = new CloudSea(renderer, this.cur)
    this.group.add(this.heaven.mesh, this.sea.mesh)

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

    const stone = this.own(aired(new MeshStandardMaterial({ color: 0x7d829c, roughness: 0.92, flatShading: true })))
    const darkStone = this.own(aired(new MeshStandardMaterial({ color: 0x4b4d63, roughness: 0.95, flatShading: true })))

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
    // 遠處的浮島：上面長著草、下面是一條一條往下垂的岩石，一半化在霧裡
    const crag = this.own(aired(new MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true })))
    const isles = ISLES.map(([seed, size, x, y, z]) => isle(seed, { low: 9, medium: 13, high: 18 }[quality]).scale(size, size * 0.9, size).translate(x, y, z))
    this.group.add(new Mesh(this.own(mergeGeometries(isles)), crag))
    for (const one of isles) one.dispose()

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
        ...AIR,
        ...SPILL,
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
    for (const mesh of [this.floor.mesh, this.grass, points, this.sea.mesh, belly]) mesh.layers.set(NO_MIRROR)

    this.group.add(...this.omens.map((o) => o.mesh))
    this.setPhase(1, true)
    this.bakeEnvironments()
  }

  private own<T extends { dispose(): void }>(thing: T): T {
    this.disposables.push(thing)
    return thing
  }

  /** 換一隻首領：天空換成牠的那一套顏色 */
  setFoe(foe: Foe) {
    if (foe === this.foe) return
    this.foe = foe
    this.moods = SKIES[foe]
    this.envIndex = -1
    this.bakeEnvironments()
  }

  /** 每個階段的天空各烘一張環境貼圖：金屬的反光、背光面的顏色都從這裡來 */
  private bakeEnvironments() {
    if (this.envs[this.foe]) return
    const envs: Texture[] = (this.envs[this.foe] = [])
    const phase = this.target + 1
    const pmrem = new PMREMGenerator(this.renderer)
    const scene = new Scene()
    scene.add(this.heaven.mesh)
    this.heaven.mesh.position.set(0, 0, 0)
    for (let i = 1; i <= this.moods.length; i++) {
      this.setPhase(i, true)
      this.heaven.update(0, 0, this.cur.aurora * 0.5, this.cur.eclipse, this.cur.half, 1)
      envs.push(pmrem.fromScene(scene, 0, 1, 200).texture)
    }
    this.group.add(this.heaven.mesh)
    pmrem.dispose()
    this.setPhase(phase, true)
    this.applyEnvironment()
  }

  private applyEnvironment() {
    const env = this.envs[this.foe]?.[this.target]
    if (this.envIndex === this.target || !env) return
    this.envIndex = this.target
    this.scene.environment = env
    this.scene.environmentIntensity = 0.5
  }

  /** 換階段吼的那一下：接下來一兩秒天色變得特別快 */
  surge() {
    this.rush = 1
  }

  /** 換階段（1～3，參商的 4 是同輝、5 是打贏之後天亮了）；`instant` 是馬上換好（開局、重新整理） */
  setPhase(phase: number, instant = false) {
    this.target = Math.min(this.moods.length, Math.max(1, phase)) - 1
    if (instant) this.blend(1)
  }

  /** 現在（要變成）哪一個階段的天色 */
  get phase(): number {
    return this.target + 1
  }

  private blend(k: number) {
    const m = this.moods[this.target]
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
    c.beams += (m.beams - c.beams) * k
    c.hemi += (m.hemi - c.hemi) * k
    c.stars += (m.stars - c.stars) * k
    c.aurora += (m.aurora - c.aurora) * k
    c.eclipse += (m.eclipse - c.eclipse) * k
    c.exposure += (m.exposure - c.exposure) * k
    c.half += ((m.half ?? 0) - c.half) * k
    c.shang += ((m.omens?.[0] ?? 0) - c.shang) * k
    c.shen += ((m.omens?.[1] ?? 0) - c.shen) * k
  }

  /**
   * `heroes` 是場上角色的位置（草會被推開）；`pulse` 是地上刻紋額外的亮度（boss 出招時閃一下）；
   * `dread` 是「蝕」詠唱到哪裡了（0～1，天色越來越暗）；`scale` 是粒子大小換算成像素的倍數；
   * `hush` 是大招把天色壓暗多少（0～1）：天空、雲海、霧、月亮的光束暗下來，場上的光只暗一點，火和閃電才跳得出來
   */
  update(dt: number, time: number, camera: Camera, heroes: { x: number; z: number }[], pulse: number, dread: number, scale: number, hush: number) {
    const c = this.cur
    this.rush = Math.max(0, this.rush - dt / 1.6)
    this.blend(1 - Math.exp(-dt * (0.9 + this.rush * 2.6)))
    if (Math.abs(c.eclipse - this.moods[this.target].eclipse) < 0.5) this.applyEnvironment()

    const lit = (1 - dread * 0.55) * (1 - hush * 0.22)
    const dim = (1 - dread * 0.55) * (1 - hush * 0.62)
    this.moon.beams = c.beams * (1 - hush * 0.75)
    this.sky.position.copy(camera.position)
    this.heaven.update(time, c.stars, c.aurora, c.eclipse, c.half, dim)
    this.omens.forEach((star, i) => {
      const { at, size, who } = OMENS[i]
      const k = (who ? c.shen : c.shang) * dim
      star.set(this.dir.set(...at).normalize().multiplyScalar(FAR).add(camera.position), k > 0.02 ? FAR * size * (0.55 + 0.45 * k) * 0.42 : 0, time + i)
      star.face(camera)
    })
    this.sea.update(time, c.half, dim)
    this.fog.color.copy(c.fog).multiplyScalar(dim)
    this.fog.density = AIR.uAirDensity.value = c.fogDensity
    AIR.uAirFog.value.copy(this.fog.color)
    AIR.uAirGlow.value.copy(c.moonColor).multiplyScalar(dim)
    AIR.uAirMoon.value.copy(c.moonDir)
    this.sun.position.copy(c.key).multiplyScalar(130)
    this.sun.color.copy(c.sun)
    this.sun.intensity = c.sunPower * lit
    this.hemi.color.copy(c.skyLight)
    this.hemi.groundColor.copy(c.groundLight)
    this.hemi.intensity = c.hemi * lit
    this.renderer.toneMappingExposure = c.exposure * (1 - dread * 0.18)

    const beat = 0.75 + 0.25 * Math.sin(time * 1.3)
    this.inlay.copy(c.glow).multiplyScalar(0.55 * beat + pulse * 1.6)
    if (dread > 0) this.inlay.lerp(this.foe === 'twins' ? this.tmp.setRGB(0.12, 0.1, 0.22) : this.tmp.setRGB(2.2, 0.15, 0.2), dread * 0.8)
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
    this.light.copy(c.skyLight).multiplyScalar(0.6 * c.hemi).add(this.tmp.copy(c.sun).multiplyScalar(0.11 * c.sunPower)).multiplyScalar(lit)
    this.shine.copy(c.sun).multiplyScalar(0.3 * c.sunPower * lit)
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

  /** 天空（跟著鏡頭走） */
  get sky(): Mesh {
    return this.heaven.mesh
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
    for (const set of Object.values(this.envs)) for (const env of set) env.dispose()
    for (const o of this.omens) o.dispose()
    this.floor.dispose()
    this.mirror?.dispose()
    this.maps.dispose()
    this.sun.shadow.map?.dispose()
    this.heaven.dispose()
    this.sea.dispose()
    for (const m of [this.grassMaterial, this.moteMaterial] as Material[]) m.dispose()
    this.scene.environment = null
    this.scene.fog = null
    this.group.removeFromParent()
  }
}
