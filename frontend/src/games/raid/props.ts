// 技能裡看得到形狀的東西的材質和動法：冰（冰晶、冰槍、冰劍）、法器（聖槍、盾徽、光翼、雷鼓、金剛杵）、
// 燒紅的隕石、火龍、蓮花、六角格子的罩子。形狀是 `magic/props.bin`（`scripts/raid-magic/props.py`），罩子是這裡算的。
//
// 共同的畫法：每個面一個深淺（看得出切面）、稜線一條細細的亮邊（`edge`）、輪廓一圈光，貼著鏡頭的用網點淡掉。
import {
  AddEquation,
  BufferAttribute,
  BufferGeometry,
  Color,
  CustomBlending,
  DoubleSide,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderMaterial,
  Sphere,
  Vector3,
  type ShaderMaterialParameters,
} from 'three'
import { noiseMap } from './fx'
import { theMagic } from './magic'
import type { Palette } from './vfx'

const SUN = 'vec3( 0.337, 0.771, 0.54 )'

/** 火的顏色：`h` 從 0（最外緣、快熄了）到 1（最燙的芯），中間連續地從暗紅、橘到黃白 */
export const BLAZE = /* glsl */ `
  vec3 blaze( float h, vec3 hot, vec3 mid ) {
    // 最外緣：同一個顏色再深、再濃一點
    vec3 deep = mid * mid / max( max( mid.r, mid.g ), max( mid.b, 0.001 ) ) * 0.42;
    vec3 c = mix( deep, mid, smoothstep( 0.0, 0.36, h ) );
    c = mix( c, hot * 0.38 + mid * 0.64, smoothstep( 0.32, 0.76, h ) );
    return mix( c, hot, smoothstep( 0.74, 1.25, h ) );
  }
`

const propVertex = /* glsl */ `
  attribute float along;
  attribute vec4 look;
  attribute vec4 edge;
  varying vec3 vWorld;
  varying vec3 vN;
  varying vec3 vP;
  varying vec3 vLook;
  varying vec3 vEdge;
  varying vec3 vTint;
  varying float vAlong;
  varying float vDepth;
  void main() {
    mat4 m = modelMatrix;
    vTint = vec3( 1.0 );
    #ifdef USE_INSTANCING
      m = m * instanceMatrix;
      #ifdef USE_INSTANCING_COLOR
        vTint = instanceColor;
      #endif
    #endif
    vec4 w = m * vec4( position, 1.0 );
    vWorld = w.xyz;
    // 花紋照公尺算（拉長的水晶上的裂紋才不會也被拉長）；同時長出來的一叢，每一根的花紋不一樣
    vP = position * vec3( length( m[ 0 ].xyz ), length( m[ 1 ].xyz ), length( m[ 2 ].xyz ) );
    #ifdef USE_INSTANCING
      vP += fract( m[ 3 ].xyz * vec3( 0.731, 0.377, 0.519 ) ) * 9.0;
    #endif
    vN = mat3( m ) * normal;
    vLook = look.xyz;
    vEdge = edge.xyz;
    vAlong = along;
    vec4 mv = viewMatrix * w;
    vDepth = length( mv.xyz );
    gl_Position = projectionMatrix * mv;
  }
`
const PARS = /* glsl */ `
  uniform sampler2D uNoise;
  uniform float uTime;
  varying vec3 vWorld;
  varying vec3 vN;
  varying vec3 vP;
  varying vec3 vLook;
  varying vec3 vEdge;
  varying vec3 vTint;
  varying float vAlong;
  varying float vDepth;
  float dither() {
    return fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
  }
  // 稜線：離最近的一條稜邊幾個像素。面太小（很遠）的時候收掉，不然整個都是亮的
  float ridge( float wide ) {
    vec3 w = fwidth( vEdge );
    vec3 d = vEdge / max( w, vec3( 1e-5 ) );
    float near = min( d.x, min( d.y, d.z ) );
    return ( 1.0 - smoothstep( wide * 0.35, wide, near ) ) * clamp( 1.15 - 3.2 * max( w.x, max( w.y, w.z ) ), 0.0, 1.0 );
  }
`

const iceFragment = /* glsl */ `
  uniform vec3 uDeep;
  uniform vec3 uTint;
  uniform vec3 uRim;
  uniform vec2 uNear;
  uniform float uFrost;
  uniform float uGlow;
  uniform float uShow;
  uniform float uDim;
  ${PARS}
  void main() {
    float dots = dither();
    // 貼著鏡頭的用網點淡掉：不然隊友的冰結界一長出來，整個畫面被一面藍牆擋住
    float keep = smoothstep( uNear.x, uNear.y, vDepth );
    keep *= keep;
    if ( keep < dots ) discard;
    // 從尖端往後長出來；正在長的那一圈特別亮
    float front = 1.0 - uShow * 1.04;
    if ( vAlong < front + dots * 0.02 ) discard;
    vec3 v = normalize( cameraPosition - vWorld );
    vec3 n = normalize( cross( dFdx( vWorld ), dFdy( vWorld ) ) );
    if ( dot( n, v ) < 0.0 ) n = -n;
    float nv = dot( n, v );
    float facet = 0.5 + 0.5 * dot( n, ${SUN} );
    // 光折進去之後看到的裡面：兩層不同深度的東西，鏡頭一動就會錯開
    vec3 into = refract( -v, n, 0.75 );
    vec3 q = vP + into * 0.35;
    vec3 far = vP + into * 1.4;
    float crack = abs( texture2D( uNoise, vec2( q.x + q.z * 0.83, q.y * 0.55 - q.z * 0.31 ) * 0.36 ).r - 0.5 );
    float cloud = texture2D( uNoise, vec2( far.x - far.z * 0.7, far.y * 0.6 + far.z * 0.4 ) * 0.13 ).g;
    float vein = smoothstep( 0.05, 0.0, crack ) * smoothstep( 0.4, 0.62, cloud );
    float deep = smoothstep( 0.25, 0.8, cloud + into.y * 0.22 );
    vec3 col = mix( uDeep, uTint, clamp( facet * facet * 0.72 + deep * 0.42 - 0.08, 0.0, 1.0 ) );
    col *= 0.5 + 0.62 * vAlong;
    col += uTint * vein * 0.75;
    // 根部結一層霜
    float frost = smoothstep( 0.42, 0.04, vAlong + ( cloud - 0.5 ) * 0.5 ) * uFrost;
    col = mix( col, uRim * ( 0.2 + 0.34 * facet ), frost * 0.72 );
    vec3 r = reflect( -v, n );
    float glint = pow( max( dot( r, ${SUN} ), 0.0 ), 36.0 ) * 1.5 + pow( max( dot( r, vec3( -0.62, 0.25, -0.743 ) ), 0.0 ), 14.0 ) * 0.32;
    col += uRim * ( pow( 1.0 - nv, 3.0 ) * 0.5 + ridge( 1.7 ) * 0.42 + glint + pow( vAlong, 8.0 ) * 0.22 + vLook.z * uGlow );
    col += uRim * smoothstep( 0.07, 0.0, vAlong - front ) * step( uShow, 0.985 );
    gl_FragColor = vec4( col * vTint * uDim * ( 0.55 + 0.45 * keep ), 1.0 );
  }
`

export type IceOptions = {
  /** 離鏡頭幾公尺以內整個淡掉、幾公尺以外照原樣 */
  near?: [number, number]
  /** 根部的霜有多厚 */
  frost?: number
  /** 裡面那道光（冰劍的血槽、護手的寶石）多亮 */
  glow?: number
  bright?: number
}

/** 冰。`uShow` 0～1 是從尖端往後長出來多少 */
export function iceMaterial(o: IceOptions = {}): ShaderMaterial {
  const k = o.bright ?? 1
  return new ShaderMaterial({
    vertexShader: propVertex,
    fragmentShader: iceFragment,
    uniforms: {
      uNoise: { value: noiseMap() },
      uTime: { value: 0 },
      uDeep: { value: new Color(0x0a3cb8).multiplyScalar(0.62 * k) },
      uTint: { value: new Color(0x2aa8ff).multiplyScalar(1.22 * k) },
      uRim: { value: new Color(0xb8eeff).multiplyScalar(1.5 * k) },
      uNear: { value: { x: o.near?.[0] ?? 2, y: o.near?.[1] ?? 9 } },
      uFrost: { value: o.frost ?? 1 },
      uGlow: { value: o.glow ?? 0 },
      uShow: { value: 1 },
      uDim: { value: 1 },
    },
    side: DoubleSide,
  })
}

const relicFragment = /* glsl */ `
  uniform vec3 uHot;
  uniform vec3 uMid;
  uniform vec3 uDeep;
  uniform vec3 uParts[ 5 ];
  uniform float uMetal[ 5 ];
  uniform float uShow;
  uniform float uPower;
  uniform vec2 uNear;
  ${PARS}
  void main() {
    float dots = dither();
    float near = smoothstep( uNear.x, uNear.y, vDepth );
    if ( near < dots ) discard;
    float front = 1.0 - uShow * 1.02;
    if ( vAlong < front + dots * 0.02 ) discard;
    int part = int( vLook.y * 4.0 + 0.5 );
    vec3 v = normalize( cameraPosition - vWorld );
    vec3 n = normalize( gl_FrontFacing ? vN : -vN );
    float nv = clamp( dot( n, v ), 0.0, 1.0 );
    float light = 0.5 + 0.5 * dot( n, ${SUN} );
    float tone = mix( 0.4, 1.0, smoothstep( 0.4, 0.62, light ) ) * mix( 0.4, 1.0, vLook.x );
    // 底色壓暗一點：不然整件都超過會泛光的亮度，遠看只剩一團白
    vec3 base = uParts[ part ] * 0.6;
    vec3 col = mix( uDeep * 0.3, base, tone );
    // 金屬：反光是一條一條的（假的天空：上亮下暗、地平線一道最亮）
    vec3 r = reflect( -v, n );
    float sky = smoothstep( -0.15, 0.1, r.y ) * ( 1.0 - 0.55 * smoothstep( 0.1, 0.7, r.y ) ) + smoothstep( 0.82, 0.95, r.y );
    col = mix( col, base * ( 0.32 + 1.35 * sky ) * mix( 0.45, 1.0, vLook.x ), uMetal[ part ] );
    // 裡面有能量在流
    float flow = texture2D( uNoise, vec2( vAlong * 2.6 - uTime * 0.9, vP.x * 0.13 + vP.y * 0.09 ) ).r;
    float lit = vLook.z * uPower * 0.55;
    col += mix( uMid, uHot, clamp( lit * 0.75 + flow * 0.35, 0.0, 1.0 ) ) * lit * ( 0.55 + 0.75 * smoothstep( 0.35, 0.7, flow ) );
    if ( part == 4 ) col = mix( uMid, uHot, 0.35 + 0.65 * nv ) * ( 0.35 + 0.95 * uPower );
    col += mix( uMid, uHot, 0.3 ) * ( pow( 1.0 - nv, 3.0 ) * 0.42 + ridge( 1.4 ) * 0.2 ) * ( 0.3 + 0.7 * uPower );
    col += uHot * smoothstep( 0.06, 0.0, vAlong - front ) * step( uShow, 0.985 );
    gl_FragColor = vec4( col * vTint * ( 0.45 + 0.55 * near ), 1.0 );
  }
`

/** 一種法器：各個零件（`look` 的第二格）的底色、多像金屬 */
type Relic = { parts: number[]; metal: number[] }
/** 聖槍、盾徽、光翼：象牙白、白金、羽毛、金、光 */
const HOLY: Relic = { parts: [0xd8c8a0, 0xf4dc9c, 0xfff0cc, 0xffb030, 0xffffff], metal: [0.35, 0.65, 0, 0.8, 0] }
/** 雷鼓、金剛杵：鼓皮、黑漆、蓮瓣、金、光 */
const THUNDER: Relic = { parts: [0x4a2ca8, 0x2a1a62, 0x8a52ff, 0xffc456, 0xffffff], metal: [0, 0.55, 0.2, 0.85, 0] }

export function relicMaterial(kind: 'holy' | 'thunder', pal: Palette, near: [number, number] = [2.5, 9]): ShaderMaterial {
  const r = kind === 'holy' ? HOLY : THUNDER
  return new ShaderMaterial({
    vertexShader: propVertex,
    fragmentShader: relicFragment,
    uniforms: {
      uNoise: { value: noiseMap() },
      uTime: { value: 0 },
      uHot: { value: pal.hot.clone() },
      uMid: { value: pal.mid.clone() },
      uDeep: { value: pal.dark.clone() },
      uParts: { value: r.parts.map((c) => new Color(c)) },
      uMetal: { value: r.metal },
      uShow: { value: 1 },
      uPower: { value: 1 },
      uNear: { value: { x: near[0], y: near[1] } },
    },
    side: DoubleSide,
  })
}

const magmaFragment = /* glsl */ `
  uniform vec3 uHot;
  uniform vec3 uMid;
  uniform float uHeat;
  uniform vec3 uHeading;
  ${PARS}
  void main() {
    float near = smoothstep( 1.0, 5.0, vDepth );
    if ( near < dither() ) discard;
    vec3 v = normalize( cameraPosition - vWorld );
    vec3 n = normalize( cross( dFdx( vWorld ), dFdy( vWorld ) ) );
    if ( dot( n, v ) < 0.0 ) n = -n;
    float grain = texture2D( uNoise, vP.xy * 0.21 + vP.z * 0.17 ).r;
    float fine = texture2D( uNoise, vP.zy * 0.55 + vP.x * 0.4 ).b;
    float light = 0.5 + 0.5 * dot( n, ${SUN} );
    vec3 rock = vec3( 0.075, 0.058, 0.062 ) * ( 0.45 + 1.5 * smoothstep( 0.35, 0.75, light ) ) * ( 0.6 + 0.8 * grain ) * mix( 0.5, 1.0, vLook.x );
    // 裂縫裡是岩漿；迎著風的那一面整個被燒紅
    float push = smoothstep( 0.1, 0.95, dot( n, uHeading ) );
    float heat = vLook.z * 1.1 + push * 0.3 + ( fine - 0.5 ) * 0.4 + ( grain - 0.5 ) * 0.3;
    heat *= uHeat;
    vec3 deep = uMid * uMid * 0.5;
    vec3 glow = mix( deep, uMid, smoothstep( 0.2, 0.5, heat ) );
    glow = mix( glow, uHot, smoothstep( 0.55, 1.05, heat ) );
    vec3 col = rock + glow * smoothstep( 0.16, 0.5, heat ) * ( 0.85 + 0.15 * sin( uTime * 9.0 + grain * 20.0 ) );
    col += uMid * pow( 1.0 - clamp( dot( n, v ), 0.0, 1.0 ), 2.5 ) * 0.75 + uHot * ridge( 1.5 ) * 0.12 * ( 0.4 + push );
    gl_FragColor = vec4( col, 1.0 );
  }
`

/** 燒紅的隕石：`uHeading` 是飛的方向（那一面燒得最紅） */
export function magmaMaterial(pal: Palette, heading: Vector3): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: propVertex,
    fragmentShader: magmaFragment,
    uniforms: {
      uNoise: { value: noiseMap() },
      uTime: { value: 0 },
      uHot: { value: pal.hot.clone() },
      uMid: { value: pal.mid.clone() },
      uHeat: { value: 1 },
      uHeading: { value: heading.clone().normalize() },
    },
  })
}

export const LAYER: ShaderMaterialParameters = { blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor, transparent: true, depthWrite: false, side: DoubleSide }

// ───────────────────────── 迎風的火焰罩 ─────────────────────────

/** 彗星的形狀：圓圓的頭朝 +z（z=1），身體半徑 1，往後收到 z=-4.6。`along` 是頭 0 → 尾 1 */
let comet: BufferGeometry | null = null
function cometShape(): BufferGeometry {
  if (comet) return comet
  const rows = 26
  const cols = 28
  const position: number[] = []
  const normal: number[] = []
  const along: number[] = []
  const index: number[] = []
  const at = (t: number): [number, number] => {
    // 頭是半顆球（前 30%），後面越來越細
    if (t < 0.3) {
      const a = (t / 0.3) * Math.PI * 0.5
      return [Math.sin(a), Math.cos(a)]
    }
    const k = (t - 0.3) / 0.7
    return [(1 - k) ** 0.72 * (1 + 0.32 * k), -4.6 * k ** 1.15]
  }
  for (let i = 0; i <= rows; i++) {
    const t = i / rows
    const [r, z] = at(t)
    const [r0, z0] = at(Math.max(0, t - 0.01))
    const [r1, z1] = at(Math.min(1, t + 0.01))
    const len = Math.hypot(r1 - r0, z1 - z0) || 1
    for (let j = 0; j <= cols; j++) {
      const a = (j / cols) * Math.PI * 2
      position.push(Math.cos(a) * r, Math.sin(a) * r, z)
      normal.push((Math.cos(a) * (z0 - z1)) / len, (Math.sin(a) * (z0 - z1)) / len, (r1 - r0) / len)
      along.push(t)
      if (i < rows && j < cols) {
        const n = i * (cols + 1) + j
        index.push(n, n + cols + 1, n + 1, n + 1, n + cols + 1, n + cols + 2)
      }
    }
  }
  const g = (comet = new BufferGeometry())
  g.setAttribute('position', new BufferAttribute(new Float32Array(position), 3))
  g.setAttribute('normal', new BufferAttribute(new Float32Array(normal), 3))
  g.setAttribute('along', new BufferAttribute(new Float32Array(along), 1))
  g.setIndex(index)
  g.boundingSphere = new Sphere(new Vector3(0, 0, -1.8), 3)
  return g
}
const cometVertex = /* glsl */ `
  attribute float along;
  uniform float uTime;
  uniform float uSeed;
  varying float vAlong;
  varying float vAng;
  varying vec3 vN;
  varying vec3 vV;
  varying float vDepth;
  void main() {
    vAlong = along;
    vAng = atan( position.y, position.x ) * 0.159155;
    vec3 p = position;
    // 尾巴被風吹得鼓一下、縮一下，左右甩
    float t = uTime * 21.0 + uSeed * 40.0;
    p.xy *= 1.0 + along * 0.2 * sin( t - along * 11.0 );
    p.x += along * along * 0.3 * sin( t * 0.63 - along * 5.0 );
    p.y += along * along * 0.3 * cos( t * 0.51 - along * 4.0 );
    vec4 mv = modelViewMatrix * vec4( p, 1.0 );
    vN = normalize( normalMatrix * normal );
    vV = normalize( -mv.xyz );
    vDepth = length( mv.xyz );
    gl_Position = projectionMatrix * mv;
  }
`
const cometFragment = /* glsl */ `
  uniform sampler2D uNoise;
  uniform vec3 uHot;
  uniform vec3 uMid;
  uniform float uTime;
  uniform float uSeed;
  uniform float uHeat;
  uniform float uHollow;
  uniform float uRag;
  uniform float uOcclude;
  uniform float uAlpha;
  uniform vec2 uNear;
  varying float vAlong;
  varying float vAng;
  varying vec3 vN;
  varying vec3 vV;
  varying float vDepth;
  ${BLAZE}
  void main() {
    // 火往後流，邊緣被咬成一條一條；越到後面咬得越深
    float wide = texture2D( uNoise, vec2( vAng * 2.0 + uSeed, vAlong * 0.75 - uTime * 1.5 + uSeed ) ).r;
    float lick = texture2D( uNoise, vec2( vAng * 3.0 - uSeed, vAlong * 0.42 - uTime * 2.3 ) ).g;
    float fine = texture2D( uNoise, vec2( vAng * 6.0 + 0.4, vAlong * 1.5 - uTime * 3.7 ) ).b;
    float nv = abs( dot( normalize( vN ), normalize( vV ) ) );
    float heat = uHeat - vAlong * 1.15 - ( lick - 0.36 ) * ( uRag + 1.5 * vAlong ) - ( wide - 0.5 ) * ( 0.38 + uRag * 0.5 ) - ( fine - 0.5 ) * 0.3;
    // 最前面那一塊只有薄薄一層：石頭要看得到，火從兩側往後竄
    float nose = mix( 1.0, smoothstep( 0.02, 0.3, vAlong ), clamp( uRag - 0.35, 0.0, 1.0 ) * 0.85 );
    float body = smoothstep( 0.0, 0.16, heat );
    // 空心的那一種（包在槍尖外面的）：正對鏡頭的地方透，只看到邊
    float shell = mix( smoothstep( 0.0, 0.35, nv ), pow( 1.0 - nv, 1.6 ) * 1.25, uHollow );
    vec3 col = blaze( heat * 1.1 - 0.05 + ( fine - 0.5 ) * 0.3, uHot, uMid );
    float a = body * shell * nose * uAlpha * smoothstep( uNear.x, uNear.y, vDepth );
    gl_FragColor = vec4( col * a, a * uOcclude );
  }
`

/**
 * 包在往前衝的東西外面的一層火（隕石、火彗星、槍尖前面被推開的光）。頭朝 +z、半徑 1，用的人自己縮放。
 * `hollow` 1 是只看得到邊的一層殼，0 是實心的火；`heat` 越高燒得越滿、尾巴越長；`rag` 越大火越碎（0.35 是光滑的一層）
 */
export function cometMaterial(pal: Palette, o: { heat?: number; hollow?: number; rag?: number; occlude?: number; alpha?: number; near?: [number, number] } = {}): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: cometVertex,
    fragmentShader: cometFragment,
    uniforms: {
      uNoise: { value: noiseMap() },
      uTime: { value: 0 },
      uSeed: { value: Math.random() },
      uHot: { value: pal.hot.clone() },
      uMid: { value: pal.mid.clone() },
      uHeat: { value: o.heat ?? 1.1 },
      uHollow: { value: o.hollow ?? 0 },
      uRag: { value: o.rag ?? 0.35 },
      uOcclude: { value: o.occlude ?? 0.85 },
      uAlpha: { value: o.alpha ?? 1 },
      uNear: { value: { x: o.near?.[0] ?? 1.5, y: o.near?.[1] ?? 7 } },
    },
    ...LAYER,
  })
}
/** 寬 `wide`、長 `long`，頭的圓心在 `z` */
export function cometMesh(material: ShaderMaterial, wide: number, long: number, z = 0): Mesh {
  const mesh = new Mesh(cometShape(), material)
  mesh.scale.set(wide, wide, long)
  mesh.position.z = z
  mesh.renderOrder = 5
  return mesh
}

// ───────────────────────── 火龍 ─────────────────────────

/** 身體的路徑分幾段；模型裡身體長是半徑的幾倍（`props.py` 的 `LONG`） */
const JOINTS = 28
const LONG = 30

const dragonVertex = /* glsl */ `
  attribute float along;
  attribute vec4 look;
  attribute vec4 edge;
  uniform vec3 uPath[ ${JOINTS + 1} ];
  uniform float uThick;
  uniform float uTime;
  varying vec3 vWorld;
  varying vec3 vN;
  varying vec3 vP;
  varying vec3 vLook;
  varying vec3 vEdge;
  varying vec3 vTint;
  varying float vAlong;
  varying float vDepth;
  vec3 spine( float s ) {
    float f = clamp( s, 0.0, 1.0 ) * ${JOINTS}.0;
    int i = int( min( floor( f ), ${JOINTS - 1}.0 ) );
    float t = f - float( i );
    vec3 a = uPath[ max( i - 1, 0 ) ];
    vec3 b = uPath[ i ];
    vec3 c = uPath[ i + 1 ];
    vec3 d = uPath[ min( i + 2, ${JOINTS} ) ];
    return 0.5 * ( 2.0 * b + ( c - a ) * t + ( 2.0 * a - 5.0 * b + 4.0 * c - d ) * t * t + ( 3.0 * b - a - 3.0 * c + d ) * t * t * t );
  }
  void main() {
    // 身體在路徑上那一點的座標系：往頭的方向、旁邊、上面
    vec3 at = spine( along );
    vec3 ahead = normalize( spine( along - 0.012 ) - spine( along + 0.012 ) );
    vec3 side = normalize( cross( vec3( 0.0, 1.0, 0.0 ), ahead ) + vec3( 1e-4, 0.0, 0.0 ) );
    vec3 up = cross( ahead, side );
    vec3 p = position;
    // 火（鬃毛、背鰭、鬍鬚）一直在飄：越往尖端飄得越大
    float loose = step( 0.4, look.y ) * step( look.y, 0.6 ) * look.z;
    p += vec3( sin( uTime * 7.0 + along * 60.0 + position.z * 1.7 ), cos( uTime * 6.1 + along * 47.0 + position.z * 1.3 ) * 0.7, 0.0 ) * loose * 0.34;
    vec3 w = at + ( side * p.x + up * p.y + ahead * p.z ) * uThick;
    vWorld = w;
    vN = side * normal.x + up * normal.y + ahead * normal.z;
    vP = position;
    vLook = look.xyz;
    vEdge = edge.xyz;
    vTint = vec3( 1.0 );
    vAlong = along;
    vec4 mv = viewMatrix * vec4( w, 1.0 );
    vDepth = length( mv.xyz );
    gl_Position = projectionMatrix * mv;
  }
`
const dragonFragment = /* glsl */ `
  uniform vec3 uHot;
  uniform vec3 uMid;
  uniform vec3 uDeep;
  uniform float uFade;
  ${PARS}
  void main() {
    float dots = dither();
    if ( smoothstep( 2.5, 9.0, vDepth ) < dots ) discard;
    vec3 v = normalize( cameraPosition - vWorld );
    vec3 n = normalize( gl_FrontFacing ? vN : -vN );
    float nv = clamp( dot( n, v ), 0.0, 1.0 );
    float len = vAlong * ${LONG}.0 - vP.z;
    float ang = atan( vP.x, vP.y + 1e-4 ) * 0.159155;
    float n1 = texture2D( uNoise, vec2( ang * 2.0, len * 0.11 + uTime * 0.55 ) ).r;
    float n2 = texture2D( uNoise, vec2( ang * 3.0 + 0.3, len * 0.21 + uTime * 1.1 ) ).g;
    vec3 col;
    if ( vLook.y < 0.25 ) {
      // 鱗片：一排一排錯開的弧，縫裡是最深的紅，邊緣亮；肚子和鱗縫裡透出光
      vec2 g = vec2( ang * 18.0, len * 1.55 );
      g.x += 0.5 * mod( floor( g.y ), 2.0 );
      vec2 c = vec2( fract( g.x ) - 0.5, fract( g.y ) );
      float d = length( vec2( c.x * 1.15, c.y * 0.86 ) );
      float scale = smoothstep( 0.86, 0.62, d );
      float rim = smoothstep( 0.5, 0.74, d ) * scale;
      float light = 0.5 + 0.5 * dot( n, ${SUN} );
      vec3 plate = mix( uDeep * 0.07, uDeep * 0.34, smoothstep( 0.4, 0.75, light ) ) * ( 0.5 + 0.5 * vLook.x );
      col = mix( mix( uMid, uHot, n2 * 0.5 ) * ( 0.25 + 0.9 * smoothstep( 0.35, 0.7, n1 ) ), plate, scale );
      col += mix( uMid, uHot, 0.35 ) * rim * smoothstep( 0.35, 0.9, light ) * 0.3;
      col = mix( col, mix( uMid, uHot, 0.4 + 0.5 * n2 ), clamp( vLook.z, 0.0, 1.0 ) * 0.8 );
    } else if ( vLook.y < 0.6 ) {
      // 火：根部白熱，越往尖端越紅，尖端被咬掉
      float t = vLook.z;
      if ( t + ( n2 - 0.5 ) * 0.9 > 1.12 ) discard;
      col = mix( uHot * 0.92, uMid, smoothstep( 0.05, 0.6, t + ( n1 - 0.5 ) * 0.5 ) );
      col = mix( col, uDeep, smoothstep( 0.6, 1.1, t + ( n2 - 0.5 ) * 0.4 ) );
    } else if ( vLook.y < 0.85 ) {
      col = mix( uMid * 0.75, uHot * 1.05, 0.25 + 0.75 * vLook.z ) * ( 0.55 + 0.45 * ( 0.5 + 0.5 * dot( n, ${SUN} ) ) );
    } else {
      col = uHot * 1.5;
    }
    // 整隻包著一層火光
    col += mix( uMid, uHot, 0.2 ) * pow( 1.0 - nv, 3.0 ) * 0.7;
    // 收掉的時候從尾巴燒回來
    float burn = 1.0 - uFade * 1.12;
    float k = 1.0 - vAlong + ( n2 - 0.5 ) * 0.2;
    if ( k < burn ) discard;
    col += uHot * smoothstep( 0.1, 0.0, k - burn ) * step( uFade, 0.99 );
    gl_FragColor = vec4( col, 1.0 );
  }
`

/** 一條火龍：每一格告訴它頭在哪裡（`pose`），身體沿著頭走過的路跟上來 */
export class Dragon {
  readonly mesh: Mesh
  readonly u: ShaderMaterial['uniforms']
  /** 路徑：`path[0]` 是脖子，一路到尾巴 */
  readonly path: Vector3[] = []
  readonly length: number

  /** `thick` 是身體的半徑（公尺） */
  constructor(pal: Palette, thick: number) {
    for (let i = 0; i <= JOINTS; i++) this.path.push(new Vector3(0, -50, 0))
    this.length = thick * LONG
    const material = new ShaderMaterial({
      vertexShader: dragonVertex,
      fragmentShader: dragonFragment,
      uniforms: {
        uNoise: { value: noiseMap() },
        uTime: { value: 0 },
        uPath: { value: this.path },
        uThick: { value: thick },
        uHot: { value: pal.hot.clone() },
        uMid: { value: pal.mid.clone() },
        uDeep: { value: pal.dark.clone() },
        uFade: { value: 1 },
      },
      side: DoubleSide,
    })
    this.u = material.uniforms
    this.mesh = new Mesh(theMagic().props.dragon, material)
    this.mesh.frustumCulled = false
  }

  /** `at(back)`：從頭往回走 `back` 公尺的那一點在哪 */
  pose(time: number, at: (back: number, out: Vector3) => void) {
    this.u.uTime.value = time
    for (let i = 0; i <= JOINTS; i++) at((i / JOINTS) * this.length, this.path[i])
  }

  dispose() {
    this.mesh.removeFromParent()
    ;(this.mesh.material as ShaderMaterial).dispose()
  }
}

// ───────────────────────── 蓮花 ─────────────────────────

/** 一朵光做的蓮花：每一層幾片、離中心多遠、多大、全開時往外倒多少（弧度） */
const RINGS = [
  { count: 9, r: 0.34, size: 0.42, lean: 1.0 },
  { count: 13, r: 0.44, size: 0.74, lean: 1.27 },
  { count: 17, r: 0.52, size: 0.86, lean: 1.45 },
]
const lotusVertex = /* glsl */ `
  attribute float along;
  attribute vec4 look;
  attribute vec4 iPetal;
  attribute float iLean;
  uniform float uOpen;
  uniform float uTime;
  varying vec3 vWorld;
  varying vec3 vN;
  varying vec3 vP;
  varying vec3 vLook;
  varying vec3 vEdge;
  varying vec3 vTint;
  varying float vAlong;
  varying float vDepth;
  void main() {
    // 外層先開；開的時候每一片有一點先後
    float open = clamp( uOpen * 1.7 - iPetal.w * 0.7, 0.0, 1.0 );
    open = 1.0 - pow( 1.0 - open, 3.0 );
    float lean = mix( 0.05, iLean, open ) + 0.035 * sin( uTime * 1.6 + iPetal.x * 3.0 );
    float cl = cos( lean );
    float sl = sin( lean );
    // 花瓣的正面朝裡（+z 朝中心）
    vec3 p = position * iPetal.z * ( 0.35 + 0.65 * open );
    p.z = -p.z;
    vec3 n = vec3( normal.xy, -normal.z );
    p = vec3( p.x, p.y * cl - p.z * sl, p.y * sl + p.z * cl );
    n = vec3( n.x, n.y * cl - n.z * sl, n.y * sl + n.z * cl );
    p.z += iPetal.y;
    float ca = cos( iPetal.x );
    float sa = sin( iPetal.x );
    p = vec3( p.x * ca + p.z * sa, p.y, -p.x * sa + p.z * ca );
    n = vec3( n.x * ca + n.z * sa, n.y, -n.x * sa + n.z * ca );
    vec4 w = modelMatrix * vec4( p, 1.0 );
    vWorld = w.xyz;
    vN = mat3( modelMatrix ) * n;
    vP = position;
    vLook = look.xyz;
    vEdge = vec3( 1.0 );
    vTint = vec3( iPetal.w );
    vAlong = along;
    vec4 mv = viewMatrix * w;
    vDepth = length( mv.xyz );
    gl_Position = projectionMatrix * mv;
  }
`
const lotusFragment = /* glsl */ `
  uniform vec3 uHot;
  uniform vec3 uMid;
  uniform vec3 uDeep;
  uniform vec3 uGild;
  uniform float uAlpha;
  ${PARS}
  void main() {
    vec3 v = normalize( cameraPosition - vWorld );
    vec3 n = normalize( vN );
    float rim = 1.0 - abs( dot( n, v ) );
    // 根部深、尖端亮，邊上一道細細的金邊，順著長的葉脈；中間是透的，看得到地上的法陣和站在裡面的人
    float side = vLook.y;
    float margin = smoothstep( 0.8, 0.97, side );
    float vein = smoothstep( 0.42, 0.5, abs( fract( side * 4.0 + vAlong * 0.6 ) - 0.5 ) ) * ( 1.0 - margin );
    vec3 col = mix( uDeep, uMid, smoothstep( 0.0, 0.55, vAlong ) );
    col = mix( col, uHot, smoothstep( 0.4, 1.05, vAlong ) * 0.7 );
    col = mix( col, uGild, margin * ( 0.35 + 0.65 * vAlong ) );
    float flow = smoothstep( 0.2, 0.0, abs( fract( vAlong * 0.8 - uTime * 0.35 + vTint.x * 0.4 ) - 0.5 ) );
    col += uHot * ( vein * 0.12 + flow * 0.28 );
    float a = ( 0.07 + 0.2 * vAlong * vAlong + 0.62 * margin + 0.16 * vein + 0.12 * flow ) * uAlpha;
    a *= 0.15 + 0.85 * smoothstep( 2.0, 9.0, vDepth );
    gl_FragColor = vec4( col * a, a * 0.6 );
  }
`

export class Lotus {
  readonly mesh: Mesh
  readonly u: ShaderMaterial['uniforms']
  private readonly geometry: InstancedBufferGeometry

  /** `size` 是花瓣大約幾公尺長 */
  constructor(pal: Palette, size: number) {
    const petal = theMagic().props.petal
    const g = (this.geometry = new InstancedBufferGeometry())
    g.index = petal.index
    for (const name of ['position', 'normal', 'along', 'look']) g.setAttribute(name, petal.getAttribute(name))
    const total = RINGS.reduce((n, r) => n + r.count, 0)
    const spec = new Float32Array(total * 4)
    const lean = new Float32Array(total)
    let i = 0
    RINGS.forEach((ring, k) => {
      for (let j = 0; j < ring.count; j++, i++) {
        spec.set([((j + k * 0.5) / ring.count) * Math.PI * 2, ring.r, ring.size, 1 - k / (RINGS.length - 1)], i * 4)
        lean[i] = ring.lean * (0.94 + 0.12 * ((j * 0.618) % 1))
      }
    })
    g.setAttribute('iPetal', new InstancedBufferAttribute(spec, 4))
    g.setAttribute('iLean', new InstancedBufferAttribute(lean, 1))
    g.instanceCount = total
    g.boundingSphere = new Sphere(new Vector3(), 2)
    const material = new ShaderMaterial({
      vertexShader: lotusVertex,
      fragmentShader: lotusFragment,
      uniforms: {
        uNoise: { value: noiseMap() },
        uTime: { value: 0 },
        uOpen: { value: 0 },
        uAlpha: { value: 1 },
        uHot: { value: pal.hot.clone() },
        uMid: { value: pal.mid.clone() },
        uDeep: { value: pal.dark.clone() },
        uGild: { value: new Color(0xffc24a).multiplyScalar(1.7) },
      },
      ...LAYER,
    })
    this.u = material.uniforms
    this.mesh = new Mesh(g, material)
    this.mesh.scale.setScalar(size)
    this.mesh.renderOrder = 5
  }

  dispose() {
    this.mesh.removeFromParent()
    this.geometry.dispose()
    ;(this.mesh.material as ShaderMaterial).dispose()
  }
}

// ───────────────────────── 六角格子的罩子 ─────────────────────────

const HEX = new Map<string, BufferGeometry>()

/** 把球面切成一格一格的六邊形（二十面體細分之後的對偶：每個頂點一格）。`cell` 是格子的中心和編號，
 * `rim` 是離格子邊多近（1 在邊上）、在這一邊的哪裡（-1～1） */
function hexSphere(detail: number, dome: boolean): BufferGeometry {
  const key = `${detail}${dome}`
  const old = HEX.get(key)
  if (old) return old
  const ico = new IcosahedronGeometry(1, detail)
  const p = ico.getAttribute('position')
  const at = (i: number) => new Vector3().fromBufferAttribute(p, i)
  const cells = new Map<string, { centre: Vector3; around: Vector3[] }>()
  for (let t = 0; t < p.count; t += 3) {
    const tri = [at(t), at(t + 1), at(t + 2)]
    const mid = tri[0].clone().add(tri[1]).add(tri[2]).normalize()
    for (const q of tri) {
      const id = `${Math.round(q.x * 1e4)},${Math.round(q.y * 1e4)},${Math.round(q.z * 1e4)}`
      let c = cells.get(id)
      if (!c) cells.set(id, (c = { centre: q.clone(), around: [] }))
      c.around.push(mid)
    }
  }
  const position: number[] = []
  const cell: number[] = []
  const rim: number[] = []
  let seed = 1
  for (const { centre, around } of cells.values()) {
    if (dome && centre.y < -0.02) continue
    const x = new Vector3(0.31, 1, 0.17).cross(centre).normalize()
    const y = new Vector3().crossVectors(centre, x)
    around.sort((a, b) => Math.atan2(a.dot(y), a.dot(x)) - Math.atan2(b.dot(y), b.dot(x)))
    seed = (seed * 16807) % 2147483647
    const id = seed / 2147483647
    for (let i = 0; i < around.length; i++) {
      const a = around[i]
      const b = around[(i + 1) % around.length]
      position.push(...centre.toArray(), ...a.toArray(), ...b.toArray())
      for (let k = 0; k < 3; k++) cell.push(centre.x, centre.y, centre.z, id)
      rim.push(0, 0, 1, -1, 1, 1)
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(position), 3))
  g.setAttribute('cell', new BufferAttribute(new Float32Array(cell), 4))
  g.setAttribute('rim', new BufferAttribute(new Float32Array(rim), 2))
  g.boundingSphere = new Sphere(new Vector3(), 1.6)
  ico.dispose()
  HEX.set(key, g)
  return g
}

const hexVertex = /* glsl */ `
  attribute vec4 cell;
  attribute vec2 rim;
  uniform float uShow;
  uniform float uBreak;
  varying vec2 vRim;
  varying float vId;
  varying float vBorn;
  varying vec3 vP;
  varying vec3 vN;
  varying vec3 vV;
  varying float vDepth;
  void main() {
    vRim = rim;
    vId = cell.w;
    vP = position;
    // 一格一格從底下往上拼起來：先小小的飛進來、再長到滿
    float due = clamp( cell.y, 0.0, 1.0 ) * 0.62 + cell.w * 0.16;
    float k = clamp( ( uShow - due ) / 0.22, 0.0, 1.0 );
    vBorn = k;
    float grown = 1.0 - pow( 1.0 - k, 3.0 );
    vec3 p = mix( cell.xyz, position, grown * ( 1.0 - uBreak * 0.75 ) );
    p *= 1.0 + ( 1.0 - grown ) * 0.32 + uBreak * ( 0.25 + 0.8 * cell.w );
    p.y -= uBreak * uBreak * cell.w * 0.5;
    vN = normalize( normalMatrix * cell.xyz );
    vec4 mv = modelViewMatrix * vec4( p, 1.0 );
    vV = normalize( -mv.xyz );
    vDepth = length( mv.xyz );
    gl_Position = projectionMatrix * mv;
  }
`
const hexFragment = /* glsl */ `
  uniform sampler2D uNoise;
  uniform vec3 uHot;
  uniform vec3 uMid;
  uniform float uAlpha;
  uniform float uTime;
  uniform float uFlake;
  uniform float uBreak;
  uniform vec2 uNear;
  uniform vec4 uHit;
  varying vec2 vRim;
  varying float vId;
  varying float vBorn;
  varying vec3 vP;
  varying vec3 vN;
  varying vec3 vV;
  varying float vDepth;
  void main() {
    if ( vBorn <= 0.0 ) discard;
    float f = 1.0 - abs( dot( normalize( vN ), normalize( vV ) ) );
    float rim = vRim.x;
    float w = max( fwidth( rim ), 0.001 );
    float line = smoothstep( 1.0 - max( 0.07, w * 1.6 ), 1.0 - max( 0.025, w * 0.6 ), rim );
    // 每一格各自明滅；一道光從底下往上掃
    float blink = 0.5 + 0.5 * sin( uTime * ( 1.2 + vId * 2.4 ) + vId * 60.0 );
    float sweep = smoothstep( 0.16, 0.0, abs( fract( vP.y * 0.5 - uTime * 0.16 + vId * 0.03 ) - 0.5 ) );
    float inner = smoothstep( 0.35, 1.0, rim );
    // 冰的那一種：格子裡一朵雪花（六根枝、斜斜的小枝）
    float side = abs( vRim.y ) / max( rim, 0.001 );
    float arm = smoothstep( 0.9, 0.97, side ) * smoothstep( 0.86, 0.7, rim );
    float twig = smoothstep( 0.1, 0.03, abs( abs( rim - 0.62 ) - ( 1.0 - side ) * 0.42 ) ) * smoothstep( 0.55, 0.75, side ) * smoothstep( 0.9, 0.8, rim );
    twig += smoothstep( 0.1, 0.03, abs( abs( rim - 0.4 ) - ( 1.0 - side ) * 0.3 ) ) * smoothstep( 0.6, 0.8, side );
    float flake = clamp( arm + twig, 0.0, 1.0 ) * uFlake * ( 0.35 + 0.65 * blink );
    // 被打到的地方往外盪一圈
    float hit = 0.0;
    if ( uHit.w > 0.0 ) {
      float far = distance( normalize( vP ), uHit.xyz );
      hit = smoothstep( 0.28, 0.0, abs( far - ( 1.0 - uHit.w ) * 1.8 ) ) * uHit.w;
    }
    float edge = pow( f, 2.4 );
    float a = line * ( 0.3 + 0.34 * edge + 0.5 * sweep ) + inner * inner * ( 0.05 + 0.12 * blink + 0.2 * edge ) + flake * ( 0.18 + 0.3 * edge ) + edge * 0.16 + sweep * 0.05;
    a += ( line + inner * 0.5 ) * hit * 1.4;
    a += ( 1.0 - smoothstep( 0.0, 0.9, vBorn ) ) * 0.8;
    a *= 1.0 + 1.6 * uBreak;
    a *= uAlpha * ( 1.0 - uBreak ) * ( 0.12 + 0.88 * smoothstep( uNear.x, uNear.y, vDepth ) );
    vec3 col = mix( uMid, uHot, clamp( line * 0.45 + sweep * 0.3 + hit * 0.5 + flake * 0.4, 0.0, 1.0 ) );
    gl_FragColor = vec4( col * a, a * 0.35 );
  }
`

/** 一個六角格子的罩子（半徑 1）。`uShow` 0～1 一格一格拼起來、`uBreak` 0～1 碎開；`flake` 是格子裡的雪花多明顯 */
export class HexShell {
  readonly mesh: Mesh
  readonly u: ShaderMaterial['uniforms']

  constructor(pal: Palette, o: { detail: number; dome?: boolean; flake?: number; near?: [number, number] }) {
    const material = new ShaderMaterial({
      vertexShader: hexVertex,
      fragmentShader: hexFragment,
      uniforms: {
        uNoise: { value: noiseMap() },
        uTime: { value: 0 },
        uHot: { value: pal.hot.clone() },
        uMid: { value: pal.mid.clone() },
        uAlpha: { value: 1 },
        uShow: { value: 1 },
        uBreak: { value: 0 },
        uFlake: { value: o.flake ?? 0 },
        uNear: { value: { x: o.near?.[0] ?? 2, y: o.near?.[1] ?? 14 } },
        uHit: { value: { x: 0, y: 1, z: 0, w: 0 } },
      },
      ...LAYER,
    })
    this.u = material.uniforms
    this.mesh = new Mesh(hexSphere(o.detail, o.dome === true), material)
    this.mesh.renderOrder = 5
    this.mesh.frustumCulled = false
  }

  dispose() {
    this.mesh.removeFromParent()
    ;(this.mesh.material as ShaderMaterial).dispose()
  }
}
