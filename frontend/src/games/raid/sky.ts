// 天空：漸層、星星、銀河、極光、月亮（第三階段是日蝕）、地平線上一堆一堆的積雲。
// 天空佔畫面一半以上，貴的東西都先畫成貼圖，畫面上每個像素只要查幾次：
//   - 雲（`banks`）：開場時畫一次「每個方向的雲有多厚、表面往哪邊斜」，怎麼打光每一格照月亮現在的位置算
//   - 極光（`aurora`）：每一格畫在一張小圖上（沒有極光的階段不畫）
//   - 星雲、銀河、卷雲（`veil`）、月亮的表面（`moon`）：開場時各畫一次
// 雲的貼圖是把地平線那一圈攤平（橫的是方位、直的是仰角）；極光和星雲是從頭頂往下看的一個圓（正中央是天頂、邊緣是地平線），沒有接縫。
import { BackSide, ClampToEdgeWrapping, HalfFloatType, LinearFilter, Mesh, PlaneGeometry, ShaderMaterial, SphereGeometry, WebGLRenderTarget, type Color, type Vector3, type WebGLRenderer } from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import type { Quality } from './spec'
import { drawTexture, TILING } from './stone'

/** 天空用到的顏色和強度；`World` 換階段時直接改裡面的值 */
export type SkyTone = {
  top: Color
  mid: Color
  horizon: Color
  moonDir: Vector3
  moonColor: Color
  auroraA: Color
  auroraB: Color
  cloudLit: Color
  cloudDark: Color
}

/** 雲的貼圖涵蓋的仰角（方向的 y） */
const LOW = -0.1
const HIGH = 0.56
/** 從頭頂往下看的那種貼圖：地平線在離中心多遠的地方 */
const DOME = 0.45

/** 三檔畫質：雲的貼圖一圈幾個像素、極光一邊幾個像素 */
const DETAIL: Record<Quality, { banks: number; aurora: number }> = {
  low: { banks: 2048, aurora: 160 },
  medium: { banks: 3072, aurora: 224 },
  high: { banks: 4096, aurora: 320 },
}

const NOISE3 = /* glsl */ `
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
    for ( int i = 0; i < 5; i++ ) {
      s += a * noise3( p );
      p = p * 2.03 + 11.7;
      a *= 0.5;
    }
    return s;
  }
`
/** 一格放一顆圓圓的雲團，重疊的地方取比較凸的那顆 */
const PUFFS = /* glsl */ `
  float puffs( vec2 q, int period, uint seed ) {
    vec2 p = q * float( period );
    ivec2 i = ivec2( floor( p ) );
    vec2 f = fract( p );
    float top = 0.0;
    for ( int y = -1; y <= 1; y++ ) for ( int x = -1; x <= 1; x++ ) {
      ivec2 c = i + ivec2( x, y );
      vec2 at = vec2( x, y ) + vec2( cellHash( c, period, seed ), cellHash( c, period, seed + 1u ) ) - f;
      float r = 0.72 + 0.5 * cellHash( c, period, seed + 2u );
      top = max( top, 1.0 - dot( at, at ) / ( r * r ) );
    }
    return sqrt( max( top, 0.0 ) );
  }
`
/** 從頭頂往下看的貼圖：這一點是哪個方向 */
const FROM_DOME = /* glsl */ `
  vec3 fromDome( vec2 uv ) {
    vec2 p = ( uv - 0.5 ) / ${DOME};
    float r = dot( p, p );
    return vec3( 2.0 * p.x, 1.0 - r, 2.0 * p.y ) / ( 1.0 + r );
  }
`

/** 一顆一顆圓圓的雲團疊成的雲堆有多厚（0 以下沒有雲）；`back` 是比較遠、比較矮、一朵一朵分開的那一排 */
const bankFragment = (back: boolean) => /* glsl */ `
  ${TILING}
  ${PUFFS}
  float hill( float at, float wide ) {
    float k = ( vUv.x - at ) / wide;
    return exp( -k * k );
  }
  void main() {
    float h = mix( ${LOW}, ${HIGH}, vUv.y );
    // 橫直同樣大小的座標（一圈是 1）
    vec2 q = vec2( vUv.x, h / 6.2832 );
    vec2 warp = vec2( layered( q + 0.31, 26, 3u, 3 ), layered( q + 0.67, 26, 9u, 3 ) ) - 0.5;
    q += warp * 0.012;
    // 每個方位的雲堆多高
    float rise = layered( vec2( vUv.x, 0.137 ), ${back ? 11 : 6}, ${back ? '29u' : '17u'}, 3 );
    // 構圖：從出生點看過去（0.5 是正前方），巨像右後方一大堆、左後方一小堆，正後方留給月亮
    ${back ? '' : 'rise += 0.4 * hill( 0.582, 0.046 ) + 0.26 * hill( 0.408, 0.036 ) - 0.16 * hill( 0.497, 0.03 );'}
    float top = ${back ? '-0.03 + 0.2 * smoothstep( 0.36, 0.74, rise )' : '-0.07 + 0.52 * pow( smoothstep( 0.36, 0.9, rise ), 1.2 )'};
    // 大的雲團決定形狀，小的只在表面上多一點起伏
    float lumps = ( puffs( q, ${back ? 58 : 27}, 101u ) - 0.66 ) * 1.35;
    lumps += ( puffs( q, ${back ? 121 : 62}, 211u ) - 0.62 ) * 0.6;
    lumps += ( puffs( q, ${back ? 250 : 137}, 307u ) - 0.6 ) * 0.21;
    lumps += ( layered( q, ${back ? 300 : 210}, 401u, 3 ) - 0.5 ) * 0.2;
    float t = ( top - h ) / ${back ? '0.075' : '0.14'} + lumps;
    // 綠：在兩團中間的縫裡（0）還是凸出來的地方（1）
    gl_FragColor = vec4( min( t, 4.0 ), clamp( 0.62 + lumps * 0.62, 0.0, 1.0 ), 0.0, 1.0 );
  }
`
/** 從厚度算表面往哪邊斜。結果：紅是厚度、綠藍是往右和往上的斜度、透明度是在縫裡還是凸出來 */
const slopeFragment = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tIn;
  uniform float uTexel;
  void main() {
    vec4 c = texture2D( tIn, vUv );
    float ty = uTexel * 6.2832 / ${(HIGH - LOW).toFixed(3)};
    // 三種大小的範圍加起來：大的決定一團一團圓圓的樣子，小的只留一點（全照小的算會硬得像石頭）
    vec2 slope = vec2( 0.0 );
    for ( int i = 0; i < 3; i++ ) {
      float r = i == 0 ? 1.0 : i == 1 ? 5.0 : 14.0;
      float dx = texture2D( tIn, vUv + vec2( uTexel * r, 0.0 ) ).r - texture2D( tIn, vUv - vec2( uTexel * r, 0.0 ) ).r;
      float dy = texture2D( tIn, vUv + vec2( 0.0, ty * r ) ).r - texture2D( tIn, vUv - vec2( 0.0, ty * r ) ).r;
      slope += vec2( dx, dy ) / ( 2.0 * uTexel * r * 6.2832 ) * ( i == 0 ? 0.016 : i == 1 ? 0.03 : 0.045 );
    }
    gl_FragColor = vec4( c.r, clamp( slope, -6.0, 6.0 ), c.g );
  }
`

/** 紅是星雲、綠是銀河、藍是高空的卷雲、透明度是銀河裡的暗帶 */
const veilFragment = /* glsl */ `
  varying vec2 vUv;
  ${NOISE3}
  ${FROM_DOME}
  void main() {
    vec3 d = fromDome( vUv );
    float nebula = smoothstep( 0.42, 0.85, fbm3( d * 2.4 ) );
    // 銀河：繞過頭頂的一條帶子，中間有一道一道的暗帶
    float b = dot( d, vec3( 0.551, -0.067, -0.832 ) );
    float grain = smoothstep( 0.3, 0.75, fbm3( d * 6.0 + 4.0 ) );
    float milky = exp( -b * b * 34.0 ) * ( 0.1 + 0.5 * grain ) + exp( -b * b * 170.0 ) * ( 0.12 + 0.4 * grain );
    float dust = smoothstep( 0.46, 0.66, fbm3( d * vec3( 5.0, 9.0, 5.0 ) + 9.0 ) ) * exp( -b * b * 110.0 );
    // 卷雲：很高很薄，被風拉成一絲一絲
    vec2 q = d.xz / ( max( d.y, 0.0 ) + 0.2 );
    q = mat2( 0.83, 0.56, -0.56, 0.83 ) * q;
    q += ( vec2( noise3( vec3( q * 0.9, 1.0 ) ), noise3( vec3( q * 0.9, 7.0 ) ) ) - 0.5 ) * 0.5;
    float wisp = fbm3( vec3( q.x * 0.55, q.y * 3.4, 2.0 ) ) * 0.6 + fbm3( vec3( q * vec2( 0.4, 1.1 ), 5.0 ) ) * 0.4;
    float cirrus = smoothstep( 0.46, 0.78, wisp ) * smoothstep( 0.02, 0.24, d.y );
    gl_FragColor = vec4( nebula, clamp( milky * ( 1.0 - dust * 0.9 ), 0.0, 1.0 ), cirrus, dust );
  }
`

/** 月亮的表面：月海（暗的平原）、大大小小的坑、少數幾個往外噴的亮紋。紅是亮度 */
const moonFragment = /* glsl */ `
  ${TILING}
  float craters( vec2 s, int period, uint seed, float some ) {
    vec2 p = s * float( period );
    ivec2 i = ivec2( floor( p ) );
    vec2 f = fract( p );
    float h = 0.0;
    for ( int y = -1; y <= 1; y++ ) for ( int x = -1; x <= 1; x++ ) {
      ivec2 c = i + ivec2( x, y );
      float pick = cellHash( c, period, seed );
      if ( pick > some ) continue;
      vec2 at = vec2( x, y ) + vec2( cellHash( c, period, seed + 1u ), cellHash( c, period, seed + 2u ) ) - f;
      float r = 0.22 + 0.5 * cellHash( c, period, seed + 3u );
      float k = length( at ) / r;
      h += ( smoothstep( 1.0, 0.3, k ) * -1.0 + exp( -pow( ( k - 1.0 ) / 0.2, 2.0 ) ) * 0.75 ) * r;
    }
    return h;
  }
  float relief( vec2 s ) {
    return craters( s, 7, 11u, 0.4 ) * 1.0 + craters( s, 15, 23u, 0.5 ) * 0.55 + craters( s, 33, 37u, 0.6 ) * 0.28 + craters( s, 70, 53u, 0.6 ) * 0.14;
  }
  void main() {
    vec2 p = ( vUv * 2.0 - 1.0 ) * 1.02;
    float r2 = min( dot( p, p ), 0.999 );
    vec3 n = vec3( p, sqrt( 1.0 - r2 ) );
    vec2 s = vec2( atan( n.x, n.z ), asin( n.y ) ) / 6.2832 + 0.5;
    vec2 warp = vec2( layered( s, 9, 71u, 3 ), layered( s, 9, 83u, 3 ) ) - 0.5;
    float sea = smoothstep( 0.44, 0.58, layered( s + warp * 0.06, 7, 91u, 4 ) );
    vec2 tilt = vec2( 0.0022, 0.0026 );
    float slope = relief( s + tilt ) - relief( s - tilt );
    float tone = mix( 0.98, 0.5, sea ) + ( layered( s, 48, 97u, 3 ) - 0.5 ) * 0.22;
    // 一個年輕的大坑，往外噴出亮的條紋
    vec2 young = s - vec2( 0.545, 0.42 );
    float ray = pow( valueNoise( vec2( atan( young.y, young.x ) / 6.2832 + 0.5, 0.2 ), 26, 131u ), 2.0 );
    tone += ray * 0.45 * exp( -length( young ) * 22.0 ) + 0.3 * smoothstep( 0.012, 0.004, length( young ) );
    float v = tone * ( 1.0 + slope * 1.7 * ( 1.0 - sea * 0.45 ) );
    // 邊緣暗一點，看得出是一顆球
    v *= 0.5 + 0.5 * pow( n.z, 0.4 );
    gl_FragColor = vec4( clamp( v * 0.72, 0.0, 1.0 ), sea, 0.0, 1.0 );
  }
`

/** 極光：天上掛著四道會飄的簾子，從下往上一層一層疊起來看。紅是下緣（綠光那一段）、綠是上緣（紫光那一段） */
const auroraFragment = /* glsl */ `
  varying vec2 vUv;
  uniform float uTime;
  ${FROM_DOME}
  float hash1( float n ) {
    return fract( sin( n * 12.9898 ) * 43758.5453 );
  }
  float noise1( float x ) {
    float i = floor( x );
    float f = fract( x );
    return mix( hash1( i ), hash1( i + 1.0 ), f * f * ( 3.0 - 2.0 * f ) );
  }
  void main() {
    vec3 d = fromDome( vUv );
    if ( d.y < 0.015 ) {
      gl_FragColor = vec4( 0.0 );
      return;
    }
    float dither = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
    vec2 sum = vec2( 0.0 );
    for ( int i = 0; i < 20; i++ ) {
      float t = ( float( i ) + dither ) / 20.0;
      // 簾子從 1 掛到 2.1 那麼高；這個高度的平面上，視線穿過哪裡
      vec2 q = d.xz * ( 1.0 + t * 1.1 ) / ( d.y + 0.1 );
      float glow = 0.0;
      for ( int k = 0; k < 4; k++ ) {
        float f = float( k );
        float x = q.x * ( k == 1 ? 0.8 : 1.0 ) + f * 7.3;
        float wave = sin( x * 0.5 + uTime * 0.045 ) * 1.0 + sin( x * 1.25 - uTime * 0.075 ) * 0.42 + sin( x * 2.9 + uTime * 0.12 ) * 0.13;
        float s = q.y - ( k == 0 ? -1.9 : k == 1 ? -4.4 : k == 2 ? 2.6 : 6.0 ) - wave;
        float ray = 0.3 + 0.7 * noise1( x * 6.5 + uTime * 0.22 ) * ( 0.55 + 0.45 * noise1( x * 23.0 - uTime * 0.5 ) );
        float fold = smoothstep( 0.12, 0.75, noise1( x * 0.42 - uTime * 0.025 + 3.0 ) );
        // 簾子有正反面：靠裡面那一側收得很快、外側拖得長
        glow += exp( -abs( s ) * ( s > 0.0 ? 9.0 : 3.6 ) ) * ray * fold;
      }
      sum += glow * vec2( exp( -t * 4.2 ) * smoothstep( 0.0, 0.06, t ), smoothstep( 0.05, 0.4, t ) * exp( -t * 2.1 ) );
    }
    gl_FragColor = vec4( sum / 20.0 * smoothstep( 0.02, 0.22, d.y ), 0.0, 1.0 );
  }
`

const quadVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4( position.xy, 0.0, 1.0 );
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
/** 參商一起在天上：左半邊被火映紅、右半邊是冰的藍，中間一道彎彎曲曲的交界。天空和雲海用同一道，地平線才接得起來 */
const HALVES = /* glsl */ `
  uniform float uHalf;
  vec3 halves( vec3 d ) {
    float side = smoothstep( -0.3, 0.3, d.x + 0.1 * sin( d.y * 5.0 ) + 0.05 * sin( d.y * 13.0 + d.z * 3.0 ) );
    return mix( vec3( 1.0 ), mix( vec3( 1.62, 0.66, 0.42 ), vec3( 0.42, 0.86, 1.6 ), side ), uHalf );
  }
`
/** 月亮的半徑（弧度） */
const MOON = 0.105
const skyFragment = /* glsl */ `
  uniform vec3 uTop;
  uniform vec3 uMid;
  uniform vec3 uHorizon;
  uniform vec3 uMoonDir;
  uniform vec3 uMoonColor;
  uniform vec3 uAuroraA;
  uniform vec3 uAuroraB;
  uniform vec3 uCloudLit;
  uniform vec3 uCloudDark;
  uniform float uStars;
  uniform float uAurora;
  uniform float uEclipse;
  uniform float uDim;
  uniform float uTime;
  uniform sampler2D tFront;
  uniform sampler2D tBack;
  uniform sampler2D tVeil;
  uniform sampler2D tAurora;
  uniform sampler2D tMoon;
  varying vec3 vDir;
  ${NOISE3}
  ${HALVES}

  // 一排雲：\`at\` 是貼圖上的位置、\`light\` 是月亮在這塊雲看來的方向（右、上、朝向我們）、\`to\` 是貼圖上往月亮走一小步
  vec4 bank( sampler2D map, vec2 at, vec3 light, vec2 to, float near, float lift ) {
    vec4 s = texture2D( map, at );
    float a = smoothstep( 0.0, 0.17, s.r );
    if ( a <= 0.0 ) return vec4( 0.0 );
    vec3 n = normalize( vec3( -s.g, -s.b, 1.0 ) );
    float shadow = max( texture2D( map, at + to ).r * 0.75 + texture2D( map, at + to * 2.7 ).r * 0.45 - s.r * 1.1, 0.0 );
    float open = smoothstep( 0.1, 0.95, s.a );
    // 雲會透光：背光的那一面不會全黑
    float sun = smoothstep( -0.95, 0.95, dot( n, light ) ) * exp( -shadow * 0.7 ) * ( 0.45 + 0.55 * open );
    vec3 c = mix( uCloudDark, uCloudLit, clamp( sun + lift, 0.0, 1.0 ) );
    // 上面的天光、邊緣薄的地方透出來的銀邊
    c += uMid * 0.2 * ( 0.5 + 0.5 * n.y ) * open;
    c += uMoonColor * near * ( exp( -s.r * 5.0 ) * 1.3 + sun * 0.75 );
    return vec4( c, a );
  }

  void main() {
    vec3 d = normalize( vDir );
    float h = d.y;
    vec3 col = mix( uHorizon, uMid, smoothstep( -0.06, 0.3, h ) );
    col = mix( col, uTop, smoothstep( 0.2, 0.9, h ) );
    // 地平線以下只有環境貼圖看得到：當成暗的地面
    col *= mix( 0.3, 1.0, smoothstep( -0.22, -0.04, h ) );
    float facing = dot( d, uMoonDir );
    float md = distance( d, uMoonDir );
    vec2 dome = d.xz / ( 1.0 + max( h, -0.12 ) ) * ${DOME} + 0.5;
    vec4 veil = texture2D( tVeil, dome );

    col += uMid * veil.r * 0.7 * smoothstep( 0.05, 0.5, h );
    col += ( uMid * 0.7 + vec3( 0.2, 0.2, 0.32 ) ) * veil.g * uStars * 0.95 * smoothstep( 0.0, 0.3, h );

    // 星星：把方向切成小格子，少數格子裡有一顆；銀河裡比較密
    float dark = uStars * smoothstep( -0.02, 0.22, h ) * smoothstep( 0.06, 0.3, md );
    if ( dark > 0.01 ) {
      vec3 p = d * 150.0;
      vec3 c = floor( p );
      vec3 f = fract( p ) - 0.5;
      float hs = hash3( c );
      vec3 o = vec3( hash3( c + 1.3 ), hash3( c + 7.1 ), hash3( c + 3.7 ) ) - 0.5;
      float size = fract( hs * 91.0 );
      float star = smoothstep( 0.1 + 0.12 * size * size, 0.0, length( f - o * 0.6 ) ) * step( 0.974 - veil.g * 0.16, hs );
      float tw = 0.6 + 0.4 * sin( uTime * ( 1.0 + hs * 6.0 ) + hs * 40.0 );
      col += mix( vec3( 0.65, 0.82, 1.0 ), vec3( 1.0, 0.86, 0.68 ), fract( hs * 17.0 ) ) * star * tw * dark * ( 1.4 + 3.4 * size * size );
    }

    if ( uAurora > 0.001 && h > 0.0 ) {
      vec2 a = texture2D( tAurora, dome ).rg;
      col += ( uAuroraA * a.x * 6.2 + uAuroraB * a.y * 5.0 ) * uAurora;
    }

    // 月亮：表面是貼圖；「蝕」的時候是一個黑色的圓、周圍一圈日冕
    float disc = smoothstep( ${MOON}, ${MOON} - 0.0025, md );
    float glow = exp( -md * 6.5 ) * 0.34 + exp( -max( md - ${MOON}, 0.0 ) * 20.0 ) * 0.3;
    col += uMoonColor * glow * ( 1.0 - uEclipse * 0.35 );
    if ( md < 0.9 ) {
      vec3 right = normalize( cross( uMoonDir, vec3( 0.0, 1.0, 0.0 ) ) );
      vec2 p = vec2( dot( d, right ), dot( d, cross( right, uMoonDir ) ) ) / ${MOON};
      vec3 face = uMoonColor * texture2D( tMoon, clamp( p, -1.0, 1.0 ) * 0.49 + 0.5 ).r * 1.9;
      if ( uEclipse > 0.001 ) {
        float r = length( p );
        vec2 ring = p / max( r, 0.001 );
        float out1 = max( r - 1.0, 0.0 );
        // 日冕：長短不一、慢慢飄的光絲
        float streak = noise3( vec3( ring * 2.3, uTime * 0.04 ) ) * 0.6 + noise3( vec3( ring * 7.0, uTime * 0.07 + 4.0 ) ) * 0.4;
        float fine = 0.7 + 0.6 * noise3( vec3( ring * 26.0, out1 * 0.8 - uTime * 0.05 ) );
        float corona = exp( -out1 * mix( 6.5, 0.95, smoothstep( 0.25, 0.75, streak ) ) ) * fine;
        float rim = exp( -out1 * 30.0 );
        // 日珥：貼著邊緣竄出來的幾簇火
        float flame = smoothstep( 0.62, 0.85, noise3( vec3( ring * 4.6, 9.0 + uTime * 0.03 ) ) );
        flame *= exp( -out1 * ( 13.0 - 5.0 * noise3( vec3( ring * 19.0, uTime * 0.12 ) ) ) );
        // 鑽石環：月亮邊上漏出來的最後一點太陽
        float gem = distance( p, vec2( 0.6, 0.8 ) );
        vec3 light = uMoonColor * ( corona * 1.05 + rim * 1.9 ) + vec3( 1.0, 0.16, 0.12 ) * flame * 2.0;
        light += vec3( 1.0, 0.9, 0.78 ) * ( exp( -gem * 9.0 ) * 4.5 + exp( -gem * 2.6 ) * 0.5 );
        col += light * uEclipse * ( 1.0 - disc );
        face = mix( face, vec3( 0.004, 0.001, 0.004 ) + uMoonColor * 0.02 * smoothstep( 0.7, 1.0, r ), uEclipse );
      }
      col = mix( col, face, disc );
    }

    // 卷雲：靠近月亮的地方亮起來
    float near = pow( max( facing, 0.0 ), 5.0 );
    col += mix( uCloudDark * 0.4, uCloudLit * 0.7 + uMoonColor * near * 0.5, 0.35 + 0.65 * near ) * veil.b * 0.5 * ( 1.0 - disc * 0.7 );

    // 地平線上的兩排積雲
    if ( h > ${LOW} && h < ${HIGH} ) {
      float across = max( length( d.xz ), 0.001 );
      vec3 right = vec3( -d.z, 0.0, d.x ) / across;
      vec3 light = vec3( dot( uMoonDir, right ), dot( uMoonDir, cross( right, d ) ), -facing );
      vec2 at = vec2( atan( d.x, -d.z ) / 6.2832 + 0.5, ( h - ( ${LOW} ) ) / ${(HIGH - LOW).toFixed(3)} );
      vec2 to = normalize( light.xy + vec2( 0.0, 0.12 ) ) * vec2( 1.0 / 6.2832, 1.0 / ${(HIGH - LOW).toFixed(3)} );
      // 慢慢地飄過來又飄回去：構圖是擺好的，不能一直往同一邊飄走
      float drift = sin( uTime * 0.005 );
      // 雲的腳化進地平線的霧裡，和底下的雲海接在一起
      float mist = smoothstep( 0.13, 0.0, h );
      vec4 far = bank( tBack, at + vec2( drift * 0.011, 0.0 ), light, to * 0.012, near * 0.8, 0.1 );
      far.rgb = mix( far.rgb, uHorizon, 0.38 );
      col = mix( col, mix( far.rgb, uHorizon, mist * 0.95 ), far.a * 0.92 );
      vec4 close = bank( tFront, at + vec2( drift * 0.02, 0.0 ), light, to * 0.022, near, 0.0 );
      col = mix( col, mix( close.rgb, uHorizon, mist * 0.95 ), close.a );
    }
    if ( uHalf > 0.001 ) col *= halves( d );
    // 透明度告訴後製「這裡不要暈開」：日蝕的圓盤才會是黑的，不會被旁邊的日冕糊成橘色
    gl_FragColor = vec4( col * uDim, 1.0 - disc * uEclipse );
  }
`

/** 雲海的花樣：上下左右接得起來的雲團。紅是高低、綠藍是斜度、透明度是大片的深淺 */
const puffTileFragment = /* glsl */ `
  ${TILING}
  ${PUFFS}
  void main() {
    vec2 q = vUv + ( vec2( layered( vUv, 5, 3u, 3 ), layered( vUv, 5, 9u, 3 ) ) - 0.5 ) * 0.09;
    float h = layered( vUv, 3, 41u, 3 ) * 0.45 + puffs( q, 6, 101u ) * 0.32 + puffs( q, 14, 211u ) * 0.17 + puffs( q, 31, 307u ) * 0.09;
    gl_FragColor = vec4( h, layered( vUv, 4, 61u, 4 ), 0.0, 1.0 );
  }
`
const puffSlopeFragment = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tIn;
  uniform float uTexel;
  void main() {
    vec4 c = texture2D( tIn, vUv );
    float dx = texture2D( tIn, vUv + vec2( uTexel, 0.0 ) ).r - texture2D( tIn, vUv - vec2( uTexel, 0.0 ) ).r;
    float dy = texture2D( tIn, vUv + vec2( 0.0, uTexel ) ).r - texture2D( tIn, vUv - vec2( 0.0, uTexel ) ).r;
    vec2 slope = vec2( dx, dy ) / ( 2.0 * uTexel ) * 0.07;
    gl_FragColor = vec4( c.r, clamp( slope * 0.5 + 0.5, 0.0, 1.0 ), c.g );
  }
`
const seaVertex = /* glsl */ `
  varying vec3 vW;
  void main() {
    vec4 w = modelMatrix * vec4( position, 1.0 );
    vW = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`
const seaFragment = /* glsl */ `
  uniform vec3 uHorizon;
  uniform vec3 uMoonDir;
  uniform vec3 uMoonColor;
  uniform vec3 uCloudLit;
  uniform vec3 uCloudDark;
  uniform float uDim;
  uniform float uTime;
  uniform sampler2D tPuffs;
  varying vec3 vW;
  ${HALVES}
  void main() {
    vec3 ray = vW - cameraPosition;
    float dist = length( ray.xz );
    vec3 v = normalize( ray );
    // 兩種大小的雲團各自飄；凸起來的地方往鏡頭靠，看起來才是一團一團的
    vec2 a = vW.xz / 430.0 + uTime * vec2( 0.0008, 0.0003 );
    vec2 b = vW.xz / 157.0 + uTime * vec2( 0.0015, -0.0006 );
    vec2 lean = v.xz / max( -v.y, 0.16 ) * ( 0.6 - texture2D( tPuffs, a ).r ) * 20.0;
    vec4 big = texture2D( tPuffs, a + lean / 430.0 );
    vec4 small = texture2D( tPuffs, b + lean / 157.0 );
    // 越遠越平：遠處每個像素蓋住好幾團雲，再畫起伏就變成皺紋
    vec2 slope = ( ( big.gb - 0.5 ) * 2.2 + ( small.gb - 0.5 ) * 0.7 ) * mix( 1.0, 0.35, smoothstep( 80.0, 500.0, dist ) );
    vec3 n = normalize( vec3( -slope.x, 1.0, slope.y ) );
    float high = big.r * 0.7 + small.r * 0.3;
    float sun = smoothstep( 0.0, 0.95, dot( n, normalize( vec3( uMoonDir.x, 0.42, uMoonDir.z ) ) ) );
    float toMoon = pow( max( dot( v.xz, normalize( uMoonDir.xz ) ), 0.0 ), 7.0 );
    vec3 col = mix( uCloudDark, uCloudLit, clamp( sun * 0.85 + high * 0.6 - 0.42, 0.0, 1.0 ) );
    col *= 0.5 + 0.75 * smoothstep( 0.2, 0.75, high );
    col += uMoonColor * toMoon * sun * sun * 0.45;
    // 照到月光的那一片到最遠的地方也要化進地平線，天和海之間才不會有一條線
    float lit = 0.12 * toMoon * ( 1.0 - smoothstep( 500.0, 1600.0, dist ) );
    col = mix( col, mix( uHorizon, uMoonColor, lit ), smoothstep( 70.0, 800.0, dist ) );
    if ( uHalf > 0.001 ) col *= halves( v );
    gl_FragColor = vec4( col * uDim, 1.0 );
  }
`

/** 天空和雲海的貼圖用到的著色器（`paintAhead`） */
export const SKY_PAINT = [bankFragment(false), bankFragment(true), slopeFragment, veilFragment, moonFragment, puffTileFragment, puffSlopeFragment]

/** 島下面的雲海 */
export class CloudSea {
  readonly mesh: Mesh
  private readonly material: ShaderMaterial
  private readonly tile: WebGLRenderTarget

  constructor(renderer: WebGLRenderer, tone: SkyTone) {
    const height = drawTexture(renderer, puffTileFragment, 512, 512, null, true)
    this.tile = drawTexture(renderer, puffSlopeFragment, 512, 512, height.texture)
    height.dispose()
    this.material = new ShaderMaterial({
      vertexShader: seaVertex,
      fragmentShader: seaFragment,
      uniforms: {
        uHorizon: { value: tone.horizon },
        uMoonDir: { value: tone.moonDir },
        uMoonColor: { value: tone.moonColor },
        uCloudLit: { value: tone.cloudLit },
        uCloudDark: { value: tone.cloudDark },
        uDim: { value: 1 },
        uTime: { value: 0 },
        uHalf: { value: 0 },
        tPuffs: { value: this.tile.texture },
      },
      fog: false,
    })
    this.mesh = new Mesh(new PlaneGeometry(3600, 3600), this.material)
    this.mesh.rotation.x = -Math.PI / 2
    this.mesh.position.y = -38
    this.mesh.renderOrder = 1
  }

  update(time: number, half: number, dim: number) {
    const u = this.material.uniforms
    u.uTime.value = time
    u.uHalf.value = half
    u.uDim.value = dim
  }

  dispose() {
    this.tile.dispose()
    this.material.dispose()
    this.mesh.geometry.dispose()
  }
}

export class Sky {
  readonly mesh: Mesh
  private readonly renderer: WebGLRenderer
  private readonly material: ShaderMaterial
  private readonly baked: WebGLRenderTarget[] = []
  private readonly aurora: WebGLRenderTarget
  private readonly auroraMaterial = new ShaderMaterial({ vertexShader: quadVertex, fragmentShader: auroraFragment, uniforms: { uTime: { value: 0 } }, depthTest: false, depthWrite: false })
  private readonly quad: FullScreenQuad

  constructor(renderer: WebGLRenderer, quality: Quality, tone: SkyTone) {
    this.renderer = renderer
    const { banks, aurora } = DETAIL[quality]
    this.aurora = new WebGLRenderTarget(aurora, aurora, { type: HalfFloatType, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter })
    this.quad = new FullScreenQuad(this.auroraMaterial)
    const keep = (t: WebGLRenderTarget) => {
      this.baked.push(t)
      return { value: t.texture }
    }
    const bake = (back: boolean, width: number) => {
      const height = Math.round((width * (HIGH - LOW)) / (Math.PI * 2))
      // 左右接得起來，上下不能接：不然最上面那一排會混到最下面的雲，天上多出一條線
      const thick = drawTexture(renderer, bankFragment(back), width, height, null, true, ClampToEdgeWrapping)
      const done = drawTexture(renderer, slopeFragment, width, height, thick.texture, true, ClampToEdgeWrapping)
      thick.dispose()
      return keep(done)
    }
    this.material = new ShaderMaterial({
      vertexShader: skyVertex,
      fragmentShader: skyFragment,
      uniforms: {
        uTop: { value: tone.top },
        uMid: { value: tone.mid },
        uHorizon: { value: tone.horizon },
        uMoonDir: { value: tone.moonDir },
        uMoonColor: { value: tone.moonColor },
        uAuroraA: { value: tone.auroraA },
        uAuroraB: { value: tone.auroraB },
        uCloudLit: { value: tone.cloudLit },
        uCloudDark: { value: tone.cloudDark },
        uStars: { value: 0 },
        uAurora: { value: 0 },
        uEclipse: { value: 0 },
        uDim: { value: 1 },
        uTime: { value: 0 },
        uHalf: { value: 0 },
        tFront: bake(false, banks),
        tBack: bake(true, banks / 2),
        tVeil: keep(drawTexture(renderer, veilFragment, 768, 768)),
        tMoon: keep(drawTexture(renderer, moonFragment, 512, 512)),
        tAurora: { value: this.aurora.texture },
      },
      side: BackSide,
      depthWrite: false,
      fog: false,
    })
    this.mesh = new Mesh(new SphereGeometry(50, 32, 20), this.material)
    this.mesh.frustumCulled = false
    // 排在其他實心的東西後面畫：被地板、巨像擋住的天空就不用算了
    this.mesh.renderOrder = 1
  }

  /** `half` 是左紅右藍分得多開；`dim` 是整片天空的亮度（「蝕」詠唱時變暗） */
  update(time: number, stars: number, aurora: number, eclipse: number, half: number, dim: number) {
    const u = this.material.uniforms
    u.uHalf.value = half
    u.uTime.value = time
    u.uStars.value = stars
    u.uAurora.value = aurora
    u.uEclipse.value = eclipse
    u.uDim.value = dim
    if (aurora <= 0.001) return
    this.auroraMaterial.uniforms.uTime.value = time
    const before = this.renderer.getRenderTarget()
    this.renderer.setRenderTarget(this.aurora)
    this.quad.render(this.renderer)
    this.renderer.setRenderTarget(before)
  }

  dispose() {
    for (const t of this.baked) t.dispose()
    this.aurora.dispose()
    this.auroraMaterial.dispose()
    this.quad.dispose()
    this.material.dispose()
    this.mesh.geometry.dispose()
  }
}
