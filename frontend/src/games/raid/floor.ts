// 祭壇的石板地。以前是一張 2048 的貼圖鋪滿 112 公尺（一格 5.5 公分），站在上面看是糊的；
// 現在每個像素當場算自己在哪一塊石板、離邊多遠、有沒有踩到裂縫和積水，靠多近都是銳利的：
//   - 一圈一圈的石板：每一塊深淺、傾斜不一樣，邊有倒角和缺口，有些切成兩塊、有些裂開
//   - 四圈拋光的黑石環帶，兩邊鑲金條；發光的刻紋（同心圓、刻度、星座、符文）是算到線的距離畫出來的
//   - 一灘一灘的積水：很平、很亮，倒映得出巨像和天空（倒影見 `mirror.ts`，沒開的時候映的是環境貼圖）
//   - 外圈的草地底下是泥土；角色和巨像腳下暗一圈
// 地上的預告畫在另一張貼圖（`zones.ts` 的 `Tele`），這裡疊上去：預告蓋住的地方不反光、石頭也暗一階，紅圈才看得清楚。
import { CircleGeometry, Color, DataTexture, FloatType, LinearFilter, Mesh, MeshStandardMaterial, NearestFilter, RedFormat, RGBAFormat, UnsignedByteType, type Texture, type Vector3 } from 'three'
import { breathe } from './air'
import type { Mirror } from './mirror'
import type { StoneMaps } from './stone'

/** 浮島的半徑（走得到的是 `ARENA`，外面一圈是草和石柱） */
export const ISLAND = 55
/** 地面預告貼圖涵蓋的範圍（公尺，正方形，中心在原點） */
export const TELE_SPAN = 116

export function hash2(x: number, z: number): number {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453
  return s - Math.floor(s)
}

export function noise2(x: number, z: number): number {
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
export const MEADOW = 38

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

/**
 * 預告疊在地上的光：再亮也只亮到一個程度、顏色留著。
 * 色調映射會把太亮的顏色洗成白的，命中那一下整片地板就泛白了
 */
export const TELE_TONE = /* glsl */ `
  vec3 teleTone( vec3 t ) {
    float over = max( max( t.r, max( t.g, t.b ) ) - 1.0, 0.0 );
    return t * ( 1.0 + over / ( 1.0 + over * 3.0 ) ) / ( 1.0 + over );
  }
`

/** 刻紋的筆畫存成一張小貼圖：前 12 列是星座（一個方向一組），再 24 列、36 列是裡外兩圈符文；一格是一段線的兩個端點（公尺） */
const STROKES = 4
const STARS = 12
const RUNES_IN = 24
const RUNES_OUT = 36
const RUNE_IN_AT = 23.4
const RUNE_OUT_AT = 34.2

const pars = /* glsl */ `
  varying vec2 vGround;
  uniform sampler2D uTele;
  uniform float uTeleSpan;
  uniform sampler2D uDetail;
  uniform sampler2D uCracks;
  uniform sampler2D uMeadow;
  uniform sampler2D uStrokes;
  uniform vec3 uHeroes[ 4 ];
  uniform vec3 uEarth;
  uniform float uTime;
  #ifdef MIRROR
    uniform sampler2D uMirror;
    uniform mat4 uMirrorM;
    uniform float uMirrorOn;
  #endif
  ${TELE_TONE}
  #define TAU 6.2831853
  vec3 gNormal;
  vec3 gTele;
  float gRough;
  float gMetal;
  float gWet;
  float gDanger;
  float gShade;
  float gDry;
  float gCore = 0.0;
  float gHalo = 0.0;

  float rnd( vec2 p ) {
    return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
  }
  float segment( vec2 p, vec4 s ) {
    vec2 along = s.zw - s.xy;
    vec2 from = p - s.xy;
    return length( from - along * clamp( dot( from, along ) / max( dot( along, along ), 0.00001 ), 0.0, 1.0 ) );
  }
  // 一條發光的刻紋：d 是離中心線多遠、w 是線寬、p 是一個像素多大（都是公尺）。遠到比一個像素還細的線照比例變淡，不會閃
  void ink( float d, float w, float a, float p ) {
    float aa = p * 0.7 + 0.004;
    gCore = max( gCore, a * ( 1.0 - smoothstep( w * 0.5 - aa * 0.5, w * 0.5 + aa, d ) ) * min( 1.0, w / ( p * 0.8 + 0.0001 ) ) );
    gHalo = max( gHalo, a * exp( -max( d - w * 0.5, 0.0 ) * 6.5 ) * min( 1.0, 0.3 / ( p + 0.0001 ) ) );
  }
`

/** 取代 `map_fragment`：算出這一點的顏色、起伏、粗糙度、有沒有水、刻紋 */
const surface = /* glsl */ `
  {
    vec2 P = vGround;
    float R = length( P );
    vec2 outward = P / max( R, 0.001 );
    vec2 around = vec2( outward.y, -outward.x );
    // 一個像素在地上有多大：往外的方向、繞圈的方向分開算（貼著地面看過去時差很多）
    vec2 stepX = dFdx( P );
    vec2 stepY = dFdy( P );
    float pr = length( vec2( dot( outward, stepX ), dot( outward, stepY ) ) );
    float pt = length( vec2( dot( around, stepX ), dot( around, stepY ) ) );
    float px = max( pr, pt );
    float turn = atan( P.x, P.y ) / TAU;

    vec4 dA = texture2D( uDetail, P * 0.23 );
    vec4 dB = texture2D( uDetail, P * 0.87 + 0.37 );
    vec4 wide = texture2D( uDetail, P * 0.019 + 0.13 );
    vec4 mid = texture2D( uDetail, P * 0.057 + 0.61 );

    // ── 石板：一圈 3.2 公尺，有些再切成兩塊 ──
    const float ROW = 3.2;
    float row = floor( R / ROW );
    float count = max( 6.0, floor( TAU * ( row + 0.5 ) * ROW / 3.6 + 0.5 ) );
    float slot = fract( turn + 0.5 + row * 0.37 ) * count;
    vec2 id = vec2( row, floor( slot ) );
    vec2 size = vec2( TAU * R / count, ROW );
    vec2 at = vec2( ( slot - id.y ) * size.x, R - row * ROW );
    float split = rnd( id + 3.3 );
    if ( split > 0.8 ) {
      size.y *= 0.5;
      float up = step( size.y, at.y );
      at.y -= up * size.y;
      id.x += up * 37.0;
    } else if ( split > 0.62 ) {
      size.x *= 0.5;
      float right = step( size.x, at.x );
      at.x -= right * size.x;
      id.y += right * 91.0;
    }
    vec2 near = min( at, size - at );
    float edge = min( near.x, near.y ) - 0.07 * smoothstep( 0.32, 0.0, max( near.x, near.y ) );
    vec2 lean = near.y < near.x ? outward * ( at.y < size.y * 0.5 ? -1.0 : 1.0 ) : around * ( at.x < size.x * 0.5 ? -1.0 : 1.0 );
    float pe = near.y < near.x ? pr : pt;
    float tone = rnd( id + 1.9 );
    float fate = rnd( id + 7.7 );
    // 邊大致是直的，只有幾個地方崩掉一塊
    edge += ( dB.b - 0.55 ) * 0.035 - smoothstep( 0.52, 0.2, dA.b ) * 0.09;
    float gap = ( 1.0 - smoothstep( 0.014 - pe * 0.6, 0.03 + pe * 0.6, edge ) ) * min( 1.0, 0.07 / max( pe, 0.001 ) );
    float bevel = clamp( ( edge - 0.012 ) / 0.085, 0.0, 1.0 );

    // 裂縫：三成的石板裂開，碎成的每一塊深淺不一樣
    vec4 crackT = textureGrad( uCracks, P * 0.13 + vec2( fate * 7.0, fate * 3.1 ), stepX * 0.13, stepY * 0.13 );
    float broken = step( 0.68, fate );
    float shattered = step( 0.9, fate );
    float crack = broken * ( 1.0 - smoothstep( 0.015, 0.05 + px * 0.8, crackT.r ) );
    crack = max( crack, shattered * ( 1.0 - smoothstep( 0.03, 0.1 + px * 2.0, crackT.g ) ) * 0.8 );
    crack *= smoothstep( 0.2, 0.03, px );

    vec3 stone = mix( vec3( 0.082, 0.09, 0.132 ), vec3( 0.235, 0.222, 0.25 ), clamp( mid.a * 0.55 + tone * 0.75 - 0.18, 0.0, 1.0 ) );
    // 少數幾塊換過的石頭：偏藍灰、偏褐
    stone *= mix( vec3( 1.0 ), rnd( id + 5.5 ) < 0.5 ? vec3( 0.78, 0.94, 1.18 ) : vec3( 1.16, 0.98, 0.8 ), step( 0.72, rnd( id + 2.2 ) ) );
    stone *= mix( 1.0, 0.8 + 0.42 * crackT.b, broken );
    stone *= ( 0.52 + 0.86 * dA.b ) * ( 0.74 + 0.48 * dB.b );
    // 缺口、磨亮的邊
    stone = mix( stone, stone * 0.62, crackT.a * step( 0.4, fate ) * 0.8 );
    stone += vec3( 0.075, 0.07, 0.066 ) * smoothstep( 0.05, 0.12, edge ) * smoothstep( 0.27, 0.12, edge ) * ( 0.35 + dB.b );
    stone *= 1.0 - crack * 0.82;
    vec3 joint = vec3( 0.016, 0.015, 0.02 );
    // 越往外、石縫裡的青苔越多
    float moss = smoothstep( 22.0, 42.0, R ) * smoothstep( 0.42, 0.7, mid.a + ( dA.a - 0.5 ) * 0.7 );
    joint = mix( joint, uEarth * 0.8, moss );
    stone = mix( stone, uEarth * ( 0.5 + dB.b ), moss * smoothstep( 0.2, 0.03, edge ) * 0.75 );
    stone = mix( stone, joint, gap );
    stone *= 0.62 + 0.38 * smoothstep( 8.0, 20.0, R );

    vec2 micro = ( dA.rg * 2.0 - 1.0 ) * 0.34 + ( dB.rg * 2.0 - 1.0 ) * 0.24;
    vec2 tilt = ( vec2( rnd( id + 4.1 ), rnd( id + 9.6 ) ) - 0.5 ) * 0.055;
    vec2 bump = micro + tilt + lean * 6.0 * bevel * ( 1.0 - bevel ) * 0.4 * smoothstep( 0.2, 0.03, px );
    gRough = mix( 0.52, 0.86, clamp( dB.a * 0.6 + ( 1.0 - dA.b ) * 0.5, 0.0, 1.0 ) );
    gRough = mix( gRough, 0.97, max( gap, crack ) );
    gMetal = 0.0;
    gShade = mix( 1.0, 0.45, gap ) * ( 0.7 + 0.3 * smoothstep( 0.0, 0.16, edge ) );

    // ── 拋光的黑石環帶，兩邊鑲金條 ──
    float inBand = -1.0;
    float bandAt = 0.0;
    const vec2 BANDS[ 4 ] = vec2[ 4 ]( vec2( 9.7, 0.78 ), vec2( 20.35, 0.74 ), vec2( 32.05, 1.08 ), vec2( 47.9, 1.32 ) );
    for ( int i = 0; i < 4; i++ ) {
      float d = BANDS[ i ].y - abs( R - BANDS[ i ].x );
      if ( d > inBand ) {
        inBand = d;
        bandAt = BANDS[ i ].x;
      }
    }
    float band = smoothstep( -pr * 0.6, pr * 0.6, inBand );
    if ( band > 0.0 ) {
      float pieces = floor( TAU * bandAt / 2.6 );
      float joinAt = abs( fract( turn * pieces ) - 0.5 ) * TAU * R / pieces;
      joinAt = TAU * R / pieces * 0.5 - joinAt;
      float seam = 1.0 - smoothstep( 0.008, 0.02 + pt * 0.7, joinAt );
      seam *= min( 1.0, 0.05 / max( pt, 0.001 ) );
      float trim = 1.0 - smoothstep( 0.11 - pr * 0.6, 0.11 + pr * 0.6, inBand );
      trim *= min( 1.0, 0.22 / max( pr, 0.001 ) );
      float rim = max( 1.0 - smoothstep( 0.0, 0.025 + pr * 0.6, inBand ), 1.0 - smoothstep( 0.0, 0.018 + pr * 0.6, abs( inBand - 0.13 ) ) ) * min( 1.0, 0.05 / max( pr, 0.001 ) );
      vec4 marble = texture2D( uCracks, P * 0.31 + 0.5 );
      vec3 black = mix( vec3( 0.022, 0.024, 0.038 ), vec3( 0.055, 0.056, 0.078 ), dA.a );
      black += vec3( 0.1, 0.09, 0.1 ) * ( 1.0 - smoothstep( 0.0, 0.12, marble.r ) ) * dB.a;
      vec3 gold = vec3( 0.86, 0.56, 0.24 ) * ( 0.62 + 0.5 * dB.b );
      vec3 inlay = mix( black, gold, trim ) * ( 1.0 - 0.85 * max( rim, seam * ( 1.0 - trim ) ) );
      // 踩了很久：有幾段磨花、蓋著灰
      float dusty = smoothstep( 0.5, 0.78, mid.a * 0.6 + dA.a * 0.5 );
      stone = mix( stone, mix( inlay, stone, dusty * 0.35 * ( 1.0 - trim ) ), band );
      gRough = mix( gRough, mix( mix( 0.2, 0.36, dB.a ), 0.3 + 0.25 * dB.a, trim ) + dusty * 0.22, band );
      gMetal = trim * band;
      bump = mix( bump, micro * mix( 0.14, 0.3, trim ), band );
      gShade = mix( gShade, 1.0 - 0.5 * rim, band );
      gap = mix( gap, rim, band );
    }

    // ── 發光的刻紋 ──
    {
      // 同心圓：半徑、線寬、亮度、是不是虛線
      const vec4 RINGS[ 10 ] = vec4[ 10 ](
        vec4( 9.35, 0.17, 1.0, 0.0 ), vec4( 10.05, 0.05, 0.7, 0.0 ), vec4( 14.0, 0.06, 0.6, 1.0 ), vec4( 20.1, 0.12, 0.95, 0.0 ), vec4( 20.65, 0.045, 0.6, 0.0 ),
        vec4( 25.6, 0.055, 0.55, 1.0 ), vec4( 31.4, 0.13, 0.95, 0.0 ), vec4( 36.4, 0.045, 0.55, 0.0 ), vec4( 48.0, 0.2, 1.0, 0.0 ), vec4( 48.75, 0.06, 0.7, 0.0 )
      );
      float dash = smoothstep( 0.0, 0.05, 0.31 - abs( fract( turn * floor( TAU * 20.0 / 1.8 ) ) - 0.5 ) );
      for ( int i = 0; i < 10; i++ ) ink( abs( R - RINGS[ i ].x ), RINGS[ i ].y, RINGS[ i ].z * mix( 1.0, dash, RINGS[ i ].w ), pr );
      float turn1 = fract( turn );
      // 刻度：一圈 72 格，每六格一根長的
      if ( abs( R - 32.0 ) < 1.4 || abs( R - 47.4 ) < 1.4 ) {
        float t = turn1 * 72.0;
        float n = floor( t + 0.5 );
        float major = 1.0 - step( 0.5, mod( n, 6.0 ) );
        float side = abs( t - n ) / 72.0 * TAU * R;
        vec2 span = R < 40.0 ? vec2( 31.4, mix( 31.95, 32.75, major ) ) : vec2( mix( 47.45, 46.85, major ), 48.0 );
        float past = max( max( span.x - R, R - span.y ), 0.0 );
        ink( length( vec2( side, past ) ), mix( 0.05, 0.1, major ), mix( 0.6, 1.0, major ), pt );
      }
      // 放射狀的線
      if ( R > 9.6 && R < 31.8 ) {
        float inner = step( R, 20.35 );
        float t = turn1 * 12.0 + ( 1.0 - inner ) * 0.5;
        float side = abs( fract( t + 0.5 ) - 0.5 ) / 12.0 * TAU * R;
        vec2 span = mix( vec2( 21.15, 30.9 ), vec2( 10.6, 19.5 ), inner );
        ink( length( vec2( side, max( max( span.x - R, R - span.y ), 0.0 ) ) ), 0.05, 0.5, pt );
      }
      // 星座：每個方向幾顆星連成線
      if ( R > 14.4 && R < 19.6 ) {
        float t = turn1 * ${STARS}.0;
        float a = ( fract( t ) - 0.5 ) / ${STARS}.0 * TAU;
        vec2 q = vec2( sin( a ), cos( a ) ) * R;
        for ( int i = 0; i < ${STROKES}; i++ ) {
          vec4 s = texelFetch( uStrokes, ivec2( i, int( t ) ), 0 );
          ink( segment( q, s ), 0.035, 0.5, px );
          ink( min( length( q - s.xy ), length( q - s.zw ) ), 0.26, 1.0, px );
        }
      }
      // 符文：裡外兩圈
      float runeAt = R < 29.0 ? ${RUNE_IN_AT.toFixed(1)} : ${RUNE_OUT_AT.toFixed(1)};
      if ( abs( R - runeAt ) < 1.3 ) {
        float n = R < 29.0 ? ${RUNES_IN}.0 : ${RUNES_OUT}.0;
        float t = turn1 * n;
        float a = ( fract( t ) - 0.5 ) / n * TAU;
        vec2 q = vec2( sin( a ) * R, cos( a ) * R - runeAt );
        int line = int( t ) + ${STARS} + ( R < 29.0 ? 0 : ${RUNES_IN} );
        for ( int i = 0; i < ${STROKES}; i++ ) ink( segment( q, texelFetch( uStrokes, ivec2( i, line ), 0 ) ), 0.075, 0.8, px );
      }
      // 刻出來的溝：線的兩旁石頭暗一圈
      stone *= 1.0 - 0.55 * smoothstep( 0.45, 0.95, gHalo );
    }

    // ── 外圈的泥土：從石縫開始漫上來 ──
    float soil = texture2D( uMeadow, P / ${(ISLAND * 2 + 2).toFixed(1)} + 0.5 ).r;
    soil = smoothstep( 0.3, 0.58, soil + ( dA.b - 0.5 ) * 0.5 * step( 0.02, soil ) + gap * 0.3 * step( 0.05, soil ) );
    vec3 earth = mix( vec3( 0.03, 0.026, 0.024 ), uEarth, 0.35 + 0.5 * dA.a ) * ( 0.45 + dB.b );
    stone = mix( stone, earth, soil );
    gRough = mix( gRough, 0.95, soil );
    gMetal *= 1.0 - soil;
    gCore *= 1.0 - soil;
    bump = mix( bump, micro * 1.4, soil );

    // ── 剛下過雨：低的地方一灘一灘的水，石縫先滿；水窪旁邊的石頭是濕的（深一點、會反光） ──
    float pool = wide.a * 0.55 + mid.b * 0.62 + ( dA.a - 0.5 ) * 0.1 - ( tone - 0.5 ) * 0.07 + gap * 0.1;
    gWet = smoothstep( 0.57, 0.68, pool ) * ( 1.0 - soil );
    float damp = smoothstep( 0.3, 0.58, pool ) * ( 1.0 - soil );
    stone *= 1.0 - 0.3 * damp;
    gRough = mix( gRough, 0.34 + 0.14 * dB.a, damp * 0.85 * ( 1.0 - max( gap, crack ) * 0.7 ) );
    bump *= 1.0 - 0.35 * damp;

    // ── 預告 ──
    vec4 tele = texture2D( uTele, vec2( P.x, -P.y ) / uTeleSpan + 0.5 );
    gDanger = clamp( tele.a, 0.0, 1.0 );
    gTele = teleTone( tele.rgb ) * ( 1.0 + 0.5 * gDanger );
    gWet *= 1.0 - gDanger;
    gDry = soil;

    bump = mix( bump, tilt * 0.06 + micro * 0.035, gWet );
    gNormal = normalize( vec3( bump.x, 1.0, bump.y ) );
    gRough = mix( gRough, 0.13, gWet );
    gRough = mix( gRough, 0.9, gDanger );
    gMetal *= 1.0 - gDanger;

    // 腳下的影子：巨像的基座、每個角色
    gShade *= 1.0 - 0.62 * exp( -max( R - 8.6, 0.0 ) * 0.85 );
    for ( int i = 0; i < 4; i++ ) {
      vec2 d = P - uHeroes[ i ].xy;
      gShade *= 1.0 - uHeroes[ i ].z * 0.6 * exp( -dot( d, d ) * 5.0 );
    }
    diffuseColor.rgb = stone * mix( 1.0, 0.46, gWet ) * mix( 1.0, 0.42, gDanger );
  }
`

/** 接在 `lights_fragment_maps` 後面：反射換成真正的倒影 */
const reflection = /* glsl */ `
  #ifdef MIRROR
    if ( uMirrorOn > 0.0 ) {
      vec4 m = uMirrorM * vec4( vGround.x, 0.0, vGround.y, 1.0 );
      vec2 muv = m.xy / m.w + gNormal.xz * mix( 0.045, 0.014, gWet );
      float blur = clamp( sqrt( gRough ) * 6.4 - 2.3, 0.0, 5.0 );
      vec3 seen = textureLod( uMirror, muv, blur ).rgb;
      seen /= 1.0 + max( max( seen.r, max( seen.g, seen.b ) ) - 0.8, 0.0 ) * 0.7;
      radiance = mix( radiance, seen, uMirrorOn * ( 1.0 - gDry ) );
    }
  #else
    // 沒有倒影的畫質：濕的地方朝反射的方向再讀一次火光，火底下的水窪才會跟著亮
    {
      vec3 up = normalize( ( vec4( reflect( -geometryViewDir, normal ), 0.0 ) * viewMatrix ).xyz );
      radiance += spillAt( vGround + up.xz / max( up.y, 0.16 ) * 0.9, 1.4 ) * 0.5;
    }
  #endif
  radiance *= 1.0 - gDanger * 0.92;
`

/** 發光的刻紋的筆畫：每個人看到的都一樣 */
function strokes(): DataTexture {
  const rows = STARS + RUNES_IN + RUNES_OUT
  const data = new Float32Array(rows * STROKES * 4).fill(1e4)
  let seed = 7
  const rnd = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  const put = (row: number, i: number, x0: number, y0: number, x1: number, y1: number) => data.set([x0, y0, x1, y1], (row * STROKES + i) * 4)
  for (let k = 0; k < STARS; k++) {
    const stars: [number, number][] = []
    const n = 3 + Math.floor(rnd() * 3)
    for (let i = 0; i < n; i++) {
      const a = (rnd() - 0.5) * 0.36
      const r = 15.2 + rnd() * 3.6
      stars.push([Math.sin(a) * r, Math.cos(a) * r])
    }
    for (let i = 1; i < n; i++) put(k, i - 1, ...stars[i - 1], ...stars[i])
  }
  for (let k = 0; k < RUNES_IN + RUNES_OUT; k++) {
    const n = 2 + Math.floor(rnd() * 3)
    for (let i = 0; i < n; i++) put(STARS + k, i, (rnd() - 0.5) * 1.1, (rnd() - 0.5) * 1.5, (rnd() - 0.5) * 1.1, (rnd() - 0.5) * 1.5)
  }
  const texture = new DataTexture(data, STROKES, rows, RGBAFormat, FloatType)
  texture.minFilter = texture.magFilter = NearestFilter
  texture.needsUpdate = true
  return texture
}

/** 哪裡是草地（一格大約 30 公分，邊緣的細節在著色器裡加） */
function meadowMap(): DataTexture {
  const size = 384
  const span = ISLAND * 2 + 2
  const data = new Uint8Array(size * size)
  for (let j = 0; j < size; j++) {
    const z = ((j + 0.5) / size - 0.5) * span
    for (let i = 0; i < size; i++) data[j * size + i] = meadow(((i + 0.5) / size - 0.5) * span, z) * 255
  }
  const texture = new DataTexture(data, size, size, RedFormat, UnsignedByteType)
  texture.minFilter = texture.magFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}

export class Floor {
  readonly mesh: Mesh
  readonly material: MeshStandardMaterial
  private readonly uniforms: Record<string, { value: unknown }>
  private readonly textures: DataTexture[]

  /** `heroes` 是角色的位置（x、z、在不在），每一格由 `World.update` 填 */
  constructor(tele: Texture, maps: StoneMaps, heroes: Vector3[], earth: Color, mirror: Mirror | null) {
    const lines = strokes()
    const soil = meadowMap()
    this.textures = [lines, soil]
    this.uniforms = {
      uTele: { value: tele },
      uTeleSpan: { value: TELE_SPAN },
      uDetail: { value: maps.detail },
      uCracks: { value: maps.cracks },
      uMeadow: { value: soil },
      uStrokes: { value: lines },
      uHeroes: { value: heroes },
      uEarth: { value: earth },
      uTime: { value: 0 },
    }
    if (mirror) {
      this.uniforms.uMirror = { value: mirror.texture }
      this.uniforms.uMirrorM = { value: mirror.matrix }
      this.uniforms.uMirrorOn = mirror.amount
    }
    this.material = new MeshStandardMaterial({ emissive: new Color(1, 1, 1) })
    if (mirror) this.material.defines = { ...this.material.defines, MIRROR: '' }
    this.material.onBeforeCompile = (shader) => {
      // 預告蓋住的地方霧淡一點：遠處的紅圈也要看得清楚
      // 火光也一樣：預告蓋住的地方照不太亮，紅圈才不會被旁邊的火洗掉
      breathe(shader, { less: '1.0 - 0.7 * gDanger', fire: 'spillAt( vGround + gNormal.xz * 1.5, 0.4 ) * gShade * ( 1.0 - 0.75 * gDanger )' })
      Object.assign(shader.uniforms, this.uniforms)
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vGround;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;')
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${pars}`)
        .replace('#include <map_fragment>', surface)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = gMetal;')
        .replace('#include <normal_fragment_maps>', 'normal = normalize( ( viewMatrix * vec4( gNormal, 0.0 ) ).xyz );')
        .replace(
          '#include <emissivemap_fragment>',
          // 刻紋的光一波一波往外流
          `float flow = 0.72 + 1.1 * pow( 0.5 + 0.5 * sin( length( vGround ) * 0.4 - uTime * 1.5 ), 8.0 );
          totalEmissiveRadiance *= ( gCore * 1.7 + gHalo * 0.2 ) * flow;
          totalEmissiveRadiance += gTele;`,
        )
        .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>\n${reflection}`)
        .replace(
          '#include <aomap_fragment>',
          // 光源在水面上的反光收一點：有倒影時月亮已經映在上面了，再加一團就爆掉
          `float hot = max( reflectedLight.directSpecular.r, max( reflectedLight.directSpecular.g, reflectedLight.directSpecular.b ) );
          reflectedLight.directSpecular *= ( 1.0 - gWet * 0.6 ) / ( 1.0 + max( hot - 0.35, 0.0 ) * 1.4 );
          reflectedLight.indirectDiffuse *= gShade;
          reflectedLight.indirectSpecular *= gShade;
          reflectedLight.directDiffuse *= mix( 1.0, gShade, 0.5 );`,
        )
    }
    this.mesh = new Mesh(new CircleGeometry(ISLAND, 128), this.material)
    this.mesh.rotation.x = -Math.PI / 2
    this.mesh.receiveShadow = true
  }

  /** `glow` 是刻紋現在的顏色和亮度 */
  update(time: number, glow: Color) {
    this.uniforms.uTime.value = time
    this.material.emissive.copy(glow)
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.material.dispose()
    for (const t of this.textures) t.dispose()
  }
}
