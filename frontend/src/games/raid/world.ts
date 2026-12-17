// 場景：雲海上的一座浮空祭壇。天空（星星、月亮、極光、日蝕）、雲海、浮島、刻著星圖的石板地、會被風吹和被踩倒的草、
// 四周的石柱和拱門、飄在遠處的石碑。三個階段各有一套顏色（黃昏 → 星夜 → 蝕），換階段時慢慢轉過去。
import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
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
  SRGBColorSpace,
  TorusGeometry,
  Vector2,
  Vector3,
  BoxGeometry,
  type Camera,
  type Material,
  type Texture,
  type WebGLRenderer,
} from 'three'
import { ARENA, type Quality } from './spec'

/** 浮島的半徑（走得到的是 `ARENA`，外面一圈是草和石柱） */
export const ISLAND = 55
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
/** 地面預告貼圖涵蓋的範圍（公尺，正方形，中心在原點） */
export const TELE_SPAN = 116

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

/**
 * 預告疊在地上的光：再亮也只亮到一個程度、顏色留著。
 * 色調映射會把太亮的顏色洗成白的，命中那一下整片地板就泛白了
 */
const TELE_TONE = /* glsl */ `
  vec3 teleTone( vec3 t ) {
    float over = max( max( t.r, max( t.g, t.b ) ) - 1.0, 0.0 );
    return t * ( 1.0 + over / ( 1.0 + over * 3.0 ) ) / ( 1.0 + over );
  }
`

const grassVertex = /* glsl */ `
  attribute vec4 aOffset;
  attribute vec4 aParam;
  uniform float uTime;
  uniform vec3 uHeroes[ 4 ];
  uniform sampler2D uTele;
  uniform float uTeleSpan;
  varying float vY;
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
  }
`
const grassFragment = /* glsl */ `
  uniform vec3 uBase;
  uniform vec3 uTip;
  uniform vec3 uLight;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  varying float vY;
  varying float vShade;
  varying float vFlower;
  varying float vHue;
  varying vec3 vTele;
  varying float vDepth;
  void main() {
    vec3 col = mix( uBase, uTip, vY * vY ) * vShade * uLight;
    vec3 petal = vHue < 0.34 ? vec3( 0.75, 0.92, 1.0 ) : vHue < 0.67 ? vec3( 1.0, 0.55, 0.85 ) : vec3( 1.0, 0.86, 0.45 );
    col = mix( col, petal * 2.1, vFlower );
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
    vTwinkle = 0.45 + 0.55 * sin( uTime * ( 1.0 + aSeed.x * 2.0 ) + aSeed.z * 30.0 );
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
    sunPower: 2.9,
    moonDir: [-0.42, 0.22, -0.88],
    moonColor: 0xffd2a0,
    skyLight: 0xa3a9ff,
    groundLight: 0x5a3c48,
    hemi: 1.15,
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
    sunPower: 2.4,
    moonDir: [0.36, 0.5, -0.79],
    moonColor: 0xdfeaff,
    skyLight: 0x6f8cff,
    groundLight: 0x1b2242,
    hemi: 1.25,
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
    sun: 0xff8663,
    sunPower: 2.3,
    moonDir: [0.0, 0.6, -0.8],
    moonColor: 0xff9c68,
    skyLight: 0xc0567a,
    groundLight: 0x220c18,
    hemi: 1.2,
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

function hash2(x: number, z: number): number {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453
  return s - Math.floor(s)
}

function noise2(x: number, z: number): number {
  const ix = Math.floor(x)
  const iz = Math.floor(z)
  const fx = x - ix
  const fz = z - iz
  const ux = fx * fx * (3 - 2 * fx)
  const uz = fz * fz * (3 - 2 * fz)
  const a = hash2(ix, iz)
  const b = hash2(ix + 1, iz)
  const c = hash2(ix, iz + 1)
  const d = hash2(ix + 1, iz + 1)
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz
}

const smooth = (lo: number, hi: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo)))
  return t * t * (3 - 2 * t)
}

/** 草地從多遠開始：打鬥主要在裡面的石板地，草太靠裡面會擋住腳下的預告 */
const MEADOW = 38

/** 這個位置長不長草（0～1）：外面一圈的草地，四個方向留石板路 */
export function meadow(x: number, z: number): number {
  const r = Math.hypot(x, z)
  if (r < MEADOW || r > ISLAND - 0.3) return 0
  const edge = smooth(MEADOW, MEADOW + 4, r + (noise2(x * 0.3, z * 0.3) - 0.5) * 4) * (1 - smooth(ISLAND - 1.4, ISLAND - 0.3, r))
  const a = Math.atan2(x, z)
  let path = Infinity
  for (let k = 0; k < 4; k++) {
    let d = a - (k * Math.PI) / 2
    d = Math.atan2(Math.sin(d), Math.cos(d))
    path = Math.min(path, Math.abs(d) * r)
  }
  const patches = smooth(0.22, 0.5, noise2(x * 0.16 + 9.1, z * 0.16 - 4.3))
  return edge * smooth(1.5, 2.9, path) * (0.3 + 0.7 * patches)
}

/** 石板地的顏色和發光的刻紋 */
function floorTextures(size: number): { map: CanvasTexture; glow: CanvasTexture } {
  const span = ISLAND * 2 + 2
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')!
  const image = g.createImageData(size, size)
  const data = image.data
  const ring = 3.2
  for (let py = 0; py < size; py++) {
    const z = (py / size - 0.5) * span
    for (let px = 0; px < size; px++) {
      const x = (px / size - 0.5) * span
      const r = Math.hypot(x, z)
      const i = Math.floor(r / ring)
      const count = Math.max(6, Math.round((Math.PI * 2 * (i + 0.5) * ring) / 3.6))
      const turn = (Math.atan2(x, z) / (Math.PI * 2) + 0.5 + i * 0.37) % 1
      const j = Math.floor(turn * count)
      const inRing = r - i * ring
      const inTile = (turn * count - j) * ((Math.PI * 2 * r) / count)
      const tileWidth = (Math.PI * 2 * r) / count
      const groove = Math.min(inRing, ring - inRing, inTile, tileWidth - inTile)
      const tone = 0.78 + hash2(i * 7.3 + 1.7, j * 3.1 + i) * 0.3
      const fine = (hash2(px * 1.31, py * 1.73) - 0.5) * 0.09 + (noise2(x * 1.7, z * 1.7) - 0.5) * 0.16
      let k = (tone + fine) * (groove < 0.07 ? 0.5 : groove < 0.14 ? 0.82 : 1)
      // 靠近中心（boss 的基座附近）的石板比較深
      k *= 0.72 + 0.28 * smooth(7, 15, r)
      let cr = 0.47 * k
      let cg = 0.49 * k
      let cb = 0.6 * k
      const m = meadow(x, z)
      if (m > 0) {
        const t = smooth(0.12, 0.5, m + (hash2(px * 0.71, py * 0.53) - 0.5) * 0.3)
        const soil = 0.8 + fine * 2
        cr += (0.13 * soil - cr) * t
        cg += (0.25 * soil - cg) * t
        cb += (0.16 * soil - cb) * t
      }
      const o = (py * size + px) * 4
      data[o] = Math.min(255, cr * 255)
      data[o + 1] = Math.min(255, cg * 255)
      data[o + 2] = Math.min(255, cb * 255)
      data[o + 3] = 255
    }
  }
  g.putImageData(image, 0, 0)
  const map = new CanvasTexture(canvas)
  map.colorSpace = SRGBColorSpace
  map.anisotropy = 8

  // 發光的刻紋：同心圓、刻度、星座連線、符文
  const gc = document.createElement('canvas')
  gc.width = gc.height = size
  const e = gc.getContext('2d')!
  const s = size / span
  e.fillStyle = '#000'
  e.fillRect(0, 0, size, size)
  e.translate(size / 2, size / 2)
  e.strokeStyle = '#fff'
  e.fillStyle = '#fff'
  e.lineCap = 'round'
  const circle = (r: number, w: number, alpha = 1, dash?: number[]) => {
    e.globalAlpha = alpha
    e.lineWidth = Math.max(1, w * s)
    e.setLineDash(dash ? dash.map((d) => d * s) : [])
    e.beginPath()
    e.arc(0, 0, r * s, 0, Math.PI * 2)
    e.stroke()
    e.setLineDash([])
  }
  const line = (r0: number, r1: number, a: number, w: number, alpha = 1) => {
    e.globalAlpha = alpha
    e.lineWidth = Math.max(1, w * s)
    e.beginPath()
    e.moveTo(Math.sin(a) * r0 * s, Math.cos(a) * r0 * s)
    e.lineTo(Math.sin(a) * r1 * s, Math.cos(a) * r1 * s)
    e.stroke()
  }
  circle(9.3, 0.22, 1)
  circle(10.1, 0.06, 0.7)
  circle(14, 0.08, 0.6, [1.1, 0.7])
  circle(20, 0.14, 0.9)
  circle(20.7, 0.05, 0.6)
  circle(25.6, 0.07, 0.55, [1.1, 0.7])
  circle(31.4, 0.16, 0.9)
  circle(36.4, 0.05, 0.55)
  circle(ARENA, 0.26, 1)
  circle(ARENA + 0.7, 0.07, 0.7)
  for (let k = 0; k < 72; k++) {
    const a = (k / 72) * Math.PI * 2
    const long = k % 6 === 0
    line(31.4, long ? 32.8 : 32, a, long ? 0.12 : 0.06, long ? 1 : 0.6)
    line(ARENA - (long ? 1.2 : 0.5), ARENA, a, long ? 0.12 : 0.06, long ? 0.9 : 0.5)
  }
  for (let k = 0; k < 12; k++) line(10.1, 20, (k / 12) * Math.PI * 2, 0.07, 0.55)
  for (let k = 0; k < 12; k++) line(20.7, 31.4, ((k + 0.5) / 12) * Math.PI * 2, 0.06, 0.45)
  // 星座：幾顆星連成線
  let seed = 7
  const rnd = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  for (let k = 0; k < 12; k++) {
    const a0 = ((k + 0.5) / 12) * Math.PI * 2
    const stars: [number, number][] = []
    const n = 3 + Math.floor(rnd() * 3)
    for (let i = 0; i < n; i++) {
      const a = a0 + (rnd() - 0.5) * 0.36
      const r = 15.2 + rnd() * 3.8
      stars.push([Math.sin(a) * r * s, Math.cos(a) * r * s])
    }
    e.globalAlpha = 0.5
    e.lineWidth = Math.max(1, 0.05 * s)
    e.beginPath()
    stars.forEach(([x, y], i) => (i ? e.lineTo(x, y) : e.moveTo(x, y)))
    e.stroke()
    e.globalAlpha = 1
    for (const [x, y] of stars) {
      e.beginPath()
      e.arc(x, y, (0.1 + rnd() * 0.12) * s, 0, Math.PI * 2)
      e.fill()
    }
  }
  // 符文：兩圈小小的筆畫（裡面 24 個、外面 36 個）
  for (let k = 0; k < 60; k++) {
    const outer = k >= 24
    const a = outer ? ((k - 24 + 0.5) / 36) * Math.PI * 2 : ((k + 0.5) / 24) * Math.PI * 2
    e.save()
    e.rotate(-a)
    e.translate(0, (outer ? 34.2 : 23.4) * s)
    e.globalAlpha = 0.75
    e.lineWidth = Math.max(1, 0.09 * s)
    e.beginPath()
    const strokes = 2 + Math.floor(rnd() * 3)
    for (let i = 0; i < strokes; i++) {
      e.moveTo((rnd() - 0.5) * 1.1 * s, (rnd() - 0.5) * 1.5 * s)
      e.lineTo((rnd() - 0.5) * 1.1 * s, (rnd() - 0.5) * 1.5 * s)
    }
    e.stroke()
    e.restore()
  }
  const glow = new CanvasTexture(gc)
  glow.anisotropy = 8
  return { map, glow }
}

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
  private readonly floorMaterial: MeshStandardMaterial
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
  private readonly sunDir = new Vector3()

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
    shadow.mapSize.set(quality === 'high' ? 2048 : 1024, quality === 'high' ? 2048 : 1024)
    shadow.camera.left = shadow.camera.bottom = -61
    shadow.camera.right = shadow.camera.top = 61
    shadow.camera.near = 20
    shadow.camera.far = 260
    shadow.bias = -0.0006
    shadow.normalBias = 0.06
    this.group.add(this.hemi, this.sun, this.sun.target)

    // 地面
    const textures = floorTextures(quality === 'high' ? 2048 : 1024)
    this.disposables.push(textures.map, textures.glow)
    this.floorMaterial = new MeshStandardMaterial({
      map: textures.map,
      emissiveMap: textures.glow,
      emissive: new Color(1, 1, 1),
      roughness: 0.86,
      metalness: 0.05,
    })
    this.floorMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.uTele = { value: tele }
      shader.uniforms.uTeleSpan = { value: TELE_SPAN }
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vTeleUv;\nuniform float uTeleSpan;')
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvec4 teleWorld = modelMatrix * vec4( transformed, 1.0 );\nvTeleUv = vec2( teleWorld.x / uTeleSpan + 0.5, 0.5 - teleWorld.z / uTeleSpan );',
        )
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec2 vTeleUv;\nuniform sampler2D uTele;\n${TELE_TONE}`)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += teleTone( texture2D( uTele, vTeleUv ).rgb );')
    }
    const floorGeometry = this.own(new CircleGeometry(ISLAND, 128))
    // 貼圖涵蓋的範圍比浮島大一點點（邊緣不會取到貼圖外面）
    const uv = floorGeometry.getAttribute('uv')
    const k = (ISLAND * 2) / (ISLAND * 2 + 2)
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) - 0.5) * k + 0.5, (uv.getY(i) - 0.5) * k + 0.5)
    const floor = new Mesh(floorGeometry, this.floorMaterial)
    floor.rotation.x = -Math.PI / 2
    floor.receiveShadow = true
    this.group.add(floor)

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
    this.group.add(new Mesh(under, darkStone))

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
    this.scene.environmentIntensity = 0.75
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
    c.moonDir.lerp(this.sunDir.set(...m.moonDir).normalize(), k).normalize()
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
    // 照明的方向：月亮的方位，但拉高一點，角色才不會整個背光
    this.sunDir.set(c.moonDir.x * 0.55, Math.max(0.72, c.moonDir.y), c.moonDir.z * 0.42).normalize()
    this.sun.position.copy(this.sunDir).multiplyScalar(130)
    this.sun.color.copy(c.sun)
    this.sun.intensity = c.sunPower * dim
    this.hemi.color.copy(c.skyLight)
    this.hemi.groundColor.copy(c.groundLight)
    this.hemi.intensity = c.hemi * dim
    this.renderer.toneMappingExposure = c.exposure * (1 - dread * 0.18)

    const beat = 0.75 + 0.25 * Math.sin(time * 1.3)
    this.floorMaterial.emissive.copy(c.glow).multiplyScalar(0.55 * beat + pulse * 1.6)
    if (dread > 0) this.floorMaterial.emissive.lerp(this.tmp.setRGB(2.2, 0.15, 0.2), dread * 0.8)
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
    this.light.copy(c.skyLight).multiplyScalar(0.55 * c.hemi).add(this.tmp.copy(c.sun).multiplyScalar(0.3 * c.sunPower)).multiplyScalar(dim)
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
    for (const m of [this.skyMaterial, this.cloudMaterial, this.floorMaterial, this.grassMaterial, this.moteMaterial] as Material[]) m.dispose()
    this.scene.environment = null
    this.scene.fog = null
    this.group.removeFromParent()
  }
}
