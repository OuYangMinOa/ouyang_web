// 參商的材質。每一塊是什麼料寫在頂點上（`tint` 是顏色和遮蔽、`look` 是 [哪一種, 兩個參數, 記號]，
// 對應 `scripts/raid-twins/realtime.py` 的 `LOOKS`），所以一尊的本體一次就畫完：
//   - 白瓷：裂的地方用金子補起來（金繕），大的裂縫裡是火；黑曜石：補的是銀，裂縫裡是冰藍的光
//   - 金、銀、漆、織錦、寶石、有花紋的布、眼睛
// 頭髮和星河的網格是照著 `strands.ts` 寫好的線長出來的。
import {
  AdditiveBlending,
  Color,
  DoubleSide,
  FrontSide,
  MeshDepthMaterial,
  MeshStandardMaterial,
  RGBADepthPacking,
  ShaderMaterial,
  Vector3,
  type Texture,
} from 'three'
import { breathe } from './air'
import type { StoneMaps } from './stone'
import { COLUMNS } from './strands'
import type { TwinName } from './twinmodel'

/** 材質的編號：前八個跟匯出的腳本一樣，後面是遊戲裡才有的 */
export const KIND = { stone: 0, metal: 1, plain: 2, glow: 3, art: 4, hair: 5, silk: 6, eye: 7, night: 8 }

const PALETTE = {
  shang: {
    crack: [1.0, 0.27, 0.055],
    vein: [1.0, 0.6, 0.22],
    hair: [[0.8, 0.72, 0.65], [0.88, 0.7, 0.58], [0.88, 0.13, 0.03], [1.0, 0.15, 0.02]],
    shine: 0.85,
    river: [[0.045, 0.003, 0.006], [0.55, 0.045, 0.02], [1.0, 0.5, 0.16]],
    veil: [[0.75, 0.09, 0.03], [1.0, 0.62, 0.26]],
    inside: [0.36, 0.022, 0.012],
  },
  shen: {
    crack: [0.22, 0.55, 1.0],
    vein: [0.34, 0.4, 0.54],
    hair: [[0.01, 0.013, 0.034], [0.02, 0.034, 0.1], [0.1, 0.34, 0.85], [0.1, 0.42, 1.0]],
    shine: 0.9,
    river: [[0.003, 0.006, 0.04], [0.02, 0.13, 0.6], [0.4, 0.8, 1.0]],
    veil: [[0.03, 0.17, 0.8], [0.42, 0.82, 1.0]],
    inside: [0.02, 0.03, 0.08],
  },
}
const rgb = (c: number[]) => new Color(c[0], c[1], c[2])

/** 一尊身上的材質共用的數值 */
export function twinLook(name: TwinName, map: Texture, maps: StoneMaps, lines: Texture, locks: Texture) {
  const p = PALETTE[name]
  return {
    tMap: { value: map },
    tDetail: { value: maps.detail },
    tCracks: { value: maps.cracks },
    tLines: { value: lines },
    tLocks: { value: locks },
    uDark: { value: name === 'shen' ? 1 : 0 },
    uCrackColor: { value: rgb(p.crack) },
    uVeinColor: { value: rgb(p.vein) },
    uHair: { value: p.hair.map(rgb) },
    uShine: { value: p.shine },
    uRiver: { value: p.river.map(rgb) },
    uVeil: { value: p.veil.map(rgb) },
    uInside: { value: rgb(p.inside) },
    uTime: { value: 0 },
    /** 發光的地方多亮（1 是平常） */
    uGlow: { value: 1 },
    /** 裂開多少（0～1，越打越裂）、胸口的心多亮、三顆星各多亮 */
    uCrack: { value: 0.3 },
    uHeart: { value: 0 },
    uStar: { value: new Vector3(1, 1, 1) },
    /** 輪廓光、鏡頭這一側的補光、被打中閃一下 */
    uRim: { value: new Color() },
    uFill: { value: new Color() },
    uFlash: { value: 0 },
    uSize: { value: 12 },
    /** 星河：從第幾列讀中心線；腰、最鼓的地方、進井的地方多粗；亮多少 */
    uRow: { value: 0 },
    uGirth: { value: new Vector3() },
    uFlow: { value: 1 },
    /** 整尊化成光（0 是實的、1 是不見了） */
    uFade: { value: 0 },
  }
}
export type TwinLook = ReturnType<typeof twinLook>

/** 從貼圖讀一條線：`s` 是 0～1 沿著長度；`side` 是旁邊、`ahead` 是往前 */
const LINE_PARS = /* glsl */ `
  uniform sampler2D tLines;
  uniform float uSize;
  uniform float uTime;
  vec3 lineAt( float row, float s, out vec3 side, out vec3 ahead ) {
    float x = clamp( s, 0.0, 1.0 ) * ${COLUMNS - 1}.0;
    float i = min( floor( x ), ${COLUMNS - 2}.0 );
    float u = x - i;
    ivec2 a = ivec2( int( i ), int( row + 0.5 ) * 3 );
    ivec2 n = ivec2( 1, 0 );
    side = mix( texelFetch( tLines, a + ivec2( 0, 1 ), 0 ).xyz, texelFetch( tLines, a + ivec2( 1, 1 ), 0 ).xyz, u );
    ahead = mix( texelFetch( tLines, a + ivec2( 0, 2 ), 0 ).xyz, texelFetch( tLines, a + ivec2( 1, 2 ), 0 ).xyz, u );
    return mix( texelFetch( tLines, a, 0 ).xyz, texelFetch( tLines, a + n, 0 ).xyz, u );
  }
`
/** 髮束：`position` 是 [第幾束, 多長的地方, 角度] → 場景的位置和法線 */
const LOCK_PARS = /* glsl */ `
  ${LINE_PARS}
  uniform sampler2D tLocks;
  void lockAt( vec3 id, out vec3 spot, out vec3 face, out vec2 shade ) {
    int i = int( id.x + 0.5 );
    vec4 a = texelFetch( tLocks, ivec2( 0, i ), 0 );
    vec4 b = texelFetch( tLocks, ivec2( 1, i ), 0 );
    vec4 c = texelFetch( tLocks, ivec2( 2, i ), 0 );
    vec4 d = texelFetch( tLocks, ivec2( 3, i ), 0 );
    float v = id.y;
    vec3 s1;
    vec3 t1;
    vec3 s2;
    vec3 t2;
    vec3 p = mix( lineAt( a.x, v * b.z, s1, t1 ), lineAt( a.y, v * b.z, s2, t2 ), a.z );
    vec3 ahead = normalize( mix( t1, t2, a.z ) );
    vec3 side = normalize( s1 - ahead * dot( s1, ahead ) );
    vec3 top = cross( ahead, side );
    float grow = smoothstep( 0.0, 0.35, v ) * ( 1.0 + 0.8 * v );
    float wave = d.x * sin( v * 9.0 + c.y - uTime * 1.1 ) * v;
    p += ( side * ( b.x * grow + wave ) + top * ( b.y * grow + wave * 0.6 ) ) * uSize;
    float r = b.w * ( pow( sin( pow( v * 0.96 + 0.04, c.w ) * 3.14159265 ), 0.75 ) * 0.9 + 0.1 * ( 1.0 - v ) ) * uSize;
    float w = c.x * v;
    vec3 x = side * cos( w ) + top * sin( w );
    vec3 y = top * cos( w ) - side * sin( w );
    float ca = cos( id.z );
    float sa = sin( id.z );
    spot = p + ( x * ca + y * sa * c.z ) * r;
    face = normalize( x * ca * c.z + y * sa );
    shade = vec2( d.y + d.z * v, a.w );
  }
`

const PARS = /* glsl */ `
  uniform sampler2D tMap;
  uniform sampler2D tDetail;
  uniform sampler2D tCracks;
  uniform float uDark;
  uniform vec3 uCrackColor;
  uniform vec3 uVeinColor;
  uniform vec3 uHair[ 4 ];
  uniform float uShine;
  uniform vec3 uInside;
  uniform float uTime;
  uniform float uGlow;
  uniform float uCrack;
  uniform float uHeart;
  uniform vec3 uStar;
  uniform vec3 uRim;
  uniform vec3 uFill;
  uniform float uFlash;
  uniform float uFade;
  varying vec3 vRest;
  varying vec3 vRestN;
  varying vec2 vAt;
  varying vec4 vTint;
  varying vec4 vLook;
  // 照面對哪一軸最正來攤平：貼圖座標和它在畫面上的變化一起選，接縫才不會閃
  void flatten( vec3 p, vec3 dx, vec3 dy, int axis, out vec2 uv, out vec2 ux, out vec2 uy ) {
    uv = axis == 0 ? p.zy : axis == 1 ? p.xz : p.xy;
    ux = axis == 0 ? dx.zy : axis == 1 ? dx.xz : dx.xy;
    uy = axis == 0 ? dy.zy : axis == 1 ? dy.xz : dy.xy;
  }
  vec3 tilt( vec3 n, vec2 ux, vec2 uy, vec2 slope ) {
    vec3 a = cross( dFdy( -vViewPosition ), n );
    vec3 b = cross( n, dFdx( -vViewPosition ) );
    vec3 t = a * ux.x + b * uy.x;
    vec3 v = a * ux.y + b * uy.y;
    float big = max( dot( t, t ), dot( v, v ) );
    return big > 0.0 ? ( t * slope.x + v * slope.y ) * inversesqrt( big ) : vec3( 0.0 );
  }
  vec3 fromSrgb( vec3 c ) {
    return c * ( c * ( c * 0.305306011 + 0.682171111 ) + 0.012522878 );
  }
`

const SURFACE = /* glsl */ `
  int kind = int( vLook.x + 0.5 );
  float pa = vLook.y / 255.0;
  float pb = vLook.z / 255.0;
  int mark = int( vLook.w + 0.5 );
  vec3 tint = fromSrgb( vTint.rgb );
  float occ = vTint.a;
  float metal = 0.0;
  float rough = 0.5;
  float bumpy = 0.0;
  float glaze = 0.0;
  vec3 emit = vec3( 0.0 );
  vec2 detailX = vec2( 0.0 );
  vec2 detailY = vec2( 0.0 );
  vec4 grainy = vec4( 0.5 );

  #ifdef TWIN_BODY
    vec3 dx = dFdx( vRest );
    vec3 dy = dFdy( vRest );
    vec3 wn = abs( vRestN );
    int axis = wn.x > wn.y && wn.x > wn.z ? 0 : wn.y > wn.z ? 1 : 2;
    {
      vec2 uv;
      flatten( vRest * 4.2, dx * 4.2, dy * 4.2, axis, uv, detailX, detailY );
      grainy = textureGrad( tDetail, uv, detailX, detailY );
    }
  #else
    grainy = texture2D( tDetail, vAt * vec2( 3.0, 7.0 ) );
  #endif

  if ( kind == ${KIND.stone} ) {
    #ifdef TWIN_BODY
      float scale = 2.0 / max( pb, 0.1 );
      vec3 q = vRest * scale;
      vec2 uv;
      vec2 ux;
      vec2 uy;
      #ifdef FINE
        vec3 w = wn * wn;
        w *= w;
        w *= w;
        w /= w.x + w.y + w.z;
        vec4 k = vec4( 0.0 );
        for ( int i = 0; i < 3; i++ ) {
          if ( w[ i ] < 0.02 ) continue;
          flatten( q, dx * scale, dy * scale, i, uv, ux, uy );
          k += textureGrad( tCracks, uv, ux, uy ) * w[ i ];
        }
      #else
        flatten( q, dx * scale, dy * scale, axis, uv, ux, uy );
        vec4 k = textureGrad( tCracks, uv, ux, uy );
      #endif
      flatten( vRest * 2.3 + 0.37, dx * 2.3, dy * 2.3, axis, uv, ux, uy );
      vec4 broad = textureGrad( tDetail, uv, ux, uy );
      float vein = smoothstep( 0.1, 0.035, k.g ) * smoothstep( 0.52, 0.6, broad.a + ( pa - 0.4 ) * 0.6 );
      // 大的裂縫越打越開
      float where = smoothstep( 0.62 - 0.34 * uCrack, 0.78 - 0.34 * uCrack, 1.0 - broad.a );
      float wide = ( 0.035 + 0.075 * uCrack ) * where;
      float hot = smoothstep( wide, wide * 0.3, k.r ) * step( 0.001, wide );
      float near = smoothstep( wide * 5.0, 0.0, k.r ) * where;
      float cloud = broad.b;
      if ( uDark > 0.5 ) {
        diffuseColor.rgb = mix( tint, vec3( 0.035, 0.055, 0.17 ), smoothstep( 0.35, 0.8, cloud ) * 0.8 );
        rough = mix( 0.12, 0.3, cloud );
        // 石頭裡面的星星
        float twinkle = smoothstep( 0.35, 0.9, k.a ) * smoothstep( 0.45, 0.62, grainy.a );
        emit += uCrackColor * twinkle * ( 0.55 + 0.45 * sin( uTime * 2.0 + k.b * 40.0 ) ) * 1.1;
      } else {
        diffuseColor.rgb = mix( tint * vec3( 0.78, 0.71, 0.68 ), tint, smoothstep( 0.25, 0.65, cloud ) );
        rough = mix( 0.18, 0.34, cloud );
        // 釉面底下透一點顏色
        diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 1.0, 0.72, 0.6 ), ( 1.0 - occ ) * 0.5 );
      }
      diffuseColor.rgb *= 1.0 - 0.35 * smoothstep( 0.2, 0.08, k.g ) * ( 1.0 - vein ) * smoothstep( 0.45, 0.6, broad.a );
      diffuseColor.rgb = mix( diffuseColor.rgb, uVeinColor, vein );
      diffuseColor.rgb *= 1.0 - 0.8 * hot;
      metal = vein;
      rough = mix( rough, 0.26, vein );
      glaze = 1.0 - vein;
      emit += uCrackColor * ( hot * 3.8 + near * near * 0.42 ) * ( 1.0 - 0.35 * uDark ) * uGlow * ( 0.8 + 0.2 * sin( uTime * 1.6 + broad.b * 20.0 ) );
      bumpy = 0.12;
    #endif
  } else if ( kind == ${KIND.metal} ) {
    vec3 deep = tint.b > 0.6 ? vec3( 0.375, 0.42, 0.52 ) : vec3( 0.62, 0.47, 0.3 );
    diffuseColor.rgb = tint * mix( deep, vec3( 1.0 ), smoothstep( 0.2, 0.62, grainy.b ) ) * mix( 0.42, 1.0, smoothstep( 0.2, 0.8, occ ) );
    metal = 1.0;
    rough = pa + grainy.b * 0.14;
    // 參的銀是舊的、暗一點：盔甲的邊太亮會像線框
    if ( uDark > 0.5 ) {
      diffuseColor.rgb *= 0.46;
      rough += 0.12;
    }
    bumpy = 0.16;
  } else if ( kind == ${KIND.plain} ) {
    diffuseColor.rgb = tint * mix( vec3( 0.68, 0.68, 0.74 ), vec3( 1.16, 1.14, 1.1 ), grainy.b );
    rough = mix( pa, 0.16, pb );
    glaze = pb;
    bumpy = 0.3 * ( 1.0 - pb );
  } else if ( kind == ${KIND.glow} ) {
    float power = pa * 8.0 * uGlow;
    if ( mark == 1 ) power *= uStar.x;
    if ( mark == 2 ) power *= uStar.y;
    if ( mark == 3 ) power *= uStar.z;
    if ( mark == 4 ) power *= uHeart;
    diffuseColor.rgb = tint * 0.06;
    rough = 0.1;
    float to = clamp( dot( normalize( vViewPosition ), normalize( vNormal ) ), 0.0, 1.0 );
    // 寶石的光在裡面、邊緣比較暗；燈是整顆亮，正中間發白
    emit = tint * power * mix( 1.0, 0.3 + 1.2 * to * to, pb ) + dot( tint, vec3( 0.3333 ) ) * power * 0.35 * to * to * to * ( 1.0 - pb );
  } else if ( kind == ${KIND.art} ) {
    vec4 art = texture2D( tMap, vAt );
    float thread = clamp( ( 1.0 - art.a ) * 2.008, 0.0, 1.0 );
    diffuseColor.rgb = art.rgb * mix( 0.84, 1.08, grainy.b );
    #ifdef TWIN_CLOTH
      // 袖子裡面是紅的
      if ( mark == 5 && ! gl_FrontFacing ) {
        diffuseColor.rgb = uInside * mix( 0.8, 1.2, grainy.b );
        thread = 0.0;
      }
    #endif
    metal = thread;
    rough = mix( pa, 0.28, thread );
    bumpy = 0.2;
  } else if ( kind == ${KIND.silk} ) {
    #ifdef TWIN_BODY
      vec2 net = vec2( vRest.x + vRest.z * 0.62 + vRest.y * 0.3, vRest.x - vRest.z * 0.62 + vRest.y * 0.3 ) * 46.0;
      vec2 tri = abs( fract( net ) - 0.5 );
      float far = clamp( 1.6 - 5.0 * max( fwidth( net.x ), fwidth( net.y ) ), 0.0, 1.0 );
      float d = length( 0.5 - tri );
      float line = clamp( smoothstep( 0.05, 0.02, min( tri.x, tri.y ) ) * 0.7 + smoothstep( 0.17, 0.13, d ) * smoothstep( 0.05, 0.075, d ), 0.0, 1.0 );
      line = mix( 0.16, line, far );
      diffuseColor.rgb = mix( mix( tint * vec3( 0.3, 0.12, 0.2 ), tint, smoothstep( 0.2, 0.7, grainy.b ) ), vec3( 1.0, 0.66, 0.26 ), line );
      metal = line * 0.9;
      rough = mix( pa, 0.3, line );
    #endif
  } else if ( kind == ${KIND.hair} ) {
    vec3 c = pa < 0.45 ? mix( uHair[ 0 ], uHair[ 1 ], pa / 0.45 ) : mix( uHair[ 1 ], uHair[ 2 ], ( pa - 0.45 ) / 0.55 );
    diffuseColor.rgb = c * mix( vec3( 0.66, 0.66, 0.72 ), vec3( 1.15, 1.12, 1.1 ), pb );
    rough = 0.36;
    float end = smoothstep( 0.42, 1.0, pa );
    emit = uHair[ 3 ] * pow( end, 1.6 ) * uShine * ( 0.3 + pb * 0.6 ) * uGlow;
    occ *= mix( 0.55, 1.0, smoothstep( 0.0, 0.4, pa ) );
    glaze = 0.35;
  } else if ( kind == ${KIND.eye} ) {
    vec4 art = texture2D( tMap, vAt );
    if ( art.a < 0.5 ) discard;
    if ( pa > 0.5 ) {
      diffuseColor.rgb = vec3( 0.02 );
      emit = art.rgb * 4.2 * uGlow;
      rough = 0.2;
    } else {
      diffuseColor.rgb = tint;
      metal = 1.0;
      rough = 0.24;
    }
  } else {
    // 星空披風：深藍的布裡有銀河；下緣破成一條一條，邊上一道冰藍色的光
    vec2 p = vAt * vec2( 0.9, 0.8 );
    vec4 n1 = texture2D( tDetail, p + vec2( 0.0, uTime * 0.004 ) );
    vec4 n2 = texture2D( tDetail, p * 3.1 + vec2( uTime * 0.006, 0.3 ) );
    vec4 pits = texture2D( tCracks, p * 1.6 );
    float x = ( vAt.x - 0.5 ) * 1.6 + ( vAt.y - 0.55 ) * 1.2 + ( n1.b - 0.5 ) * 1.2;
    float band = exp( -14.0 * x * x );
    float k = clamp( smoothstep( 0.42, 0.8, n1.b * 0.6 + n2.b * 0.5 ) * 0.7 + band * smoothstep( 0.35, 0.7, n2.b ), 0.0, 1.0 );
    vec3 c = k < 0.5 ? mix( vec3( 0.004, 0.008, 0.03 ), vec3( 0.03, 0.1, 0.42 ), k * 2.0 ) : mix( vec3( 0.03, 0.1, 0.42 ), vec3( 0.35, 0.7, 1.0 ), k * 2.0 - 1.0 );
    float rag = 1.0 - 0.16 * ( texture2D( tDetail, vec2( vAt.x * 2.6, 0.31 + vAt.y * 0.12 ) ).b * 2.2 - 0.2 );
    float left = rag - vAt.y;
    if ( left < 0.0 ) discard;
    float rim = smoothstep( 0.028, 0.0, left );
    float spark = smoothstep( 0.4, 0.95, pits.a ) * smoothstep( 0.4, 0.62, n2.a );
    diffuseColor.rgb = mix( vec3( 0.004, 0.008, 0.03 ), vec3( 0.02, 0.05, 0.16 ), n1.b );
    rough = 0.42;
    emit = ( mix( c, vec3( 0.35, 0.7, 1.0 ), rim ) * ( pow( k, 1.5 ) * 0.62 + rim * 1.5 ) + vec3( 0.5, 0.75, 1.0 ) * spark * 2.4 * ( 0.6 + 0.4 * sin( uTime * 1.7 + pits.b * 50.0 ) ) ) * uGlow;
  }
  #ifdef TWIN_FADE
    // 化成光：從一點一點的雜訊裡消失，邊上發亮
    float gone = grainy.b * 0.6 + grainy.a * 0.4;
    if ( gone < uFade * 1.3 - 0.15 ) discard;
    emit += uCrackColor * smoothstep( 0.14, 0.0, gone - ( uFade * 1.3 - 0.15 ) ) * step( 0.001, uFade ) * 5.0;
  #endif
`

const NORMAL = /* glsl */ `
  #ifdef TWIN_BODY
    normal = normalize( normal + tilt( normal, detailX, detailY, ( grainy.xy - 0.5 ) * bumpy ) );
  #endif
`

const GLOW = /* glsl */ `
  {
    vec3 toEye = normalize( vViewPosition );
    float edge = 1.0 - clamp( dot( toEye, normal ), 0.0, 1.0 );
    totalEmissiveRadiance += emit;
    // 輪廓光；黑曜石的邊緣自己透出藍
    totalEmissiveRadiance += uRim * pow( edge, 2.8 ) * ( 0.25 + 0.75 * occ );
    if ( kind == ${KIND.stone} ) totalEmissiveRadiance += uDark * vec3( 0.05, 0.11, 0.34 ) * pow( edge, 2.2 ) * 0.55 * occ;
    totalEmissiveRadiance += uFlash * ( uCrackColor * 0.35 + 0.08 ) * ( 0.3 + 0.7 * edge );
  }
`

const LIGHT = /* glsl */ `
  {
    float nv = saturate( dot( geometryNormal, geometryViewDir ) );
    reflectedLight.indirectDiffuse *= occ;
    reflectedLight.indirectSpecular *= saturate( pow( nv + occ, exp2( -16.0 * material.roughness - 1.0 ) ) - 1.0 + occ ) * ( 1.0 + 1.4 * glaze + 0.7 * metal );
    float reach = mix( 0.4, 1.0, smoothstep( 0.05, 0.7, occ ) );
    reflectedLight.directDiffuse *= reach;
    reflectedLight.directSpecular *= reach * mix( 1.0, 0.6, metal );
    // 補光：從鏡頭的左上方來
    vec3 key = vec3( -0.42, 0.6, 0.68 );
    float soft = saturate( dot( geometryNormal, key ) * 0.62 + 0.38 );
    reflectedLight.directDiffuse += uFill * soft * soft * material.diffuseContribution * occ;
    // 金色照到藍光會變成灰的：金屬吃的補光偏暖白
    vec3 warm = mix( uFill, dot( uFill, vec3( 0.3333 ) ) * mix( vec3( 1.25, 1.02, 0.78 ), vec3( 0.86, 1.0, 1.2 ), uDark ), 0.75 * metal );
    reflectedLight.directSpecular += warm * saturate( dot( geometryNormal, key ) ) * BRDF_GGX( key, geometryViewDir, geometryNormal, material ) * reach * ( 1.0 + glaze );
    reflectedLight.indirectSpecular += metal * warm * diffuseColor.rgb * 0.14 * occ * ( 0.4 + 0.6 * soft );
  }
`

type Variant = 'body' | 'cloth' | 'hair'

/** 本體、布、頭髮各一種；光和料的部分都一樣。`fade` 是能不能化成光（倒下的時候才要） */
export function twinMaterial(look: TwinLook, variant: Variant, fine: boolean): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ roughness: 1, metalness: 1 })
  material.side = variant === 'hair' ? FrontSide : DoubleSide
  material.defines = { ...material.defines, [`TWIN_${variant.toUpperCase()}`]: '', TWIN_FADE: '', ...(fine ? { FINE: '' } : {}) }
  material.customProgramCacheKey = () => `raid-twin-${variant}-${fine}`
  material.onBeforeCompile = (shader) => {
    breathe(shader, { fire: 'spill( spot, facing ) * ( 0.25 + 0.75 * occ )' })
    Object.assign(shader.uniforms, look)
    const hair = variant === 'hair'
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        ${hair ? LOCK_PARS : 'attribute vec4 tint;\nattribute vec4 look;'}
        varying vec3 vRest;
        varying vec3 vRestN;
        varying vec2 vAt;
        varying vec4 vTint;
        varying vec4 vLook;`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        hair
          ? `vec3 lockSpot;
        vec3 objectNormal;
        vec2 lockShade;
        lockAt( position, lockSpot, objectNormal, lockShade );`
          : '#include <beginnormal_vertex>',
      )
      .replace(
        '#include <begin_vertex>',
        hair
          ? `vec3 transformed = lockSpot;
        vRest = vec3( 0.0 );
        vRestN = vec3( 0.0, 1.0, 0.0 );
        vAt = vec2( position.z, position.y );
        vTint = vec4( 1.0 );
        vLook = vec4( ${KIND.hair}.0, lockShade * 255.0, 0.0 );`
          : `#include <begin_vertex>
        vRest = position;
        vRestN = normal;
        vAt = uv;
        vTint = tint;
        vLook = look;`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${PARS}`)
      .replace('#include <map_fragment>', SURFACE)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = rough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metal;')
      .replace('#include <normal_fragment_maps>', NORMAL)
      .replace('#include <emissivemap_fragment>', GLOW)
      .replace('#include <aomap_fragment>', LIGHT)
  }
  return material
}

/** 頭髮的影子：深度那一趟也要照著線長出來 */
export function hairDepth(look: TwinLook): MeshDepthMaterial {
  const material = new MeshDepthMaterial({ depthPacking: RGBADepthPacking })
  material.customProgramCacheKey = () => 'raid-twin-hair-depth'
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, look)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${LOCK_PARS}`)
      .replace(
        '#include <begin_vertex>',
        `vec3 transformed;
        vec3 lockFace;
        vec2 lockShade;
        lockAt( position, transformed, lockFace, lockShade );`,
      )
  }
  return material
}

const riverVertex = /* glsl */ `
  ${LINE_PARS}
  uniform float uRow;
  uniform vec3 uGirth;
  varying vec3 vAt;
  varying vec3 vN;
  varying vec3 vV;
  varying float vTone;
  void main() {
    float s = position.x;
    vec3 side;
    vec3 ahead;
    vec3 c = lineAt( uRow, s, side, ahead );
    vec3 top = cross( ahead, side );
    float r = s < 0.2 ? mix( uGirth.x, uGirth.x * 1.08, s / 0.2 ) : s < 0.44 ? mix( uGirth.x * 1.08, uGirth.y, ( s - 0.2 ) / 0.24 ) : mix( uGirth.y, uGirth.z, ( s - 0.44 ) / 0.56 );
    r *= uSize * ( 1.0 + 0.05 * sin( s * 22.0 - uTime * 2.0 ) );
    vec3 p;
    if ( position.z < -0.5 ) {
      float a = position.y;
      r *= 1.0 + 0.1 * sin( a * 3.0 + s * 9.0 - uTime * 0.9 ) + 0.05 * sin( a * 5.0 - s * 13.0 );
      vN = side * cos( a ) + top * sin( a );
      p = c + vN * r;
      vAt = vec3( cos( a ), sin( a ), s );
      vTone = 0.0;
    } else {
      float i = position.z;
      float e = position.y;
      r *= 1.16 + 0.2 * sin( s * 8.0 + i * 1.9 + uTime * 0.5 ) + 0.3 * smoothstep( 0.0, 0.6, s );
      float a = i * 1.2566 + s * ( 5.5 + i * 0.7 ) - uTime * 0.35 + e * ( 0.95 + 0.35 * sin( s * 6.0 + i ) );
      r *= 1.0 + 0.12 * cos( e * 6.2832 + s * 7.0 + i );
      vN = side * cos( a ) + top * sin( a );
      p = c + vN * r;
      vAt = vec3( e + 0.5, i, s );
      vTone = i / 5.0;
    }
    vec4 mv = viewMatrix * vec4( p, 1.0 );
    vN = mat3( viewMatrix ) * vN;
    vV = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }
`
// 星河：深色的底、流動的星雲、一點一點的星星；進井之前慢慢化開
const riverFragment = /* glsl */ `
  uniform sampler2D tDetail;
  uniform sampler2D tCracks;
  uniform vec3 uRiver[ 3 ];
  uniform float uTime;
  uniform float uGlow;
  uniform float uFlow;
  varying vec3 vAt;
  varying vec3 vN;
  varying vec3 vV;
  varying float vTone;
  void main() {
    float a = atan( vAt.y, vAt.x ) / 6.2832;
    float v = vAt.z;
    vec2 q = vec2( a, v * 1.3 - uTime * 0.03 );
    float n1 = texture2D( tDetail, q ).b;
    vec4 d2 = texture2D( tDetail, q * vec2( 3.0, 2.6 ) + vec2( 0.2, uTime * 0.012 ) );
    float k = smoothstep( 0.3, 0.72, n1 * 0.62 + d2.b * 0.42 );
    vec3 c = k < 0.45 ? mix( uRiver[ 0 ], uRiver[ 1 ], k / 0.45 ) : mix( uRiver[ 1 ], uRiver[ 2 ], ( k - 0.45 ) / 0.55 );
    vec4 pit = texture2D( tCracks, q * vec2( 2.0, 1.7 ) );
    float star = smoothstep( 0.35, 0.95, pit.a ) * smoothstep( 0.42, 0.62, d2.a ) * ( 0.6 + 0.4 * sin( uTime * 2.3 + pit.b * 60.0 ) );
    float edge = 1.0 - abs( dot( normalize( vN ), normalize( vV ) ) );
    vec3 light = c * ( pow( k, 1.8 ) * 1.15 + 0.05 + edge * edge * edge * 0.7 ) + ( uRiver[ 2 ] + 0.25 ) * star * 3.4;
    // 進井的那一段一點一點化開
    float left = smoothstep( 1.0, 0.84, v ) * uFlow;
    if ( d2.a * 0.7 + n1 * 0.3 > left + 0.12 ) discard;
    gl_FragColor = vec4( light * uGlow, 1.0 );
  }
`
const veilFragment = /* glsl */ `
  uniform sampler2D tDetail;
  uniform vec3 uVeil[ 2 ];
  uniform float uTime;
  uniform float uGlow;
  uniform float uFlow;
  varying vec3 vAt;
  varying vec3 vN;
  varying vec3 vV;
  varying float vTone;
  void main() {
    float u = vAt.x;
    float v = vAt.z;
    float n = texture2D( tDetail, vec2( u * 0.35 + vTone * 3.7, v * 1.5 - uTime * 0.045 ) ).b;
    float edge = smoothstep( 0.0, 0.7, u * ( 1.0 - u ) * 4.0 );
    float a = edge * smoothstep( 0.36, 0.7, n ) * smoothstep( 0.0, 0.12, v ) * smoothstep( 1.0, 0.82, v );
    float rim = smoothstep( 0.14, 0.02, u ) * smoothstep( 0.0, 0.02, u ) * smoothstep( 0.0, 0.12, v ) * smoothstep( 1.0, 0.82, v );
    vec3 c = mix( uVeil[ 0 ], uVeil[ 1 ], smoothstep( 0.45, 0.78, n ) );
    gl_FragColor = vec4( c * ( a * ( 0.2 + smoothstep( 0.55, 0.85, n ) * 0.85 ) + rim * 0.16 ) * uGlow * uFlow, 1.0 );
  }
`

/** 腰以下的星河：實心的一條、外面幾道疊加的光 */
export function riverMaterials(look: TwinLook): { core: ShaderMaterial; veil: ShaderMaterial } {
  const uniforms = look as unknown as ShaderMaterial['uniforms']
  return {
    core: new ShaderMaterial({ vertexShader: riverVertex, fragmentShader: riverFragment, uniforms }),
    veil: new ShaderMaterial({ vertexShader: riverVertex, fragmentShader: veilFragment, uniforms, blending: AdditiveBlending, transparent: true, depthWrite: false, side: DoubleSide }),
  }
}
