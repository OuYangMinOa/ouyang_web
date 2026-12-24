// 有形狀的特效。`fx.ts` 的粒子都是一顆顆柔和的光點，疊再多也只是一團光；這裡的東西有輪廓、有體積：
//
// - 面向鏡頭的小圖（`Sprites`）：一片片的火舌、會翻滾的煙、星芒、被速度拉長的火花、冰屑、羽毛、霧。煙和爆炸是事先算好的圖
//   （`magic.ts`），其他的形狀在著色器裡算；位置照初速、重力、阻力在顯示卡上推，一個 draw call。
// - 衝擊波的殼和火球（`shock`）：一顆往外脹的球，邊緣發亮或整顆燒起來，再被雜訊咬破。
// - 光柱、火柱、龍捲（`pillar`）：一根圓柱，紋路往上衝或繞著轉。
// - 地上的痕跡（`decal`）：焦痕（裂縫裡的餘燼慢慢冷掉）、結霜、砸出來的裂痕、轉動的法陣。法陣也可以立在空中（`sigil`）。
// - 從地上竄出來的冰晶、岩刺（`spike`）。
//
// 最下面是用這些拼起來的整套爆炸：火（`blast`）、冰（`frost`）、雷（`thunder`）、光（`holy`）、塵（`dust`），
// 還有貼著地面往外推的一圈尖齒（`wave`）和打中那一下往外刺的星芒（`pop`）。
//
// 看起來的幾條規矩（都是從玩家自己的鏡頭看出來的）：
// - 圓滑的球殼、正對鏡頭的正圓光環看起來像肥皂泡，所以打中的那一下用星芒和尖齒，光環只留一個、而且是斜的、斷成幾段。
// - 色調映射會把太亮的顏色洗成粉白：`mid` 要在 1 上下，只有最燙的芯可以超過；大片的東西用會遮住後面的畫法，不要用加亮的。
// - 貼著鏡頭、佔掉大半個畫面的東西（自己腳下的法陣、掠過去的光柱、冰晶）都要照距離淡掉，不然一泛光就是一片白。
import {
  AddEquation,
  Color,
  CustomBlending,
  CylinderGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  Vector2,
  Vector3,
  type BufferGeometry,
  type Object3D,
  type Scene,
} from 'three'
import { clearOfLens, noiseMap, rand, type Fx, type Trail } from './fx'
import type { Post } from './post'
import { TELE_SPAN } from './floor'
import { theMagic } from './magic'
import { NO_MIRROR } from './mirror'
import { BLAZE, iceMaterial } from './props'
import { Rocks } from './rock'
import { SPILL, SPILL_PARS, SPILL_POOL, SPILL_SIZE, SPILL_SPAN, spillMaterial, type Spill } from './spill'
import type { Tele } from './zones'

/** 一套顏色：最燙的、中間的、最暗的（都已經乘上亮度，超過 1 會泛光），還有給粒子、光源用的 0xRRGGBB */
export type Palette = { hot: Color; mid: Color; dark: Color; spark: Color; hex: number; glow: number }

const palette = (hot: number, hotK: number, mid: number, midK: number, dark: number, darkK: number, glow: number): Palette => ({
  hot: new Color(hot).multiplyScalar(hotK),
  mid: new Color(mid).multiplyScalar(midK),
  dark: new Color(dark).multiplyScalar(darkK),
  spark: new Color(glow).multiplyScalar(2.2),
  hex: mid,
  glow,
})

// 亮度是照色調映射之後的樣子挑的：`mid` 是一眼看到的顏色（飽和、不泛白），`hot` 只出現在最燙的芯（會泛光），
// `dark` 是外緣那一圈深色。太亮的話整團特效會糊成一片白，看不出形狀
export const FIRE = palette(0xffc21a, 2.1, 0xff4a00, 1.3, 0xd82404, 0.75, 0xffb04a)
export const FROST = palette(0xb8eeff, 1.9, 0x1c98ff, 1.35, 0x0a48c8, 0.9, 0xbdf0ff)
export const STORM = palette(0xd9c4ff, 2.2, 0x7a3cff, 1.6, 0x3a12c0, 1, 0xfff07a)
export const LIGHT = palette(0xffe890, 2.1, 0xffa800, 1.4, 0xc86a00, 0.9, 0xffe9a0)
/** 補血的光 */
export const HEAL = palette(0xb0ffa0, 1.5, 0x14e85a, 0.8, 0x087a30, 0.8, 0x7dffa0)
/** 星屑 */
export const SHARD = palette(0xffc0f0, 1.7, 0xff30c8, 1.2, 0x8a0c70, 0.9, 0xff9ae8)
/** 「蝕」的安全結界 */
export const WARD = palette(0xc0fff0, 1.6, 0x12f0c8, 1.05, 0x0a7a68, 0.9, 0xa0ffe8)
/** 巨像的招式 */
export const RUIN = palette(0xffc890, 1.9, 0xff3a10, 1.25, 0x8a1208, 0.9, 0xffa060)
export const VOID = palette(0xffb0c0, 1.8, 0xff1840, 1.2, 0x5a0420, 1, 0xff7a98)
/** 煙和塵不發光 */
export const SMOKE = palette(0x625c68, 1, 0x2a262e, 1, 0x141216, 1, 0x2a262e)
export const DUST = palette(0xa88e96, 1, 0x6a5561, 1, 0x40323d, 1, 0x6a5561)
export const STEAM = palette(0xe2f4ff, 0.82, 0x8fbfe4, 0.72, 0x6a9cc8, 0.8, 0xc4dcec)
/** 火、霜、雷、光 */
export const ELEMENTS = [FIRE, FROST, STORM, LIGHT]

/** 一種小圖的畫法和動法 */
export type Look = {
  /** 著色器裡的形狀 */
  style: number
  /** 高是寬的幾倍 */
  aspect: number
  /** 1 的話位置是底部（火舌從那一點往上長），0 是中心 */
  anchor: number
  /** 擋住後面多少：0 是純發光（疊加），1 是不透明 */
  occlude: number
  gravity: number
  drag: number
  /** 隨機自轉的最大速度（弧度／秒） */
  spin: number
  /** 順著飛的方向拉長多少 */
  stretch: number
  /** 一開始隨機歪多少（弧度）；沒有給、又會自轉的話是隨便哪個角度 */
  tilt?: number
}

export const LOOK = {
  flame: { style: 0, aspect: 1.9, anchor: 1, occlude: 0.8, gravity: -3.5, drag: 1.4, spin: 0, stretch: 0 },
  smoke: { style: 1, aspect: 1, anchor: 0, occlude: 1, gravity: -1.4, drag: 1.5, spin: 0.22, stretch: 0, tilt: 0.5 },
  flare: { style: 2, aspect: 1, anchor: 0, occlude: 0, gravity: 0, drag: 0, spin: 0, stretch: 0 },
  streak: { style: 3, aspect: 2.6, anchor: 0, occlude: 0, gravity: 11, drag: 0.7, spin: 0, stretch: 0.1 },
  shard: { style: 4, aspect: 1.8, anchor: 0, occlude: 0.85, gravity: 15, drag: 0.5, spin: 10, stretch: 0 },
  petal: { style: 5, aspect: 1.7, anchor: 0, occlude: 0, gravity: -1.6, drag: 1.6, spin: 2.6, stretch: 0 },
  mist: { style: 6, aspect: 1, anchor: 0, occlude: 0.45, gravity: -0.4, drag: 1.9, spin: 0.15, stretch: 0, tilt: 0.6 },
  ember: { style: 7, aspect: 1, anchor: 0, occlude: 0, gravity: -2.2, drag: 0.9, spin: 0, stretch: 0 },
  zap: { style: 8, aspect: 1, anchor: 0, occlude: 0, gravity: 0, drag: 0, spin: 0, stretch: 0 },
  /** 打中的那一下：從中心往外刺出去的一圈長短不一的尖刺，馬上縮回去 */
  burst: { style: 9, aspect: 1, anchor: 0, occlude: 0.55, gravity: 0, drag: 0, spin: 0, stretch: 0 },
  /** 半空中的一朵爆炸：火球脹開、捲起來、冷掉變成煙散掉（真的模擬出來的逐格圖） */
  boom: { style: 10, aspect: 1, anchor: 0, occlude: 1, gravity: -0.7, drag: 1.2, spin: 0.1, stretch: 0, tilt: 0.5 },
  /** 貼地的大爆炸：往上長成一朵蕈狀雲；位置是地上那一點 */
  cloud: { style: 11, aspect: 1, anchor: 1, occlude: 1, gravity: 0, drag: 0, spin: 0, stretch: 0 },
} satisfies Record<string, Look>

/** 小圖的頂點資料，還有它活到現在在哪、多大（畫在畫面上和灑成火光的兩份著色器共用） */
const spritePars = /* glsl */ `
  attribute vec3 iPos;
  attribute vec3 iVel;
  attribute vec4 iTime;
  attribute vec4 iSize;
  attribute vec4 iColA;
  attribute vec4 iColB;
  attribute vec4 iMisc;
  uniform float uTime;
  vec3 spriteAt( float age ) {
    float drag = iTime.w;
    float travel = drag > 0.001 ? ( 1.0 - exp( -drag * age ) ) / drag : age;
    return iPos + iVel * travel + vec3( 0.0, -0.5 * iTime.z * age * age, 0.0 );
  }
  float spriteSize( float k ) {
    return mix( iSize.x, iSize.y, 1.0 - ( 1.0 - k ) * ( 1.0 - k ) );
  }
`
const spriteVertex = /* glsl */ `
  ${spritePars}
  ${SPILL_PARS}
  varying vec2 vUv;
  varying vec3 vColA;
  varying vec3 vColB;
  varying vec4 vInfo;
  varying vec3 vFire;
  varying float vNear;
  varying float vHigh;
  varying float vAloft;
  void main() {
    float age = uTime - iTime.x;
    float k = age / iTime.y;
    vUv = uv;
    vColA = iColA.rgb;
    vColB = iColB.rgb;
    vInfo = vec4( k, iColB.w, iMisc.x, iMisc.y );
    vFire = vec3( 0.0 );
    if ( age < 0.0 || k >= 1.0 ) {
      gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
      vNear = vHigh = vAloft = 0.0;
      return;
    }
    vec3 c = spriteAt( age );
    float size = spriteSize( k );
    float tall = 1.0;
    // 從地上燒起來的火舌：根部留在原地、往上越拉越長，不會整片離地飄走
    if ( iColB.w < 0.5 && iPos.y < 1.2 && c.y > iPos.y ) {
      tall = 1.0 + ( c.y - iPos.y ) / ( size * iSize.z );
      c.y = iPos.y;
    }
    vAloft = smoothstep( 0.5, 2.2, c.y );
    vec4 mv = viewMatrix * vec4( c, 1.0 );
    // 煙和霧自己不發光：被旁邊的火照亮
    if ( abs( iColB.w - 1.0 ) < 0.5 || abs( iColB.w - 6.0 ) < 0.5 ) vFire = spillAt( c.xz, 1.0 + c.y * 0.7 );
    vec2 corner = position.xy;
    corner.y += 0.5 * iMisc.z;
    corner.y *= iSize.z * tall;
    if ( iMisc.w > 0.0 ) {
      // 順著現在的速度方向拉長（火花）
      vec3 vel = iVel * exp( -iTime.w * age ) + vec3( 0.0, -iTime.z * age, 0.0 );
      vec2 d = ( viewMatrix * vec4( vel, 0.0 ) ).xy;
      float sp = length( d );
      d = sp > 0.0001 ? d / sp : vec2( 0.0, 1.0 );
      corner.y *= 1.0 + iMisc.w * sp;
      corner = vec2( d.y * corner.x + d.x * corner.y, -d.x * corner.x + d.y * corner.y );
    } else {
      float rot = iSize.w + iColA.w * age;
      float cr = cos( rot );
      float sr = sin( rot );
      corner = vec2( cr * corner.x - sr * corner.y, sr * corner.x + cr * corner.y );
    }
    mv.xy += corner * size;
    // 這個角離地多高（公尺）：碰到地面的那一條邊要淡掉，不然看得出是一張紙插在地上
    vHigh = c.y + ( viewMatrix[ 1 ][ 0 ] * corner.x + viewMatrix[ 1 ][ 1 ] * corner.y ) * size;
    // 貼著鏡頭的淡掉，不要一張圖佔滿整個畫面；純發光的（疊加）佔的畫面越大越淡，總亮度不會跟著面積暴增
    vNear = smoothstep( 0.7, 3.2, -mv.z );
    float cover = size * max( 1.0, iSize.z ) / max( -mv.z, 0.5 );
    float thin = min( 1.0, 0.55 / cover );
    // 擋得住後面的（濃煙、爆炸）：一張就快佔滿畫面時變成半透明，貼著巨像打的人才看得到紅圈和自己
    float solid = 1.0 - 0.72 * smoothstep( 0.85, 1.9, cover );
    vNear *= mix( thin * thin, solid, min( 1.0, iMisc.y * 3.0 ) );
    gl_Position = projectionMatrix * mv;
  }
`
const spriteFragment = /* glsl */ `
  uniform sampler2D uNoise;
  uniform sampler2D uPuffs;
  uniform sampler2D uBurst;
  uniform sampler2D uCloud;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vColA;
  varying vec3 vColB;
  varying vec4 vInfo;
  varying vec3 vFire;
  varying float vNear;
  varying float vHigh;
  varying float vAloft;
  ${BLAZE}
  // 十六種煙團挑一種（一半的左右相反）。光是先乘過濃度存的，拿出來要除回去
  vec4 puff( vec2 uv, float seed ) {
    float n = floor( fract( seed * 7.31 ) * 16.0 );
    vec2 q = vec2( seed > 0.5 ? 1.0 - uv.x : uv.x, 1.0 - uv.y );
    return texture2D( uPuffs, ( vec2( mod( n, 4.0 ), floor( n * 0.25 ) ) + q ) * 0.25 );
  }
  // 逐格圖的第 f 格（6×6），前後兩格疊起來才不會一跳一跳
  vec4 film( sampler2D map, vec2 q, float f ) {
    float a = floor( f );
    float b = min( a + 1.0, 35.0 );
    vec4 x = texture2D( map, ( vec2( mod( a, 6.0 ), floor( a / 6.0 ) ) + q ) / 6.0 );
    vec4 y = texture2D( map, ( vec2( mod( b, 6.0 ), floor( b / 6.0 ) ) + q ) / 6.0 );
    return mix( x, y, f - a );
  }
  void main() {
    float k = vInfo.x;
    float style = vInfo.y;
    float seed = vInfo.z;
    vec2 uv = vUv;
    float x = uv.x * 2.0 - 1.0;
    float y = uv.y;
    vec2 c2 = uv - 0.5;
    float r = length( c2 ) * 2.0;
    vec3 col = vColA;
    float a = 0.0;
    if ( style < 0.5 ) {
      // 火舌：一叢從寬寬的根部往上竄的火。大的雜訊把整叢扯得左右擺，細的從邊緣咬出一條一條的舌頭；
      // 越老咬得越深，而且從根部先燒掉，最後只剩頂端飄走的幾絲
      float side = seed > 0.5 ? 1.0 : -1.0;
      float t = uTime + seed * 23.0;
      float sway = texture2D( uNoise, vec2( x * side * 0.12 + seed * 5.3, y * 0.22 - t * 0.5 ) ).r - 0.5;
      float xx = x * side + sway * 1.9 * y * ( 0.6 + 0.4 * y );
      float lick = texture2D( uNoise, vec2( xx * 0.5 + seed * 2.7, y * 0.28 - t * 0.85 ) ).g;
      float fine = texture2D( uNoise, vec2( xx * 0.9 + seed * 7.1, y * 0.42 - t * 1.5 ) ).b;
      float root = 1.0 - y;
      float body = 1.0 - abs( xx ) / max( 0.98 - pow( y, 1.2 ) * 0.96, 0.02 );
      float heat = body * 1.08 - y * 0.3 - ( lick - 0.32 ) * ( 0.8 + 0.85 * y ) - ( fine - 0.5 ) * 0.4;
      heat -= k * k * 0.8 + smoothstep( 0.3, 1.0, k ) * root * 0.7;
      // 離了地的（從火球、龍捲上甩出去的）：根部收成圓的，不然看得出底下是平平的一刀
      float base = vAloft * ( 1.0 - smoothstep( 0.0, 0.45, y ) );
      heat -= base * base * 1.35;
      col = blaze( heat * 1.15 - k * 0.2 + ( fine - 0.5 ) * 0.25, vColA, vColB );
      // 根部散開、淡掉：跟地上的火光接在一起，不會是一根根插在地上的蠟燭
      root *= root * root;
      a = smoothstep( 0.0, 0.13 + 0.7 * root, heat ) * ( 1.0 - 0.55 * root * root ) * smoothstep( 0.0, 0.1, k ) * smoothstep( 0.05, 0.75, vHigh );
    } else if ( style < 1.5 ) {
      // 煙：一團真的煙，上面受光、下面被火照紅；散掉的時候從薄的地方先破
      vec4 t = puff( uv, seed );
      float gone = smoothstep( 0.3, 1.0, k );
      vec2 lit = t.gb / max( t.a, 0.02 );
      col = mix( vColB, vColA, 0.18 + 0.7 * lit.x );
      col += ( 0.05 + col ) * vFire * ( 0.25 + 1.1 * lit.y );
      a = smoothstep( gone * 0.7, gone * 0.62 + 0.78, t.a );
      a *= ( 0.35 + 0.45 * t.a ) * smoothstep( 1.02, 0.4, r + ( 1.0 - t.a ) * 0.3 ) * smoothstep( 0.0, 0.14, k ) * ( 1.0 - gone * gone ) * smoothstep( -0.1, 0.8, vHigh );
    } else if ( style < 2.5 ) {
      // 星芒：中間一團光，上下左右四道
      // 中間只有小小一顆亮的，光芒越往外越細；大片的光暈很淡（不然放大了就是一團糊糊的光）
      vec2 q = abs( c2 ) * 2.0;
      float d = dot( q, q );
      float edge = smoothstep( 1.0, 0.6, r );
      float core = exp( -d * 90.0 ) + exp( -d * 9.0 ) * 0.13;
      float rays = exp( -q.y * ( 26.0 + 110.0 * q.x ) ) * ( 1.0 - q.x ) + exp( -q.x * ( 26.0 + 110.0 * q.y ) ) * ( 1.0 - q.y );
      vec2 e = abs( vec2( c2.x + c2.y, c2.x - c2.y ) ) * 1.41421;
      rays += ( exp( -e.y * ( 46.0 + 190.0 * e.x ) ) * max( 0.0, 1.0 - e.x * 2.2 ) + exp( -e.x * ( 46.0 + 190.0 * e.y ) ) * max( 0.0, 1.0 - e.y * 2.2 ) ) * 0.6;
      float fade = ( 1.0 - k ) * ( 1.0 - k );
      a = ( core * 1.2 + rays ) * edge * fade * smoothstep( 0.0, 0.06, k );
      col = mix( vColB, vColA, min( 1.0, core * 1.3 + rays * 0.5 ) );
    } else if ( style < 3.5 ) {
      // 火花：順著速度拉長的一絲
      float body = pow( max( 0.0, 1.0 - abs( x ) ), 2.0 ) * smoothstep( 0.0, 0.15, y ) * smoothstep( 1.0, 0.3, y );
      a = body * ( 1.0 - k );
      col = mix( vColB, vColA, body );
    } else if ( style < 4.5 ) {
      // 碎片：翻滾的菱形，兩半一亮一暗
      float d = abs( x ) + abs( y * 2.0 - 1.0 );
      float facet = step( 0.0, x * 0.7 + ( y - 0.5 ) * 0.6 );
      col = mix( vColB * 0.75, vColA, facet * 0.42 + 0.3 * smoothstep( 0.55, 0.95, d ) );
      a = smoothstep( 1.0, 0.9, d ) * ( 1.0 - smoothstep( 0.7, 1.0, k ) );
    } else if ( style < 5.5 ) {
      // 羽毛、花瓣：圓頭的瓣，一邊飄一邊翻面（翻到側面時變窄）；根部深、邊緣亮
      float flip = cos( k * 11.0 + seed * 40.0 );
      float w = pow( max( sin( pow( y, 1.35 ) * 3.14159 ), 0.0 ), 0.65 ) * 0.78 * ( 0.16 + 0.84 * abs( flip ) );
      float m = 1.0 - abs( x + ( y - 0.5 ) * ( y - 0.5 ) * 0.5 ) / max( w, 0.001 );
      float body = smoothstep( 0.0, 0.16, m );
      float vein = smoothstep( 0.16, 0.0, m ) * step( 0.0, m );
      col = mix( vColB, vColA, y * 0.55 + vein * 0.5 + ( flip > 0.0 ? 0.0 : 0.22 ) ) * ( 0.75 + 0.25 * sin( k * 23.0 + seed * 9.0 ) );
      a = body * 0.85 * smoothstep( 0.0, 0.15, k ) * ( 1.0 - smoothstep( 0.6, 1.0, k ) );
    } else if ( style < 6.5 ) {
      // 霧：同樣的煙團，淡得多、軟得多
      vec4 t = puff( uv, seed );
      float gone = smoothstep( 0.35, 1.0, k );
      vec2 lit = t.gb / max( t.a, 0.02 );
      col = mix( vColB, vColA, lit.x ) + vFire * 0.35;
      a = smoothstep( gone * 0.6, 1.0, t.a ) * ( 0.2 + 0.8 * t.a ) * smoothstep( 0.0, 0.25, k ) * ( 1.0 - k ) * 0.46 * smoothstep( -0.1, 0.6, vHigh );
    } else if ( style < 7.5 ) {
      // 餘燼：一顆會閃的小光點
      float g = smoothstep( 1.0, 0.0, r );
      float flick = 0.65 + 0.35 * sin( uTime * 28.0 + seed * 90.0 );
      a = g * g * ( 1.0 - k ) * flick;
      col = mix( vColB, vColA, g );
    } else if ( style < 8.5 ) {
      // 電光：一團不停重新長出來的尖刺
      float ang = atan( c2.y, c2.x + 1e-5 );
      float n = texture2D( uNoise, vec2( ang * 0.63662 + seed, seed * 2.0 + floor( uTime * 24.0 ) * 0.37 ) ).r;
      float m = 1.0 - r / ( 0.14 + n * n * n * 1.5 );
      a = smoothstep( 0.0, 0.5, m ) * ( 1.0 - k );
      col = mix( vColB, vColA, smoothstep( 0.3, 0.9, m ) );
    } else if ( style > 9.5 ) {
      // 爆炸：模擬是一開始密、後面疏地存的。紅色是火有多燙，綠、藍是煙被上面、下面照到多少
      bool ground = style > 10.5;
      vec2 q = vec2( seed > 0.5 ? 1.0 - uv.x : uv.x, 1.0 - uv.y );
      float f = min( pow( k, ground ? 0.8 : 0.74 ) * 35.0, 34.999 );
      vec4 t = ground ? film( uCloud, q, f ) : film( uBurst, q, f );
      vec2 lit = t.gb / max( t.a, 0.02 );
      float fire = t.r * 1.6;
      float cool = 1.0 - smoothstep( 0.0, 0.55, k );
      // 煙是同一個顏色的極深色；火還旺的時候從裡面透出光
      vec3 soot = mix( vec3( 0.062, 0.052, 0.066 ), vColB * 0.09, 0.3 );
      // 還在燒的時候煙跟著火的顏色走，冷掉才是灰的（紫灰的煙混到橘光會變成粉紅色）
      soot *= mix( vec3( 1.0 ), 0.3 + vColB / max( max( vColB.r, vColB.g ), max( vColB.b, 0.01 ) ), cool );
      // 被火照亮的煙偏橘褐（直接用 vColB 的話火的煙是一片暗紅，看起來像肉）
      col = soot * ( 0.5 + 2.8 * lit.x * lit.x ) + mix( vColB, vColA, 0.3 ) * lit.y * lit.y * ( 0.012 + 0.24 * cool );
      col += blaze( fire * 1.02 - 0.1 - 0.12 * k, vColA, vColB ) * smoothstep( 0.14 + 0.2 * k, 0.6 + 0.12 * k, fire );
      float gone = smoothstep( 0.5, 1.0, k );
      a = smoothstep( gone * 0.92, gone * 0.8 + 0.22, t.a ) * ( 1.0 - gone * gone * gone );
      a *= ground ? smoothstep( -0.2, 0.5, vHigh ) : smoothstep( -0.1, 1.0, vHigh );
    } else {
      // 衝擊的星芒：一圈尖刺一下子刺出去（長短、粗細都不一樣），越到尖端越細，然後從外面往裡縮掉
      float ang = atan( c2.y, c2.x + 1e-5 ) * 0.159155;
      float len = 0.3 + 0.7 * texture2D( uNoise, vec2( ang + seed, seed * 2.3 ) ).r;
      float ray = texture2D( uNoise, vec2( ang + seed * 3.0, seed * 1.3 + 0.5 ) ).b;
      float reach = len * min( 1.0, k * 6.0 + 0.25 ) * ( 1.0 - smoothstep( 0.45, 1.0, k ) * 0.7 );
      float along = r / max( reach, 0.001 );
      float needle = smoothstep( 0.34 + 0.5 * along, 0.42 + 0.5 * along, ray ) * step( along, 1.0 );
      float core = smoothstep( 0.24, 0.1, r ) * ( 1.0 - smoothstep( 0.2, 0.7, k ) );
      a = max( needle * ( 1.0 - smoothstep( 0.5, 1.0, k ) ), core );
      col = mix( vColB, vColA, max( core, smoothstep( 0.75, 0.3, along ) * 0.85 ) );
    }
    a *= vNear;
    gl_FragColor = vec4( col * a, a * vInfo.w );
  }
`

const SPRITES = 2800

// 同一批小圖灑成火光（`spill.ts`）：每一片在正下方的地上照出一團柔和的光
const splatVertex = /* glsl */ `
  ${spritePars}
  ${SPILL_SIZE}
  varying vec2 vD;
  varying vec3 vC;
  varying float vH;
  varying float vSize;
  // 每一種小圖真的在發光的面積佔幾成（照 LOOK 的 style 排；煙和霧不發光）
  const float SHARE[ 12 ] = float[ 12 ]( 0.42, 0.0, 0.02, 0.3, 0.06, 0.25, 0.0, 0.3, 0.08, 0.08, 0.3, 0.3 );
  void main() {
    gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );
    vD = vec2( 0.0 );
    vC = vec3( 0.0 );
    vH = vSize = 1.0;
    float age = uTime - iTime.x;
    float k = age / iTime.y;
    int style = int( iColB.w + 0.5 );
    float share = SHARE[ style ];
    if ( age < 0.0 || k >= 1.0 || share <= 0.0 ) return;
    float size = spriteSize( k );
    float tall = size * iSize.z;
    vec3 c = spriteAt( age );
    c.y += iMisc.z * tall * 0.4;
    // 光的顏色：芯和外緣各半，再摻一點白（純的橘紅照在石頭上會變成死紅色）
    vec3 col = iColA.rgb * 0.45 + iColB.rgb * 0.55;
    col = mix( col, vec3( max( col.r, max( col.g, col.b ) ) ), 0.07 );
    float fade = style == 0 ? smoothstep( 0.0, 0.1, k ) * ( 1.0 - k * k ) : ( 1.0 - k ) * ( 1.0 - k );
    vC = col * ( size * tall * share * fade );
    vH = max( c.y, 0.3 ) + size * 0.4;
    vSize = poolSize( max( vC.r, max( vC.g, vC.b ) ), vH );
    if ( vSize <= 0.0 ) return;
    vD = position.xy * 2.0 * vSize;
    gl_Position = vec4( c.x + vD.x, -c.z - vD.y, 0.0, ${(SPILL_SPAN / 2).toFixed(1)} );
  }
`
const splatFragment = /* glsl */ `
  varying vec2 vD;
  varying vec3 vC;
  varying float vH;
  varying float vSize;
  ${SPILL_POOL}
  void main() {
    gl_FragColor = vec4( vC * pool( vD, vH, vSize ), 1.0 );
  }
`

class Sprites {
  readonly mesh: Mesh
  private readonly attrs: InstancedBufferAttribute[]
  private readonly pos: InstancedBufferAttribute
  private readonly vel: InstancedBufferAttribute
  private readonly time: InstancedBufferAttribute
  private readonly size: InstancedBufferAttribute
  private readonly colA: InstancedBufferAttribute
  private readonly colB: InstancedBufferAttribute
  private readonly misc: InstancedBufferAttribute
  private readonly material: ShaderMaterial
  private readonly splat: ShaderMaterial
  private readonly clock = { value: 0 }
  private cursor = 0
  private lo = Infinity
  private hi = -1
  private wrapped = false

  constructor(spill: Spill) {
    const quad = new PlaneGeometry(1, 1)
    const geometry = new InstancedBufferGeometry()
    geometry.index = quad.index
    geometry.setAttribute('position', quad.getAttribute('position'))
    geometry.setAttribute('uv', quad.getAttribute('uv'))
    const attr = (name: string, size: number) => {
      const a = new InstancedBufferAttribute(new Float32Array(SPRITES * size), size)
      a.setUsage(DynamicDrawUsage)
      geometry.setAttribute(name, a)
      return a
    }
    this.pos = attr('iPos', 3)
    this.vel = attr('iVel', 3)
    this.time = attr('iTime', 4)
    this.size = attr('iSize', 4)
    this.colA = attr('iColA', 4)
    this.colB = attr('iColB', 4)
    this.misc = attr('iMisc', 4)
    this.attrs = [this.pos, this.vel, this.time, this.size, this.colA, this.colB, this.misc]
    const { puffs, burst, cloud } = theMagic()
    // 還沒用過的：出生時間很久以前
    for (let i = 0; i < SPRITES; i++) this.time.setXYZW(i, -1e6, 1, 0, 0)
    geometry.instanceCount = SPRITES
    this.material = new ShaderMaterial({
      vertexShader: spriteVertex,
      fragmentShader: spriteFragment,
      uniforms: { uNoise: { value: noiseMap() }, uPuffs: { value: puffs }, uBurst: { value: burst }, uCloud: { value: cloud }, uTime: this.clock, ...SPILL },
      // 顏色先乘過透明度：同一個 draw call 裡，煙擋得住後面、火焰是疊加發光
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
      transparent: true,
      depthWrite: false,
    })
    this.mesh = new Mesh(geometry, this.material)
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 6
    this.splat = spillMaterial(splatVertex, splatFragment, { uTime: this.clock })
    spill.attach(geometry, this.splat)
  }

  emit(
    start: number,
    look: Look,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    size0: number,
    size1: number,
    life: number,
    a: Color,
    b: Color,
    rot?: number,
  ) {
    const i = this.cursor
    this.cursor = (i + 1) % SPRITES
    if (this.cursor === 0) this.wrapped = true
    this.pos.setXYZ(i, x, y, z)
    this.vel.setXYZ(i, vx, vy, vz)
    this.time.setXYZW(i, start, life, look.gravity, look.drag)
    this.size.setXYZW(i, size0, size1, look.aspect, rot ?? (look.tilt ? (Math.random() * 2 - 1) * look.tilt : look.spin > 0 ? Math.random() * 6.283 : 0))
    this.colA.setXYZW(i, a.r, a.g, a.b, rot === undefined && look.spin > 0 ? (Math.random() * 2 - 1) * look.spin : 0)
    this.colB.setXYZW(i, b.r, b.g, b.b, look.style)
    this.misc.setXYZW(i, Math.random(), look.occlude, look.anchor, look.stretch)
    if (i < this.lo) this.lo = i
    if (i > this.hi) this.hi = i
  }

  flush(time: number) {
    this.clock.value = time
    if (this.hi < 0) return
    const lo = this.wrapped ? 0 : this.lo
    const hi = this.wrapped ? SPRITES - 1 : this.hi
    for (const a of this.attrs) {
      a.clearUpdateRanges()
      a.addUpdateRange(lo * a.itemSize, (hi - lo + 1) * a.itemSize)
      a.needsUpdate = true
    }
    this.lo = Infinity
    this.hi = -1
    this.wrapped = false
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.material.dispose()
    this.splat.dispose()
  }
}

const shockVertex = /* glsl */ `
  uniform sampler2D uNoise;
  uniform float uTime;
  uniform float uBump;
  uniform float uSeed;
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vP;
  varying float vY;
  varying float vDepth;
  void main() {
    vec3 p = position;
    vP = position;
    if ( uBump > 0.0 ) {
      // 火球的表面一鼓一鼓的
      vec2 nuv = vec2( atan( p.x, p.z + 1e-5 ) * 0.31831, p.y * 0.4 ) + vec2( uSeed, -uTime * 0.5 );
      p *= 1.0 + ( texture2D( uNoise, nuv ).r - 0.5 ) * uBump;
    }
    vN = normalize( normalMatrix * normal );
    vec4 world = modelMatrix * vec4( p, 1.0 );
    vY = world.y;
    vec4 mv = viewMatrix * world;
    vV = normalize( -mv.xyz );
    vDepth = length( mv.xyz );
    gl_Position = projectionMatrix * mv;
  }
`
const shockFragment = /* glsl */ `
  uniform sampler2D uNoise;
  uniform vec3 uHot;
  uniform vec3 uMid;
  uniform vec3 uDark;
  uniform float uAlpha;
  uniform float uTime;
  uniform float uFill;
  uniform float uRim;
  uniform float uTile;
  uniform float uRise;
  uniform float uDissolve;
  uniform float uOcclude;
  uniform float uSeed;
  uniform float uGround;
  varying vec3 vN;
  varying vec3 vV;
  varying vec3 vP;
  varying float vY;
  varying float vDepth;
  ${BLAZE}
  void main() {
    float f = clamp( 1.0 - abs( dot( normalize( vN ), normalize( vV ) ) ), 0.0, 1.0 );
    vec2 nuv = vec2( atan( vP.x, vP.z + 1e-5 ) * 0.159155 * uTile, vP.y * 0.25 * uTile - uTime * uRise ) + uSeed;
    float n = texture2D( uNoise, nuv ).r * 0.6 + texture2D( uNoise, nuv * 2.0 + 0.43 ).g * 0.4;
    float ground = mix( 1.0, smoothstep( -0.05, 0.3, vY ), uGround );
    float near = 0.2 + 0.8 * smoothstep( 1.5, 9.0, vDepth );
    vec3 col;
    float a;
    if ( uFill > 0.5 ) {
      // 火球：一團翻滾的火。雜訊先扯過一次再讀，才有一坨一坨捲起來的樣子；凹下去的縫最燙、鼓起來的地方先涼，
      // 結成一層暗色的殼。輪廓是散開的（不是一個正圓），越燒越涼、越破越多洞，最後整顆沒了
      vec2 roll = nuv + ( texture2D( uNoise, nuv * 0.5 + 0.17 ).ba - 0.5 ) * 0.34;
      float lump = texture2D( uNoise, roll ).r;
      float curl = 1.0 - abs( texture2D( uNoise, roll * 2.1 + 0.43 ).g * 2.0 - 1.0 );
      float m = lump * 0.62 + curl * 0.26 + ( 1.0 - f ) * 0.42;
      float cut = smoothstep( uDissolve - 0.03, uDissolve + 0.16, m - f * f * 0.22 );
      float heat = m - uDissolve * 0.8 + curl * 0.16;
      col = blaze( heat * 1.35 - 0.16, uHot, uMid );
      float crust = smoothstep( 0.5, 0.82, lump + uDissolve * 0.42 ) * smoothstep( 0.75, 0.25, curl );
      col = mix( col, uDark * 0.16, crust * smoothstep( 0.12, 0.7, uDissolve ) * 0.85 );
      a = cut * min( 1.0, uAlpha * 2.0 ) * ground * near;
    } else {
      // 衝擊波：只有輪廓那一圈細細的亮邊，被雜訊扯成一段一段
      float shell = pow( f, uRim );
      float cut = smoothstep( uDissolve - 0.1, uDissolve + 0.1, n + 0.22 );
      col = mix( uMid, uHot, smoothstep( 0.45, 0.8, shell * ( 0.6 + 0.8 * n ) ) );
      a = shell * cut * uAlpha * ground * near;
    }
    gl_FragColor = vec4( col * a, a * uOcclude );
  }
`

const pillarVertex = /* glsl */ `
  uniform float uTop;
  uniform float uCurve;
  uniform float uSway;
  uniform float uPhase;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vV;
  varying float vDepth;
  void main() {
    vUv = uv;
    vec3 p = position;
    float y = uv.y;
    // 上面可以比下面寬或窄（龍捲、往上收的火柱）；uCurve 大於 1 的話越往上張得越快（漏斗）
    p.xz *= mix( 1.0, uTop, pow( y, uCurve ) );
    if ( uSway > 0.0 ) {
      // 龍捲：一節一節鼓起來的腰往上跑，整根越往上甩得越遠（Vfx.whirlPoint 有一份一樣的算法，小圖才貼得上去）
      p.xz *= 1.0 + 0.14 * sin( y * 9.0 - uTime * 5.0 + uPhase * 6.0 ) * y;
      p.xz += vec2( sin( y * 2.6 + uTime * 1.9 + uPhase * 4.0 ), cos( y * 2.1 - uTime * 1.5 + uPhase * 9.0 ) ) * uSway * y * y;
    }
    vN = normalize( normalMatrix * normal );
    vec4 mv = modelViewMatrix * vec4( p, 1.0 );
    vV = normalize( -mv.xyz );
    vDepth = length( mv.xyz );
    gl_Position = projectionMatrix * mv;
  }
`
const pillarFragment = /* glsl */ `
  uniform sampler2D uNoise;
  uniform vec3 uHot;
  uniform vec3 uMid;
  uniform vec3 uDark;
  uniform float uCrisp;
  uniform float uAlpha;
  uniform float uTime;
  uniform float uPow;
  uniform float uRag;
  uniform float uCut;
  uniform vec2 uTile;
  uniform vec2 uScroll;
  uniform vec2 uEnds;
  uniform float uOcclude;
  uniform float uSeed;
  uniform float uTeeth;
  uniform float uLick;
  uniform float uTwist;
  varying vec2 vUv;
  varying vec3 vN;
  varying vec3 vV;
  varying float vDepth;
  ${BLAZE}
  void main() {
    float f = clamp( abs( dot( normalize( vN ), normalize( vV ) ) ), 0.0, 1.0 );
    float body = pow( f, uPow );
    // uTwist：紋路斜著繞上去（龍捲）
    vec2 nuv = vec2( vUv.x * uTile.x + vUv.y * uTwist + uTime * uScroll.x, vUv.y * uTile.y - uTime * uScroll.y ) + uSeed;
    float n = texture2D( uNoise, nuv ).r * 0.62 + texture2D( uNoise, nuv * vec2( 2.0, 2.3 ) + 0.5 ).g * 0.38;
    float streak = mix( 1.0, smoothstep( uCut - 0.12, uCut + 0.26, n ) * 1.25, uRag );
    float ends = smoothstep( 0.0, uEnds.x, vUv.y ) * smoothstep( 1.0, 1.0 - uEnds.y, vUv.y );
    float near = mix( 0.05 + 0.95 * smoothstep( 3.0, 17.0, vDepth ), 0.3 + 0.7 * smoothstep( 1.0, 6.0, vDepth ), uCrisp );
    near = mix( near, 0.03 + 0.97 * smoothstep( 3.0, 15.0, vDepth ), uTeeth );
    float heat = n * 0.6 + body * 0.6;
    // uTeeth：越往上越容易被咬掉，頂端是一根根長短不一的尖齒（往外推的震波）
    float shape = min( 1.0, body * streak ) * ( 1.0 - uTeeth * vUv.y * 0.86 );
    // uLick：火柱的兩側和頂端被往上竄的火舌咬開，越高剩得越少（不然是一根直直的、頂端平平的圓柱）
    if ( uLick > 0.0 ) {
      float lick = texture2D( uNoise, vec2( vUv.x * uTile.x + uSeed * 3.1, vUv.y * 0.5 - uTime * uScroll.y * 0.4 ) ).g;
      shape -= uLick * ( ( lick - 0.28 ) * ( 0.35 + 1.5 * vUv.y ) + 0.5 * vUv.y * vUv.y );
    }
    // uCrisp 0：一片柔和的光（聖光、寒氣）；1：火（火柱、往外推的火牆），顏色照溫度連續地變
    vec3 soft = mix( uMid, uHot, 0.1 + 0.6 * smoothstep( 0.78, 1.2, heat ) ) * 0.8;
    float gone = ( 1.0 - uAlpha ) * 0.8;
    float burn = shape * ( 0.72 + 0.5 * n ) - gone * 0.55;
    // 牆：根部最燙，往上很快變成深色的火舌
    burn = mix( burn, burn * ( 1.0 - 0.55 * smoothstep( 0.0, 0.35, vUv.y ) ) - 0.06, uTeeth );
    vec3 col = mix( soft, blaze( burn * 1.12 - 0.12, uHot, uMid ), uCrisp );
    // 火柱不是變透明，是從外面一路被咬掉、只剩最燙的幾絲；牆的上半截透得過去，不會變成一面擋住視線的色紙
    float a = mix( shape * uAlpha, smoothstep( 0.16 + gone, 0.4 + gone, shape ) * ( 1.0 - uTeeth * 0.7 * smoothstep( 0.05, 0.75, vUv.y ) ), uCrisp ) * ends * near;
    gl_FragColor = vec4( col * a, a * uOcclude );
  }
`

const decalVertex = /* glsl */ `
  uniform float uTeleSpan;
  varying vec2 vP;
  varying vec2 vTele;
  varying float vDepth;
  void main() {
    vP = position.xy;
    vec4 w = modelMatrix * vec4( position, 1.0 );
    vTele = vec2( w.x / uTeleSpan + 0.5, 0.5 - w.z / uTeleSpan );
    vec4 mv = viewMatrix * w;
    vDepth = length( mv.xyz );
    gl_Position = projectionMatrix * mv;
  }
`
const decalFragment = /* glsl */ `
  uniform sampler2D uNoise;
  uniform sampler2D uTele;
  uniform int uMode;
  uniform vec3 uColA;
  uniform vec3 uColB;
  uniform float uAlpha;
  uniform float uK;
  uniform float uSeed;
  uniform float uSpin;
  uniform float uHeat;
  uniform float uSides;
  uniform float uShade;
  uniform sampler2D uCircles;
  uniform float uArt;
  varying vec2 vP;
  varying vec2 vTele;
  varying float vDepth;
  float hash( float n ) {
    return fract( sin( n * 127.1 ) * 43758.5453 );
  }
  void main() {
    vec2 p = vP;
    float r = length( p );
    float ang = atan( p.y, p.x + 1e-5 );
    vec3 add = vec3( 0.0 );
    vec3 base = vec3( 0.0 );
    float cover = 0.0;
    if ( uMode == 0 ) {
      // 焦痕：一塊邊緣不規則的黑，裂縫裡的餘燼照 uHeat 慢慢冷掉
      float n = texture2D( uNoise, p * 0.35 + uSeed ).r;
      float mask = smoothstep( 1.0, 0.5, r + ( n - 0.5 ) * 0.7 );
      float c = abs( texture2D( uNoise, p * 0.9 + uSeed * 3.1 ).g - 0.5 );
      float crack = smoothstep( 0.07, 0.0, c ) * mask * smoothstep( 1.0, 0.15, r );
      cover = mask * 0.6 * uAlpha;
      base = vec3( 0.018, 0.014, 0.016 );
      add = uColA * ( crack * uHeat * 1.5 + smoothstep( 0.7, 0.0, r ) * uHeat * uHeat * 0.4 ) * uAlpha;
    } else if ( uMode == 1 ) {
      // 結霜：往外長的冰晶
      float spikes = texture2D( uNoise, vec2( ang * 0.477465, r * 0.35 ) + uSeed ).r;
      float mask = smoothstep( 1.0, 0.25, r + ( spikes - 0.5 ) * 1.1 );
      float vein = smoothstep( 0.08, 0.0, abs( texture2D( uNoise, vec2( ang * 0.95493, r * 0.8 ) + uSeed * 2.0 ).g - 0.5 ) );
      cover = mask * 0.36 * uAlpha;
      base = uColB * 0.5;
      add = ( uColA * vein * 0.4 + uColB * smoothstep( 0.25, 0.0, abs( mask - 0.5 ) ) * 0.4 ) * mask * uAlpha;
    } else if ( uMode == 2 ) {
      // 裂痕：從中心放射出去的幾道裂縫，加上幾圈同心的斷面；裡面透著光
      float warp = ( texture2D( uNoise, vec2( r * 0.7 + ang * 0.159155, uSeed ) ).r - 0.5 ) * 0.9;
      float line = abs( fract( ( ang + warp ) * uSides * 0.159155 + hash( uSeed ) ) - 0.5 ) / uSides * 6.2832 * r;
      float reach = smoothstep( 1.0, 0.72, r + ( texture2D( uNoise, vec2( ang * 0.63662, uSeed ) ).g - 0.5 ) * 0.6 );
      float radial = smoothstep( 0.03 + 0.05 * ( 1.0 - r ), 0.0, line ) * reach;
      float rn = abs( fract( r * 2.6 + texture2D( uNoise, vec2( ang * 0.31831, uSeed * 5.0 ) ).r * 1.2 ) - 0.5 );
      float circ = smoothstep( 0.045, 0.0, rn ) * reach * 0.6 * smoothstep( 0.15, 0.4, r );
      float crack = max( radial, circ );
      cover = crack * 0.85 * uAlpha;
      base = vec3( 0.01 );
      add = uColA * crack * uHeat * 1.9 * uAlpha;
    } else if ( uMode == 3 ) {
      // 法陣：每個流派一張畫好的圖（magic/circles.webp，存的是離線條多遠，放多大都是利的）。
      // 四圈各轉各的；一圈一圈沿著圓畫出來，筆尖最亮
      float band = r > 0.865 ? 0.0 : r > 0.665 ? 1.0 : r > 0.3 ? 2.0 : 3.0;
      float turn = uSpin * ( band < 0.5 ? 0.55 : band < 1.5 ? -0.8 : band < 2.5 ? 1.15 : -2.1 );
      float cs = cos( turn );
      float sn = sin( turn );
      mat2 rot = mat2( cs, sn, -sn, cs );
      vec2 size = vec2( textureSize( uCircles, 0 ) );
      vec2 fit = vec2( 0.475, -0.475 ) / vec2( 3.0, 2.0 );
      vec2 cell = ( vec2( mod( uArt, 3.0 ), floor( uArt / 3.0 ) ) + 0.5 ) / vec2( 3.0, 2.0 );
      vec2 dx = rot * dFdx( p );
      vec2 dy = rot * dFdy( p );
      // 一個畫面上的像素是圖裡的幾個像素
      float px = max( length( dx ), length( dy ) ) * 0.475 * size.x / 3.0;
      float dist = r < 1.05 ? ( textureGrad( uCircles, cell + ( rot * p ) * fit, dx * fit, dy * fit ).r - 0.5 ) * 22.0 * size.x / 2304.0 : -11.0;
      float soft = clamp( px * 0.75, 0.55, 5.0 );
      // 很小或側著看的時候，線條比一個像素還細：照平均的濃度淡掉，不然整面糊成一塊白
      float line = smoothstep( -soft, soft, dist + min( px, 3.0 ) * 0.3 ) * ( 1.0 - 0.72 * smoothstep( 3.0, 11.0, px ) );
      float halo = exp( min( dist, 0.0 ) * 0.38 );
      // 畫出來：外圈先開始，裡面的晚一點；方向一圈正、一圈反
      float start = band * 0.13;
      float drawn = clamp( ( uK - start ) / ( 1.0 - 0.39 ), 0.0, 1.0 );
      float sweep = fract( ( mod( band, 2.0 ) < 0.5 ? 1.0 : -1.0 ) * ang * 0.159155 + 0.25 + band * 0.31 );
      float shown = smoothstep( 0.0, 0.03, drawn * 1.04 - sweep );
      float nib = exp( ( sweep - drawn ) * 26.0 ) * shown * ( 1.0 - drawn );
      float breath = 0.88 + 0.12 * sin( uSpin * 5.0 + r * 9.0 );
      add = ( mix( uColB, uColA, 0.36 + 0.5 * nib ) * line * ( 1.0 + 1.6 * nib ) + uColB * ( halo * 0.3 + nib * 0.35 + smoothstep( 1.0, 0.55, r ) * 0.05 ) * ( 1.0 - line ) ) * shown * breath * uAlpha;
      // 畫在地上的法陣把底下的地壓暗一點：線條才是飽和的顏色，不會跟亮色的地板加在一起變成一片灰白
      cover = smoothstep( 1.0, 0.86, r ) * shown * uShade * min( 1.0, uAlpha * 1.4 );
      base = uColB * 0.04;
    } else {
      // 一片柔和的光（代替光源照在地上）
      float g = smoothstep( 1.0, 0.0, r );
      add = uColA * g * g * uAlpha;
    }
    #ifdef TELE_PASS
      // 畫進預告貼圖的那一份（草會照著發光、地板上多一層暈開的光）
      gl_FragColor = vec4( add * 0.3, 0.0 );
    #else
      // 自己腳下的法陣離鏡頭很近、佔掉大半個畫面：亮度收一點，遠處的照舊
      add *= 0.42 + 0.58 * smoothstep( 5.0, 21.0, vDepth );
      // 地上的預告是畫在地板上的：被蓋住的部分補回來，紅圈才不會被焦痕遮掉
      add += texture2D( uTele, vTele ).rgb * cover;
      gl_FragColor = vec4( base * cover + add, cover );
    #endif
  }
`

/** 正在演的道具 */
type Act = { node: Object3D; life: number; age: number; play: (k: number, age: number) => void; end?: () => void }

type Shock = {
  mesh: Mesh
  u: ShaderMaterial['uniforms']
  age: number
  life: number
  r0: number
  r1: number
  d0: number
  d1: number
  alpha: number
  squash: number
  ease: number
  /** 慢慢淡掉（火球、罩子）還是一閃就過（衝擊波） */
  fill: boolean
  /** 一開始每秒往上升幾公尺（越來越慢） */
  lift: number
  /** 照出去的光是幾倍 */
  shine: number
}

export type ShockOptions = {
  r0: number
  r1: number
  life: number
  pal: Palette
  /** 1 是整顆燒起來的火球，0（預設）是只有邊緣亮的殼 */
  fill?: number
  rim?: number
  /** 只畫地面以上（半球） */
  dome?: boolean
  tile?: number
  rise?: number
  /** 被雜訊咬掉多少：一開始、結束時（0 完整、1 整個沒了） */
  d0?: number
  d1?: number
  alpha?: number
  occlude?: number
  /** 高度是寬度的幾倍 */
  squash?: number
  bump?: number
  /** 脹大的速度曲線：越大一開始衝得越快 */
  ease?: number
  /** 殼撐久一點再淡（罩子張開的那一下），不是一閃就過的衝擊波 */
  hold?: boolean
  /** 一開始每秒往上升幾公尺，越來越慢（蕈狀雲的那朵雲） */
  lift?: number
  /** 照出去的光是幾倍（很高的雲要亮很多，地上才看得出來） */
  shine?: number
  /** 疊在同一個地方的好幾層，誰畫在上面（0 起算，越大越上面） */
  order?: number
}

type Pillar = {
  mesh: Mesh
  u: ShaderMaterial['uniforms']
  age: number
  life: number
  r0: number
  r1: number
  h0: number
  h1: number
  alpha: number
  fadeIn: number
  fadePow: number
}

export type PillarOptions = {
  r0: number
  r1: number
  h0: number
  h1: number
  life: number
  pal: Palette
  /** 越大越集中在中間（看起來越細、越實） */
  pow?: number
  /** 紋路有多破碎（0 是一整片光） */
  rag?: number
  cut?: number
  /** 紋路繞幾圈、沿著高度重複幾次 */
  tile?: [number, number]
  /** 紋路每秒繞多少、往上衝多少 */
  scroll?: [number, number]
  /** 頂端的半徑是底部的幾倍 */
  top?: number
  /** 底部、頂端淡出的長度（0～1） */
  ends?: [number, number]
  alpha?: number
  occlude?: number
  /** 1 的話邊緣銳利、顏色分層（火柱），0 是一片柔和的光 */
  crisp?: number
  /** 1 的話頂端是一根根尖齒（要搭配 `crisp`） */
  teeth?: number
  /** 火柱：兩側和頂端被火舌咬開多少、整根左右擺多少 */
  lick?: number
  sway?: number
  fadeIn?: number
  fadePow?: number
  /** 朝哪個方向（預設往上） */
  dir?: Vector3
}

type Decal = {
  mesh: Mesh
  /** 畫進預告貼圖的那一份（只有地上的法陣和光用） */
  twin: Mesh
  u: ShaderMaterial['uniforms']
  age: number
  life: number
  radius: number
  grow: number
  spin0: number
  spin: number
  heat: number
  reveal: number
  alpha: number
  pop: boolean
}

export type DecalOptions = {
  /** 餘燼、裂縫裡的光一開始有多亮（之後慢慢冷掉） */
  heat?: number
  /** 裂痕幾道 */
  sides?: number
  /** 每秒轉多少弧度 */
  spin?: number
  /** 一開始是最後大小的幾成（很快長到滿） */
  grow?: number
  /** 法陣花幾秒亮出來 */
  reveal?: number
  alpha?: number
  /** 圖案的亂數種子、一開始轉到哪：每隔一下重畫同一個法陣（跟著人或 boss 走的）時給一樣的，才接得起來 */
  seed?: number
  phase?: number
  /** false 的話不要一開始放大的那一下 */
  pop?: boolean
  /** 地上的法陣把底下的地壓暗幾成（0 是不壓） */
  shade?: number
}

type Spike = {
  kind: number
  x: number
  y: number
  z: number
  quat: Quaternion
  len: number
  wid: number
  t0: number
  rise: number
  hold: number
  fall: number
  burst: boolean
  tint: number
  /** 碎掉時不留霧（一次碎很多根的時候，霧會把後面整個蓋住） */
  dry?: boolean
}

/** 冰晶、岩刺 */
export const ICE = 0
export const ROCK = 1

/** 哪一套顏色用哪一張法陣（`circles.webp` 裡的第幾格）；其他的都是巨像的星盤 */
const ART = new Map([FIRE, FROST, STORM, LIGHT, HEAL].flatMap((pal, i) => [
  [pal.mid, i],
  [pal.dark, i],
]))

const MODE = { scorch: 0, frost: 1, crack: 2, sigil: 3, glow: 4 } as const
// 每一招都是大招，同時在場上的東西很多：池子要夠大，不然後面的會把前面的擠掉
const DECALS = 96
const SHOCKS = 30
const PILLARS = 44
const ICE_MAX = 320
const ROCK_MAX = 160
const WHIRLS = 4
/**
 * 龍捲的漏斗：腳的半徑是場地半徑的幾倍、往上怎麼張開（小於 1 是一離地就張開）。
 * 玩家的鏡頭很低、只看得到下半截，腳太細、太晚張開的話看起來只是一根火柱
 */
const WHIRL_FOOT = 0.42
const WHIRL_CURVE = 0.9
/** 纏著龍捲往上繞的火帶：幾條、從腳繞到頂要幾秒、繞幾圈 */
const WHIRL_BANDS = 3
const WHIRL_BAND_TIME = 1.15
const WHIRL_BAND_TURNS = 1.6
/**
 * 龍捲的三層（由裡到外）：半徑是腳的幾倍、頂端張開幾倍、紋路每秒繞多少和往上衝多少、斜著繞多少、
 * 被咬掉多少、越大越集中在中間、頂端淡出多長、多不透明。最外層的頂端張開到場地半徑的兩倍
 */
const WHIRL_LAYERS = [
  { r: 0.42, top: 3.3, scroll: [2.8, 3.6], twist: 2.6, tile: [2, 2.6], cut: 0.34, pow: 1.4, end: 0.5, alpha: 0.9, occlude: 0.55 },
  { r: 0.76, top: 4.3, scroll: [2.1, 2], twist: 2.1, tile: [4, 2.2], cut: 0.46, pow: 0.75, end: 0.36, alpha: 1, occlude: 0.92 },
  { r: 1, top: 4.76, scroll: [1.4, 1.1], twist: 1.7, tile: [4, 1.7], cut: 0.55, pow: 0.5, end: 0.28, alpha: 1, occlude: 0.95 },
] as const

/** 一道一直存在的龍捲；`end()` 之後往上竄完散掉 */
export type Twister = { end: () => void }

type Whirl = {
  on: boolean
  ending: boolean
  x: number
  z: number
  /** 頂端有多寬、腳有多細、多高、頂端甩多遠（公尺） */
  radius: number
  foot: number
  height: number
  sway: number
  pal: Palette
  /** 外層：同一個顏色再深一階 */
  crust: Palette
  age: number
  /** 長出來了多少（0～1） */
  grow: number
  seed: number
  layers: Mesh[]
  /** 纏著往上繞的火帶：每一條的拖尾、現在繞到多高（0～1） */
  bands: (Trail | null)[]
  bandY: number[]
  /** 幾種東西各自多久噴一次的計時 */
  t: number[]
}
export type DecalMode = keyof typeof MODE

/** 龍捲捲上去的火星（不往下掉）、被吸過去的一絲、碎石 */
const WHIRL_EMBER: Look = { ...LOOK.streak, gravity: -2, drag: 0.5, stretch: 0.07 }
const WHIRL_SUCK: Look = { ...LOOK.streak, gravity: 0, drag: 0, stretch: 0.06 }
const WHIRL_ROCK: Look = { ...LOOK.shard, gravity: 4, drag: 0.4, occlude: 1 }
/** 被火照紅的煙 */
const EMBER_SMOKE = new Color(0x8a3a14)

const UP = new Vector3(0, 1, 0)
const FACE = new Vector3(0, 0, 1)
const a3 = new Vector3()
const b3 = new Vector3()
const c3 = new Vector3()
const q4 = new Quaternion()
const m4 = new Matrix4()
const s3 = new Vector3()
const turn = new Quaternion()
const tint = new Color()
const glowNow = new Color()

/** 單位球面上隨機一個方向；`up` 大於 0 的話往上偏 */
function scatter(out: Vector3, up = 0): Vector3 {
  const u = Math.random() * 2 - 1
  const a = Math.random() * Math.PI * 2
  const s = Math.sqrt(1 - u * u)
  out.set(s * Math.cos(a), u, s * Math.sin(a))
  if (up > 0) {
    out.y = Math.abs(out.y) + up
    out.normalize()
  }
  return out
}

export class Vfx {
  readonly group = new Group()
  /** 特效的時間（秒），和 `fx.time` 一樣 */
  time = 0
  private readonly fx: Fx
  private readonly post: Post
  private readonly sprites: Sprites
  private readonly sphere = new SphereGeometry(1, 56, 34)
  private readonly tube: CylinderGeometry
  private readonly plane = new PlaneGeometry(2, 2)
  private readonly shocks: Shock[] = []
  private readonly pillars: Pillar[] = []
  private readonly funnel: CylinderGeometry
  private readonly whirls: Whirl[] = []
  private readonly decals: Decal[] = []
  private readonly spikes: Spike[] = []
  private readonly ice: InstancedMesh
  private readonly rock: Rocks
  private readonly iceMaterial: ShaderMaterial
  private readonly queue: { at: number; run: () => void }[] = []
  private readonly acts: Act[] = []
  /** 一直存在、要跟著時間動的材質（飛行中的火球） */
  private readonly orbs: ShaderMaterial[] = []

  constructor(scene: Scene, fx: Fx, post: Post, tele: Tele) {
    this.fx = fx
    this.post = post
    this.sprites = new Sprites(fx.spill)
    scene.add(this.group)
    this.group.add(this.sprites.mesh)
    this.tube = new CylinderGeometry(1, 1, 1, 36, 6, true)
    this.tube.translate(0, 0.5, 0)
    const blend = { blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor, transparent: true, depthWrite: false } as const
    const noise = noiseMap()

    for (let i = 0; i < SHOCKS; i++) {
      const material = new ShaderMaterial({
        vertexShader: shockVertex,
        fragmentShader: shockFragment,
        uniforms: {
          uNoise: { value: noise },
          uHot: { value: new Color() },
          uMid: { value: new Color() },
          uDark: { value: new Color() },
          uAlpha: { value: 0 },
          uTime: { value: 0 },
          uFill: { value: 0 },
          uRim: { value: 3 },
          uTile: { value: 3 },
          uRise: { value: 0.6 },
          uDissolve: { value: 0 },
          uOcclude: { value: 0 },
          uSeed: { value: 0 },
          uGround: { value: 0 },
          uBump: { value: 0 },
        },
        ...blend,
        side: DoubleSide,
      })
      const mesh = new Mesh(this.sphere, material)
      mesh.visible = false
      mesh.frustumCulled = false
      mesh.renderOrder = 5
      this.group.add(mesh)
      this.shocks.push({ mesh, u: material.uniforms, age: 0, life: 0, r0: 0, r1: 1, d0: 0, d1: 1, alpha: 1, squash: 1, ease: 3, fill: false, lift: 0, shine: 1 })
    }

    const pillarMesh = (geometry: BufferGeometry) => {
      const material = new ShaderMaterial({
        vertexShader: pillarVertex,
        fragmentShader: pillarFragment,
        uniforms: {
          uNoise: { value: noise },
          uHot: { value: new Color() },
          uMid: { value: new Color() },
          uDark: { value: new Color() },
          uCrisp: { value: 0 },
          uAlpha: { value: 0 },
          uTime: { value: 0 },
          uPow: { value: 1.6 },
          uRag: { value: 0.5 },
          uCut: { value: 0.4 },
          uTile: { value: new Vector2(2, 1) },
          uScroll: { value: new Vector2(0, 1) },
          uEnds: { value: new Vector2(0.05, 0.3) },
          uOcclude: { value: 0 },
          uSeed: { value: 0 },
          uTop: { value: 1 },
          uTeeth: { value: 0 },
          uLick: { value: 0 },
          uCurve: { value: 1 },
          uSway: { value: 0 },
          uPhase: { value: 0 },
          uTwist: { value: 0 },
        },
        ...blend,
        side: DoubleSide,
      })
      const mesh = new Mesh(geometry, material)
      mesh.visible = false
      mesh.frustumCulled = false
      mesh.renderOrder = 5
      this.group.add(mesh)
      return mesh
    }
    for (let i = 0; i < PILLARS; i++) {
      const mesh = pillarMesh(this.tube)
      this.pillars.push({ mesh, u: (mesh.material as ShaderMaterial).uniforms, age: 0, life: 0, r0: 1, r1: 1, h0: 1, h1: 1, alpha: 1, fadeIn: 0.1, fadePow: 1.5 })
    }
    // 龍捲：三層套在一起的漏斗（裡面白熱的芯、中間的火、外面一層深色的火舌），畫的順序由裡到外，外層才擋得住裡面
    this.funnel = new CylinderGeometry(1, 1, 1, 48, 28, true)
    this.funnel.translate(0, 0.5, 0)
    for (let i = 0; i < WHIRLS; i++) {
      const layers = WHIRL_LAYERS.map((_, k) => {
        const mesh = pillarMesh(this.funnel)
        mesh.renderOrder = 5 + k * 0.01
        return mesh
      })
      this.whirls.push({ on: false, ending: false, x: 0, z: 0, radius: 1, foot: 1, height: 1, sway: 0, pal: FIRE, crust: FIRE, age: 0, grow: 0, seed: 0, layers, bands: [], bandY: [], t: [0, 0, 0, 0, 0, 0, 0] })
    }

    for (let i = 0; i < DECALS; i++) {
      const material = new ShaderMaterial({
        vertexShader: decalVertex,
        fragmentShader: decalFragment,
        uniforms: {
          uNoise: { value: noise },
          uTele: { value: tele.texture },
          uTeleSpan: { value: TELE_SPAN },
          uMode: { value: 0 },
          uColA: { value: new Color() },
          uColB: { value: new Color() },
          uAlpha: { value: 0 },
          uK: { value: 0 },
          uSeed: { value: 0 },
          uSpin: { value: 0 },
          uHeat: { value: 0 },
          uSides: { value: 6 },
          uShade: { value: 0 },
          uCircles: { value: theMagic().circles },
          uArt: { value: 0 },
        },
        ...blend,
        side: DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
      const mesh = new Mesh(this.plane, material)
      mesh.visible = false
      mesh.frustumCulled = false
      mesh.renderOrder = 2
      mesh.layers.set(NO_MIRROR)
      this.group.add(mesh)
      // 同一組參數、另一個材質：畫進預告貼圖用的（不能一邊畫那張貼圖一邊讀它）
      const twin = new Mesh(this.plane, new ShaderMaterial({ vertexShader: decalVertex, fragmentShader: decalFragment, uniforms: material.uniforms, defines: { TELE_PASS: '' }, ...blend, side: DoubleSide }))
      twin.visible = false
      twin.frustumCulled = false
      tele.attach(twin)
      this.decals.push({ mesh, twin, u: material.uniforms, age: 0, life: 0, radius: 1, grow: 1, spin0: 0, spin: 0, heat: 0, reveal: 0, alpha: 1, pop: true })
    }

    this.iceMaterial = iceMaterial({ near: [4.5, 13] })
    this.ice = new InstancedMesh(theMagic().props.shard, this.iceMaterial, ICE_MAX)
    this.ice.instanceMatrix.setUsage(DynamicDrawUsage)
    this.ice.setColorAt(0, tint.setRGB(1, 1, 1))
    this.ice.count = 0
    this.ice.frustumCulled = false
    this.group.add(this.ice)
    this.rock = new Rocks('shard', ROCK_MAX, noiseMap())
    this.group.add(this.rock.mesh)
  }

  /** 一塊火（火球、火柱）照出去的光是什麼顏色：寫進 `glowNow`，`hot` 是芯佔幾成 */
  private shine(u: ShaderMaterial['uniforms'], hot: number): Fx {
    glowNow.copy(u.uMid.value as Color).lerp(u.uHot.value as Color, hot)
    const top = Math.max(glowNow.r, glowNow.g, glowNow.b)
    glowNow.lerp(tint.setRGB(top, top, top), 0.07)
    return this.fx
  }

  /** 特效少一點（畫質低、粒子數量的倍數）：和 `fx.density` 同一個數字 */
  private get density(): number {
    return this.fx.density
  }

  // ───────────────────────── 基本的零件 ─────────────────────────

  /** 一張小圖；`delay` 秒後才出現。大小是公尺（`size0` 長到 `size1`）；`rot` 有給的話固定轉這個角度（弧度，畫面上逆時針） */
  sprite(look: Look, x: number, y: number, z: number, vx: number, vy: number, vz: number, size0: number, size1: number, life: number, a: Color, b: Color, delay = 0, rot?: number) {
    this.sprites.emit(this.time + delay, look, x, y, z, vx, vy, vz, size0, size1, life, a, b, rot)
  }

  /** `seconds` 秒後做一件事（照特效的時間，定格時會跟著停） */
  later(seconds: number, run: () => void) {
    this.queue.push({ at: this.time + seconds, run })
  }

  /** 放一件自己演完就收掉的道具（盾徽、光翼、金剛杵）：`play` 每一格拿到演到幾成（0～1）和過了幾秒，`life` 秒後連材質一起丟掉 */
  act(node: Object3D, life: number, play: (k: number, age: number) => void, end?: () => void) {
    this.group.add(node)
    this.acts.push({ node, life, play, age: 0, end })
    play(0, 0)
  }

  private strike(a: Act) {
    a.node.removeFromParent()
    a.node.traverse((o) => {
      const m = (o as Mesh).material
      if (m) (m as ShaderMaterial).dispose()
    })
    a.end?.()
  }

  /** 衝擊波的殼或火球：一顆從 `r0` 脹到 `r1` 的球 */
  shock(at: Vector3, o: ShockOptions) {
    let s = this.shocks[0]
    for (const x of this.shocks) {
      if (!x.mesh.visible) {
        s = x
        break
      }
      if (x.life - x.age < s.life - s.age) s = x
    }
    s.age = 0
    s.life = o.life
    s.r0 = o.r0
    s.r1 = o.r1
    s.d0 = o.d0 ?? (o.fill ? 0 : 0.45)
    s.d1 = o.d1 ?? 0.9
    s.alpha = o.alpha ?? (o.fill ? 1 : 0.26)
    s.squash = o.squash ?? 1
    s.ease = o.ease ?? (o.fill ? 3 : 4)
    s.fill = !!o.fill || o.hold === true
    s.lift = o.lift ?? 0
    s.shine = o.shine ?? 1
    s.mesh.renderOrder = 5 + (o.order ?? 0) * 0.01
    s.mesh.visible = true
    s.mesh.position.copy(at)
    s.mesh.rotation.y = Math.random() * 6.283
    s.mesh.scale.set(o.r0, o.r0 * s.squash, o.r0)
    const u = s.u
    ;(u.uHot.value as Color).copy(o.pal.hot)
    ;(u.uMid.value as Color).copy(o.pal.mid)
    ;(u.uDark.value as Color).copy(o.pal.dark)
    u.uFill.value = o.fill ?? 0
    u.uRim.value = (o.rim ?? 3) + 2.2
    u.uTile.value = o.tile ?? 3
    u.uRise.value = o.rise ?? 0.6
    u.uOcclude.value = o.occlude ?? (o.fill ? 0.96 : 0)
    u.uSeed.value = Math.random()
    u.uGround.value = o.dome ? 1 : 0
    u.uBump.value = o.bump ?? 0
    u.uDissolve.value = s.d0
    u.uAlpha.value = s.alpha
  }

  /** 一根柱子（光柱、火柱、龍捲）：半徑 `r0`→`r1`、高度 `h0`→`h1` */
  pillar(at: Vector3, o: PillarOptions) {
    let p = this.pillars[0]
    for (const x of this.pillars) {
      if (!x.mesh.visible) {
        p = x
        break
      }
      if (x.life - x.age < p.life - p.age) p = x
    }
    p.age = 0
    p.life = o.life
    p.r0 = o.r0
    p.r1 = o.r1
    p.h0 = o.h0
    p.h1 = o.h1
    p.alpha = o.alpha ?? 1
    p.fadeIn = o.fadeIn ?? 0.08
    p.fadePow = o.fadePow ?? 1.4
    p.mesh.visible = true
    p.mesh.position.copy(at)
    if (o.dir) p.mesh.quaternion.setFromUnitVectors(UP, o.dir)
    else p.mesh.quaternion.identity()
    p.mesh.scale.set(o.r0, o.h0, o.r0)
    const u = p.u
    ;(u.uHot.value as Color).copy(o.pal.hot)
    ;(u.uMid.value as Color).copy(o.pal.mid)
    ;(u.uDark.value as Color).copy(o.pal.dark)
    u.uCrisp.value = o.crisp ?? 0
    u.uPow.value = o.pow ?? 1.6
    u.uRag.value = o.rag ?? 0.6
    u.uCut.value = o.cut ?? 0.4
    ;(u.uTile.value as Vector2).set(o.tile?.[0] ?? 2, o.tile?.[1] ?? 1)
    ;(u.uScroll.value as Vector2).set(o.scroll?.[0] ?? 0, o.scroll?.[1] ?? 1.4)
    ;(u.uEnds.value as Vector2).set(o.ends?.[0] ?? 0.04, o.ends?.[1] ?? 0.35)
    u.uOcclude.value = o.occlude ?? 0
    u.uSeed.value = Math.random()
    u.uTop.value = o.top ?? 1
    u.uTeeth.value = o.teeth ?? 0
    u.uLick.value = o.lick ?? 0
    u.uSway.value = o.sway ?? 0
    u.uPhase.value = Math.random()
    u.uAlpha.value = 0
  }

  private takeDecal(mode: DecalMode, radius: number, life: number, a: Color, b: Color, o: DecalOptions): Decal {
    let d = this.decals[0]
    let index = 0
    for (let i = 0; i < this.decals.length; i++) {
      const x = this.decals[i]
      if (!x.mesh.visible) {
        d = x
        index = i
        break
      }
      if (x.life - x.age < d.life - d.age) {
        d = x
        index = i
      }
    }
    d.age = 0
    d.life = life
    d.radius = radius
    d.grow = o.grow ?? (mode === 'sigil' ? 0.7 : 0.75)
    d.spin0 = o.phase ?? Math.random() * 6.283
    d.spin = o.spin ?? 0
    d.heat = o.heat ?? 1
    d.reveal = o.reveal ?? 0.3
    d.alpha = o.alpha ?? 1
    d.pop = o.pop ?? true
    d.mesh.visible = true
    d.twin.visible = false
    d.mesh.userData.index = index
    const u = d.u
    u.uMode.value = MODE[mode]
    ;(u.uColA.value as Color).copy(a)
    ;(u.uColB.value as Color).copy(b)
    u.uSeed.value = o.seed ?? Math.random() * 10
    u.uSides.value = o.sides ?? 6
    u.uShade.value = 0
    u.uAlpha.value = 0
    u.uArt.value = ART.get(b) ?? 5
    return d
  }

  /** 地上的痕跡：焦痕、結霜、裂痕、法陣、一片光 */
  decal(mode: DecalMode, x: number, z: number, radius: number, life: number, a: Color, b: Color, o: DecalOptions = {}) {
    const d = this.takeDecal(mode, radius, life, a, b, o)
    // 每一張高度差一點點，疊在一起不會閃
    d.mesh.position.set(x, 0.035 + (d.mesh.userData.index as number) * 0.001, z)
    d.mesh.rotation.set(-Math.PI / 2, 0, mode === 'sigil' ? 0 : Math.random() * 6.283)
    if (mode === 'sigil') d.u.uShade.value = o.shade ?? 0.4
    if (mode === 'sigil' || mode === 'glow') {
      d.twin.visible = true
      d.twin.position.copy(d.mesh.position)
      d.twin.quaternion.copy(d.mesh.quaternion)
    }
  }

  /** 立在空中的法陣：面朝 `normal` */
  sigil(at: Vector3, normal: Vector3, radius: number, life: number, pal: Palette, o: DecalOptions = {}) {
    const d = this.takeDecal('sigil', radius, life, pal.hot, pal.mid, o)
    d.mesh.position.copy(at)
    d.mesh.quaternion.setFromUnitVectors(FACE, normal)
  }

  /** 一根從 `pos` 往 `dir` 竄出來的冰晶或岩刺：`rise` 秒長出來、撐 `hold` 秒、`fall` 秒收掉（冰晶是碎掉） */
  spike(kind: number, pos: Vector3, dir: Vector3, len: number, wid: number, delay: number, rise: number, hold: number, fall = 0.3, tintK = 1) {
    if (this.spikes.length >= ICE_MAX + ROCK_MAX) return
    this.spikes.push({
      kind,
      x: pos.x,
      y: pos.y,
      z: pos.z,
      quat: new Quaternion().setFromUnitVectors(UP, dir).multiply(turn.setFromAxisAngle(UP, Math.random() * 6.283)),
      len,
      wid: kind === ICE ? wid * rand(1.5, 2.1) : wid,
      t0: this.time + delay,
      rise,
      hold,
      fall,
      burst: kind === ICE,
      tint: tintK,
    })
  }

  /** 圍著首領的冰晶（離場地中間 `reach` 公尺以內） `seconds` 秒內全部碎掉；還沒長出來的就不長了 */
  thaw(reach: number, seconds: number) {
    for (let i = this.spikes.length - 1; i >= 0; i--) {
      const s = this.spikes[i]
      if (s.kind !== ICE || Math.hypot(s.x, s.z) > reach) continue
      const age = this.time - s.t0
      if (age < 0) {
        this.spikes.splice(i, 1)
        continue
      }
      s.hold = Math.min(s.hold, Math.max(0, age - s.rise) + Math.random() * seconds)
      s.dry = true
    }
  }

  /** 一圈往外斜的尖刺，一根接一根竄出來（`wave` 是繞一圈花幾秒） */
  spikeRing(kind: number, x: number, z: number, radius: number, count: number, len: number, wid: number, o: { wave?: number; hold?: number; lean?: number; delay?: number; jitter?: number } = {}) {
    const start = Math.random() * 6.283
    const n = Math.max(3, Math.round(count * (0.6 + 0.4 * this.density)))
    for (let i = 0; i < n; i++) {
      const a = start + (i / n) * Math.PI * 2
      const r = radius * (1 + (Math.random() - 0.5) * (o.jitter ?? 0.12))
      const lean = (o.lean ?? 0.35) * rand(0.6, 1.3)
      a3.set(Math.cos(a) * r + x, 0, Math.sin(a) * r + z)
      b3.set(Math.cos(a) * lean, 1, Math.sin(a) * lean).normalize()
      this.spike(kind, a3, b3, len * rand(0.65, 1.2), wid * rand(0.8, 1.25), (o.delay ?? 0) + (i / n) * (o.wave ?? 0.25), rand(0.09, 0.14), (o.hold ?? 1) * rand(0.85, 1.15))
    }
  }

  // ───────────────────────── 整套的爆炸 ─────────────────────────

  /** 一圈火舌往外、往上竄 */
  flames(at: Vector3, count: number, size: number, pal: Palette, spread: number, speed: number, up = 1) {
    const n = Math.max(1, Math.round(count * this.density))
    for (let i = 0; i < n; i++) {
      scatter(a3, up)
      const v = speed * rand(0.35, 1)
      this.sprite(LOOK.flame, at.x + a3.x * spread, at.y + a3.y * spread * 0.6, at.z + a3.z * spread, a3.x * v, a3.y * v * 0.8, a3.z * v, size * rand(0.5, 0.9), size * rand(1, 1.6), rand(0.45, 0.9), pal.hot, pal.mid, Math.random() * 0.06)
    }
  }

  /** 幾團往上翻的煙（或塵、蒸氣） */
  smoke(at: Vector3, count: number, size: number, pal: Palette, spread: number, rise: number, delay = 0.08, look: Look = LOOK.smoke) {
    const n = Math.max(1, Math.round(count * this.density))
    for (let i = 0; i < n; i++) {
      scatter(a3, 0.4)
      this.sprite(look, at.x + a3.x * spread, at.y + a3.y * spread * 0.5, at.z + a3.z * spread, a3.x * rise * 0.6, rise * rand(0.6, 1.3), a3.z * rise * 0.6, size * rand(0.5, 0.8), size * rand(1.6, 2.6), rand(1.2, 2.3), pal.hot, pal.dark, delay + Math.random() * 0.15)
    }
  }

  /** 被速度拉長的火花往四面八方噴 */
  sparks(at: Vector3, count: number, speed: number, pal: Palette, size = 0.22, up = 0.3) {
    const n = Math.max(1, Math.round(count * this.density))
    for (let i = 0; i < n; i++) {
      scatter(a3, up)
      const v = speed * rand(0.4, 1)
      this.sprite(LOOK.streak, at.x, at.y, at.z, a3.x * v, a3.y * v, a3.z * v, size * rand(0.7, 1.3), size * 0.3, rand(0.35, 0.8), pal.spark, pal.mid)
    }
  }

  /** 揚起來的塵：貼著地面往外滾一圈 */
  dust(at: Vector3, size: number, count = 10, pal: Palette = DUST) {
    const n = Math.max(2, Math.round(count * this.density))
    const start = Math.random() * 6.283
    for (let i = 0; i < n; i++) {
      const a = start + (i / n) * Math.PI * 2 + rand(-0.2, 0.2)
      const v = size * rand(1.2, 2.4)
      this.sprite(LOOK.smoke, at.x + Math.cos(a) * size * 0.5, 0.3 + Math.random() * size * 0.15, at.z + Math.sin(a) * size * 0.5, Math.cos(a) * v, rand(0.4, 1.4), Math.sin(a) * v, size * 0.45, size * rand(1, 1.6), rand(0.9, 1.6), pal.hot, pal.dark)
    }
  }

  /**
   * 一朵爆炸雲：真的模擬出來的火球（`scripts/raid-magic/smoke.py`），脹開、翻捲、冷掉變成煙；`size` 是脹到最大時的半徑。
   * 旁邊前後腳再炸 `more` 朵小的：同一朵放大、轉一下、左右相反就看不出是同一朵。
   * 整朵往鏡頭這邊挪一點，才不會有一半埋在巨像的身體裡
   */
  boom(at: Vector3, size: number, pal: Palette, more = 0, ground = false, life = 0.6 + size * 0.075) {
    a3.subVectors(this.fx.eye, at)
    const far = a3.length()
    a3.multiplyScalar(Math.min(size * 0.55, far * 0.3) / Math.max(far, 0.01))
    const x = at.x + a3.x
    const y = at.y + a3.y + (ground ? size * 0.55 : 0)
    const z = at.z + a3.z
    const n = Math.round(more * (0.45 + 0.55 * this.density))
    for (let i = 0; i < n; i++) {
      scatter(b3, ground ? 0.7 : 0)
      const r = size * rand(0.36, 0.62)
      const d = size * rand(0.5, 0.95)
      this.sprite(LOOK.boom, x + b3.x * d, y + b3.y * d * (ground ? 0.5 : 1), z + b3.z * d, b3.x * size, b3.y * size * 0.6, b3.z * size, r * 2.3, r * 2.9, life * rand(0.6, 0.85), pal.hot, pal.mid, rand(0.01, 0.16))
    }
    this.sprite(LOOK.boom, x, y, z, 0, 0, 0, size * 2.4, size * 2.8, life, pal.hot, pal.mid)
  }

  /**
   * 爆炸：白光 → 一朵翻捲的爆炸雲 → 往外推的衝擊波 → 火舌、火花、黑煙，地上留一塊焦痕。
   * `size` 大約是火球的半徑（公尺）。火以外的顏色（巨像的能量）也用這一個。
   */
  blast(at: Vector3, size: number, pal: Palette = FIRE, o: { ground?: boolean; smoke?: boolean; pillar?: boolean; scorch?: boolean; debris?: boolean; shake?: number; ripple?: number } = {}) {
    const fx = this.fx
    const ground = o.ground ?? at.y < size * 0.7 + 0.6
    // 一開始的白光只有一兩格，馬上露出火球
    fx.flash(at, size * 2.4, 0xffffff, 0.06, 4.5)
    fx.flash(at, size * 4, pal.hex, 0.2, 1.8, 0.5)
    this.boom(at, size, pal, Math.round(1 + size * 0.7), ground)
    this.sprite(LOOK.burst, at.x, at.y, at.z, 0, 0, 0, size * 3.4, size * 6.4, 0.24, pal.hot, pal.mid)
    this.sprite(LOOK.flare, at.x, at.y, at.z, 0, 0, 0, size * 5, size * 7, 0.16, pal.hot, pal.mid)
    if (ground && size >= 1.8) this.wave(at, size * 0.5, size * 3.4, 0.36 + size * 0.03, pal, { height: Math.min(5, size * 0.75), alpha: 0.5 })
    else if (ground) fx.ring(a3.set(at.x, 0.15, at.z), size * 0.5, size * 3.6, 0.5, pal.hex, { width: 0.2, glow: 2.6 })
    else fx.ring(at, size * 0.4, size * 3, 0.36, pal.hex, { face: true, width: 0.3, glow: 2.6 })
    this.flames(at, 4 + size * 2.5, size * 0.8, pal, size * 0.5, size * 3.4, ground ? 0.5 : 0)
    if (o.smoke !== false && size >= 1.2) this.smoke(at, 1 + size, size * 0.8, SMOKE, size * 0.6, 1.6 + size * 0.45, 0.2)
    fx.burst(at, 16 + size * 12, pal.glow, { speed: 6 + size * 5, size: 0.2 + size * 0.05, life: 0.6 + size * 0.1, gravity: 9, drag: 1.6, up: ground ? 3 : 0 })
    this.sparks(at, 5 + size * 4, 9 + size * 4, pal, 0.2 + size * 0.05, ground ? 0.6 : 0)
    fx.light(at, pal.hex, 70 + size * 70, 0.36, 14 + size * 9)
    if (ground) {
      if (o.scorch !== false) this.decal('scorch', at.x, at.z, size * 1.5, 9 + size, pal.mid, pal.dark)
      if (size >= 2 && o.debris !== false) fx.debris(a3.set(at.x, 0.2, at.z), 3 + size * 2.5, 6 + size * 1.1, { size: 0.8 + size * 0.1 })
    }
    if (o.pillar ?? size >= 4) {
      // 往上竄的火柱（在半空中的話從雲的中間長出來，根部才不會從下面露出來）
      this.pillar(a3.set(at.x, ground ? 0 : at.y - size * 0.3, at.z), { r0: size * 0.5, r1: size * 0.95, h0: size * 2, h1: size * 5.5, life: 0.75, pal, pow: 1.1, rag: 1, cut: 0.4, tile: [2, 1], scroll: [0.3, 2.6], top: 0.5, ends: [0.02, 0.35], occlude: 0.9, crisp: 1, lick: 1, sway: 0.5 })
    }
    if (o.shake) fx.shake(o.shake, at)
    if (size >= 1.5) this.post.ripple(at, size * (o.ripple ?? 4.5), 0.45, Math.min(1, 0.35 + size * 0.09))
  }

  /**
   * 冰爆：一叢冰晶往 `normal` 的方向炸開（撐一下再碎成冰屑），一圈寒氣、霜霧。
   * 打在地上的話留一片霜。
   */
  frost(at: Vector3, size: number, o: { normal?: Vector3; ground?: boolean; spikes?: number; hold?: number; shake?: number } = {}) {
    const fx = this.fx
    const pal = FROST
    const ground = o.ground ?? at.y < 1.2
    const normal = o.normal ?? UP
    fx.flash(at, size * 1.8, 0xffffff, 0.06, 4)
    fx.flash(at, size * 3, pal.hex, 0.2, 1.5, 0.5)
    this.sprite(LOOK.burst, at.x, at.y, at.z, 0, 0, 0, size * 3, size * 6, 0.26, pal.hot, pal.mid)
    if (ground) fx.ring(a3.set(at.x, 0.15, at.z), size * 0.4, size * 3.2, 0.5, pal.hex, { width: 0.22, glow: 2.4 })
    else fx.ring(at, size * 0.4, size * 2.2, 0.28, pal.hex, { face: true, width: 0.26, glow: 2.4 })
    // 冰晶：繞著 normal 張開的一叢，中間幾根最長
    const n = Math.round((o.spikes ?? 4 + size * 2.4) * (0.6 + 0.4 * this.density))
    q4.setFromUnitVectors(UP, normal)
    for (let i = 0; i < n; i++) {
      const open = i === 0 ? 0 : rand(0.35, 1.15)
      const a = Math.random() * 6.283
      b3.set(Math.sin(open) * Math.cos(a), Math.cos(open), Math.sin(open) * Math.sin(a)).applyQuaternion(q4)
      c3.copy(at).addScaledVector(b3, -size * 0.25)
      this.spike(ICE, c3, b3, size * (i === 0 ? 2 : rand(0.9, 1.7)) * (1.15 - open * 0.3), size * rand(0.22, 0.34), Math.random() * 0.05, rand(0.07, 0.12), (o.hold ?? 0.85) * rand(0.8, 1.2))
    }
    this.smoke(at, 3 + size * 2, size * 0.9, STEAM, size * 0.5, 0.9, 0, LOOK.mist)
    const shards = Math.round((8 + size * 5) * this.density)
    for (let i = 0; i < shards; i++) {
      scatter(a3, 0.3)
      const v = (5 + size * 3) * rand(0.4, 1)
      this.sprite(LOOK.shard, at.x, at.y, at.z, a3.x * v, a3.y * v + 2, a3.z * v, rand(0.12, 0.3) * (1 + size * 0.15), 0.08, rand(0.5, 1), pal.hot, pal.mid)
    }
    this.glints(at, 3 + size * 2, size * 1.6, pal, size * 0.5)
    fx.burst(at, 14 + size * 8, pal.glow, { speed: 5 + size * 3, size: 0.18, life: 0.7, gravity: 6, drag: 1.8 })
    fx.light(at, pal.hex, 70 + size * 70, 0.35, 12 + size * 8)
    if (ground) this.decal('frost', at.x, at.z, size * 2.2, 7 + size, pal.hot, pal.mid)
    if (o.shake) fx.shake(o.shake, at)
    if (size >= 1.5) this.post.ripple(at, size * 3.5, 0.4, Math.min(0.8, 0.25 + size * 0.07))
  }

  /**
   * 貼著地面往外推的震波：一道齒狀的牆越推越遠、越來越矮，腳邊一圈亮邊。
   * 大範圍的招式（怒吼、蝕、天掌）用它：球形的殼從旁邊看像泡泡，牆才像「推過來」。
   * 牆是不透明的色塊（不是疊加的光），推過鏡頭的時候才不會整個畫面發白
   */
  wave(at: Vector3, r0: number, r1: number, life: number, pal: Palette, o: { height?: number; alpha?: number; ring?: number } = {}) {
    const h = o.height ?? Math.min(10, 1.6 + r1 * 0.13)
    this.pillar(a3.set(at.x, 0, at.z), { r0, r1, h0: h * 1.25, h1: h * 0.55, life, pal, pow: 0.3, rag: 1, cut: 0.44, tile: [Math.max(6, Math.round(r1 * 0.5)), 0.6], scroll: [0, 1.5], top: 1.12, ends: [0, 0.04], alpha: Math.min(1, (o.alpha ?? 0.62) + 0.34), fadeIn: 0.04, fadePow: 0.75, crisp: 1, occlude: 0.85, teeth: 1 })
    this.fx.ring(a3.set(at.x, 0.2, at.z), r0, r1 * 1.01, life * 0.96, o.ring ?? pal.hex, { width: 0.14, glow: 3 })
  }

  /** 打中的那一下：一圈往外刺的尖刺，`r` 是刺到多遠（球形的殼不管從哪裡看都是一個圓，像泡泡） */
  pop(at: Vector3, r: number, pal: Palette, life = 0.3) {
    this.sprite(LOOK.burst, at.x, at.y, at.z, 0, 0, 0, r * 1.1, r * 2.2, life, pal.hot, pal.mid)
  }

  /** 一閃一閃的星芒，散在 `spread` 公尺內、前後錯開 */
  glints(at: Vector3, count: number, spread: number, pal: Palette, size: number) {
    const n = Math.max(1, Math.round(count * this.density))
    for (let i = 0; i < n; i++) {
      scatter(a3)
      const d = spread * Math.random()
      this.sprite(LOOK.flare, at.x + a3.x * d, at.y + a3.y * d, at.z + a3.z * d, 0, 0, 0, size * rand(0.6, 1.4), size * 0.3, rand(0.25, 0.5), pal.hot, pal.mid, Math.random() * 0.4)
    }
  }

  /**
   * 落雷：一道粗的主幹加幾條分岔從天上劈到 `at`，再補一道細的白光；打到的地方炸開一團電光、火花亂跳，
   * 地上留下焦黑的裂痕，旁邊再竄幾道小電弧。`size` 1 是普通的一道，2 以上是很粗的。
   */
  thunder(at: Vector3, size: number, o: { from?: Vector3; pal?: Palette; scar?: boolean; shake?: number } = {}) {
    const fx = this.fx
    const pal = o.pal ?? STORM
    const from = o.from ?? c3.set(at.x + rand(-5, 5) * size, at.y + 44, at.z + rand(-5, 5) * size)
    const top = new Vector3().copy(from)
    const hit = new Vector3().copy(at)
    // 貼著鏡頭劈下來的話整個畫面會白掉：越近，閃光和那一團電光越小；再大的雷，那一團光也有個上限
    const near = Math.min(1, Math.max(0.3, (hit.distanceTo(fx.listener) - 2) / 10))
    const glow = Math.min(size, 2.6) * near
    // 閃電本體也一樣：貼著鏡頭的那一道細一點、暗一點（光暈在畫面上會被放得很大）
    const thin = 0.45 + 0.55 * near
    fx.bolt(top, hit, pal.hex, { width: 0.2 * size * thin, life: 0.3, fork: Math.round((2 + size * 1.6) * thin), glow: 3.6 * (0.6 + 0.4 * near), jag: 1.6 + size * 0.5 })
    fx.bolt(top, hit, 0xffffff, { width: 0.09 * size * thin, life: 0.16, glow: 4 * (0.6 + 0.4 * near), jag: 1 + size * 0.3 })
    // 沿著落雷的一柱光
    a3.subVectors(top, hit)
    const height = a3.length()
    this.pillar(hit, { r0: 0.5 * size, r1: 1.3 * size, h0: height, h1: height, life: 0.3, pal: { ...pal, hot: pal.mid }, pow: 2.6, rag: 0.7, cut: 0.35, tile: [2, height * 0.04], scroll: [0, 6], ends: [0.0, 0.5], dir: a3.divideScalar(height), fadeIn: 0.02, fadePow: 2, alpha: 0.6 * near })
    fx.flash(hit, glow * 3, 0xffffff, 0.07, 5.5)
    fx.flash(hit, glow * 5.5, pal.hex, 0.22, 2.2, 0.4)
    this.sprite(LOOK.zap, hit.x, hit.y, hit.z, 0, 0, 0, glow * 4, glow * 7, 0.28, pal.hot, pal.mid)
    fx.ring(a3.set(hit.x, Math.max(0.15, hit.y), hit.z), size * 0.4, size * 3.4, 0.4, pal.hex, { width: 0.2, glow: 2.8, face: hit.y > 1.5 })
    this.sparks(hit, 8 + size * 5, 12 + size * 4, pal, 0.2 + size * 0.05, 0.4)
    fx.burst(hit, 14 + size * 8, pal.glow, { speed: 9 + size * 3, size: 0.2, life: 0.4, gravity: 8 })
    fx.light(hit, pal.hex, 220 * size, 0.2, 40 + size * 12)
    if ((o.scar ?? true) && hit.y < 1.5) this.decal('crack', hit.x, hit.z, size * 1.8, 6, pal.mid, pal.dark, { sides: 5, heat: 1.2 })
    // 打完之後旁邊還有幾道小電弧在跳
    const arcs = Math.round(2 + size)
    for (let i = 0; i < arcs; i++) {
      this.later(0.08 + i * 0.07, () => {
        scatter(a3, 0.2).multiplyScalar(size * rand(1.2, 2.6)).add(hit)
        if (a3.y < 0.1) a3.y = 0.1
        fx.bolt(hit, a3, pal.hex, { width: 0.06 * size, life: 0.14, glow: 3, jag: 0.5 })
      })
    }
    if (o.shake) fx.shake(o.shake, hit)
    if (size >= 1.5) this.post.ripple(hit, size * 4, 0.35, Math.min(0.8, 0.3 + size * 0.1))
  }

  /**
   * 聖光：一道從天上照下來的光柱，底下一個轉動的法陣，星芒和羽毛往上飄。
   * `size` 是光柱的半徑（公尺），`height` 是光柱有多高
   */
  holy(at: Vector3, size: number, o: { height?: number; life?: number; pal?: Palette; sigil?: boolean; shake?: number } = {}) {
    const fx = this.fx
    const pal = o.pal ?? LIGHT
    const life = o.life ?? 0.8
    const base = a3.set(at.x, Math.min(at.y, 0.05), at.z).clone()
    const height = o.height ?? 46
    // 落在自己身上（或旁邊）的光柱就在鏡頭前面，照原樣畫整個畫面會是一片金白：離鏡頭越近越細、越淡（和落雷一樣）
    const near = Math.min(1, Math.max(0.22, (Math.hypot(at.x - fx.listener.x, at.z - fx.listener.z) - 2) / 11))
    const thin = 0.6 + 0.4 * near
    this.pillar(base, { r0: size * 0.6 * thin, r1: size * 1.05 * thin, h0: height, h1: height, life, pal: { ...pal, hot: pal.mid }, pow: 1.5, rag: 0.6, cut: 0.34, tile: [3, height * 0.03], scroll: [0.15, 2.4], ends: [0.0, 0.45], fadeIn: 0.1, fadePow: 1.6, alpha: 0.34 * near })
    this.pillar(base, { r0: size * 0.42 * thin, r1: size * 0.8 * thin, h0: height, h1: height, life: life * 0.92, pal: { ...pal, dark: pal.mid }, pow: 1.1, rag: 1, cut: 0.56, tile: [4, height * 0.03], scroll: [0.12, 4.4], ends: [0.0, 0.5], fadeIn: 0.06, fadePow: 1.3, crisp: 1, occlude: 0.5, alpha: 0.3 + 0.7 * near })
    fx.flash(at, size * 2.4 * near, 0xffffff, 0.08, 4)
    this.sprite(LOOK.flare, at.x, at.y + 0.6, at.z, 0, 0, 0, size * 4 * thin, size * 6 * thin, 0.4, pal.hot, pal.mid)
    fx.ring(a3.set(at.x, 0.15, at.z), size * 0.4, size * 3.4, 0.6, pal.hex, { width: 0.2, glow: 2.6 })
    if (o.sigil !== false) this.decal('sigil', at.x, at.z, size * 2.4, life + 0.7, pal.hot, pal.mid, { sides: 8, spin: 1.2, reveal: 0.22 })
    const petals = Math.round((6 + size * 5) * this.density)
    for (let i = 0; i < petals; i++) {
      const a = Math.random() * 6.283
      const r = Math.sqrt(Math.random()) * size * 1.2
      this.sprite(LOOK.petal, at.x + Math.cos(a) * r, 0.2 + Math.random() * 2, at.z + Math.sin(a) * r, Math.cos(a) * 0.6, rand(2.5, 6), Math.sin(a) * 0.6, rand(0.25, 0.5), 0.2, rand(0.9, 1.6), pal.hot, pal.mid, Math.random() * 0.3)
    }
    this.glints(a3.set(at.x, at.y + 1.5, at.z), 3 + size * 2, size * 1.8, pal, 0.9)
    fx.burst(a3.set(at.x, 0.6, at.z), 18 + size * 8, pal.glow, { speed: 3 + size, life: 1.1, up: 5, gravity: -2, size: 0.2 })
    fx.light(at, pal.hex, 110 + size * 70, 0.5, 16 + size * 8)
    if (o.shake) fx.shake(o.shake, at)
  }

  /**
   * 蕈狀雲：一朵真的模擬出來的（火球離地往上捲、把煙吸成一根柄），腳邊一圈火球前後腳炸開；
   * 地面兩道震波的牆往外推，碎石、火舌、一大片焦黑裂開的地。`size` 大約是地面那顆火球的半徑（公尺）。
   * 畫面的震動、定格、泛白由呼叫的人照距離決定。
   */
  nuke(at: Vector3, size: number, pal: Palette = FIRE) {
    const fx = this.fx
    const x = at.x
    const z = at.z
    const ground = new Vector3(x, 0.2, z)
    const base = new Vector3(x, 0, z)
    const mid = new Vector3(x, size * 0.5, z)
    const crust: Palette = { ...pal, hot: pal.mid, mid: pal.dark, dark: tint.copy(pal.dark).multiplyScalar(0.16).clone() }
    const core: Palette = { ...pal, mid: pal.hot }
    fx.flash(mid, size * 4, 0xffffff, 0.09, 6)
    fx.flash(mid, size * 6, pal.hex, 0.4, 2.2, 0.5)
    this.sprite(LOOK.flare, x, mid.y, z, 0, 0, 0, size * 7, size * 10, 0.2, pal.hot, pal.mid)
    this.sprite(LOOK.burst, x, mid.y, z, 0, 0, 0, size * 4, size * 8.5, 0.32, pal.hot, pal.mid)
    // 那朵雲、腳邊一圈前後腳炸開的火球
    this.sprite(LOOK.cloud, x, 0, z, 0, 0, 0, size * 3.7, size * 4.1, 3.6, pal.hot, pal.mid)
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * 6.283 + rand(-0.3, 0.3)
      const r = size * rand(0.55, 0.9)
      const at2 = new Vector3(x + Math.cos(a) * r, 0.3, z + Math.sin(a) * r)
      this.later(0.03 + i * 0.045, () => this.boom(at2, size * rand(0.36, 0.52), pal, 0, true))
    }
    // 兩道牆往外推、一根白熱的光往上衝
    this.wave(ground, size * 0.5, size * 3.5, 0.85, pal, { height: size * 0.55 })
    this.later(0.16, () => this.wave(ground, size * 0.4, size * 2.5, 0.75, crust, { height: size * 0.4, alpha: 0.5 }))
    this.pillar(base, { r0: size * 0.12, r1: size * 0.3, h0: size * 1.2, h1: size * 5, life: 0.6, pal: core, pow: 2, rag: 0.4, scroll: [0, 5], ends: [0, 0.4], alpha: 0.7 })
    fx.light(mid, pal.hex, 420, 1.3, size * 9)
    this.flames(ground, 30, size * 0.5, pal, size * 0.6, size * 2.2, 0.7)
    this.sparks(ground, 44, size * 4, pal, 0.36, 0.7)
    this.smoke(mid, 10, size * 0.55, SMOKE, size * 0.7, size * 0.5, 0.35)
    this.dust(ground, size * 0.9, 18)
    this.decal('scorch', x, z, size * 1.7, 16, pal.mid, pal.dark, { heat: 1.8 })
    this.decal('crack', x, z, size * 1.4, 14, pal.mid, pal.dark, { sides: 11, heat: 1.8 })
    fx.debris(ground, 36, size * 2, { size: 1.6 })
    fx.burst(ground, 80, pal.glow, { speed: size * 3, size: 0.4, life: 1.2, gravity: 9, drag: 1.2, up: 6 })
    fx.ring(ground, size * 0.4, size * 4, 0.8, pal.hex, { width: 0.3, glow: 3 })
    fx.ring(ground, size * 0.3, size * 2.6, 0.55, 0xffffff, { width: 0.2, glow: 3.4 })
    // 之後幾秒：火雨從雲裡掉下來，雲底下的煙一團一團往上補
    for (let i = 0; i < 5; i++) {
      this.later(0.5 + i * 0.42, () => {
        const h = size * (1.5 + i * 0.3)
        const n = Math.round(9 * this.density)
        for (let k = 0; k < n; k++) {
          const a = Math.random() * 6.283
          const r = size * rand(0.3, 1.25)
          this.sprite(LOOK.streak, x + Math.cos(a) * r, h + rand(-1, 1) * size * 0.3, z + Math.sin(a) * r, Math.cos(a) * rand(2, 9), rand(-3, 5), Math.sin(a) * rand(2, 9), 0.34, 0.1, rand(0.7, 1.4), pal.spark, pal.mid)
        }
        this.sprite(LOOK.smoke, x + rand(-1, 1) * size * 0.3, h * 0.55, z + rand(-1, 1) * size * 0.3, rand(-1, 1), size * 0.35, rand(-1, 1), size * 0.5, size * 1.1, rand(1.6, 2.4), SMOKE.hot, SMOKE.dark)
      })
    }
    this.post.ripple(mid, size * 5.5, 0.75, 1)
  }

  /**
   * 天雷：三道粗雷前後腳劈在同一點，落點炸開一顆電光的球、一道牆往外推，電弧貼著地面往四面八方爬，
   * 地上烙下一大片裂痕，最後留一根慢慢散掉的光柱。`size` 2 已經很大，4 以上是整個場地都看得到的那種。
   * 畫面的震動、定格、泛白由呼叫的人決定。
   */
  megabolt(at: Vector3, size: number, o: { from?: Vector3; pal?: Palette } = {}) {
    const fx = this.fx
    const pal = o.pal ?? STORM
    const hit = new Vector3().copy(at)
    const sky = o.from ? new Vector3().copy(o.from) : new Vector3(at.x + rand(-4, 4) * size, at.y + 50, at.z + rand(-4, 4) * size)
    const onGround = hit.y < 2
    const ground = new Vector3(hit.x, 0.2, hit.z)
    // 同 thunder：貼著鏡頭的、特別大的，那一團光都要收斂
    const glow = Math.min(size, 2.6) * Math.min(1, Math.max(0.3, (hit.distanceTo(fx.listener) - 2) / 10))
    this.thunder(hit, size, { from: sky, pal, scar: false })
    for (let i = 1; i < 3; i++) {
      this.later(i * 0.06, () => {
        const from = new Vector3(sky.x + rand(-7, 7) * size, sky.y, sky.z + rand(-7, 7) * size)
        fx.bolt(from, hit, pal.hex, { width: 0.26 * size, life: 0.3, fork: 4, glow: 3.6, jag: 2.4 + size * 0.5 })
        fx.bolt(from, hit, 0xffffff, { width: 0.1 * size, life: 0.16, glow: 4, jag: 1.2 })
        fx.flash(hit, glow * 4, pal.hex, 0.16, 2.6, 0.4)
      })
    }
    // 一根粗的光柱（裡面是一絲一絲往下衝的電光），打完還留著一根細的
    this.pillar(onGround ? ground.clone().setY(0) : hit, { r0: 0.8 * size, r1: 1.9 * size, h0: 52, h1: 52, life: 0.5, pal, pow: 1.3, rag: 1, cut: 0.5, tile: [3, 2.4], scroll: [0.4, -7], ends: [0, 0.4], fadeIn: 0.03, fadePow: 1.5, crisp: 1, occlude: 0.5 })
    this.pillar(onGround ? ground.clone().setY(0) : hit, { r0: 0.3 * size, r1: 0.6 * size, h0: 52, h1: 52, life: 1.1, pal: { ...pal, hot: pal.mid }, pow: 2.2, rag: 0.7, cut: 0.4, tile: [2, 2], scroll: [0.2, -4], ends: [0, 0.5], fadeIn: 0.05, fadePow: 1.2, alpha: 0.5 })
    // 落點：一朵電光的雲炸開
    this.boom(hit, size * 1.7, pal, 4, onGround, 0.9)
    this.sprite(LOOK.zap, hit.x, hit.y + 0.5, hit.z, 0, 0, 0, glow * 5, glow * 9, 0.34, pal.hot, pal.mid)
    this.sprite(LOOK.burst, hit.x, hit.y + 0.5, hit.z, 0, 0, 0, glow * 4, glow * 8, 0.3, pal.hot, pal.mid)
    this.sparks(hit, 30 + size * 8, 16 + size * 5, pal, 0.3, 0.5)
    fx.burst(hit, 40 + size * 14, pal.glow, { speed: 12 + size * 4, size: 0.26, life: 0.7, gravity: 8, up: 4 })
    fx.light(hit, pal.hex, 500, 0.5, 60 + size * 10)
    if (onGround) {
      this.wave(ground, size * 0.6, size * 5.2, 0.6, pal, { height: Math.min(7, size * 1.5) })
      this.decal('crack', hit.x, hit.z, size * 2.8, 12, pal.mid, pal.dark, { sides: 9, heat: 1.7 })
      this.decal('scorch', hit.x, hit.z, size * 2.2, 12, pal.mid, pal.dark, { heat: 1.4 })
      fx.debris(ground, 10 + size * 6, 8 + size * 2.4, { size: 1.3 })
      this.dust(ground, size * 1.1, 12)
    }
    // 貼著地面（或從落點往外）爬出去的電弧
    const arcs = Math.round((5 + size * 2) * (0.5 + 0.5 * this.density))
    const start = Math.random() * 6.283
    for (let i = 0; i < arcs; i++) {
      const a = start + (i / arcs) * 6.283 + rand(-0.3, 0.3)
      const reach = size * rand(2.4, 4.6)
      this.later(0.03 + Math.random() * 0.16, () => {
        const to = new Vector3(hit.x + Math.cos(a) * reach, onGround ? 0.25 : Math.max(0.25, hit.y + rand(-1, 1) * reach * 0.5), hit.z + Math.sin(a) * reach)
        fx.bolt(onGround ? ground : hit, to, pal.hex, { width: 0.09 * size, life: 0.24, glow: 3.2, jag: 0.9, fork: 1 })
        this.sprite(LOOK.zap, to.x, to.y + 0.3, to.z, 0, 0, 0, size * 0.8, size * 1.6, 0.2, pal.hot, pal.mid)
      })
    }
    this.post.ripple(hit, size * 7, 0.5, 1)
  }

  /** 龍捲表面上的一點：高度 `y`（0～1）、角度 `ang`，`k` 是離中心軸幾倍半徑（1 是表面） */
  private whirlPoint(w: Whirl, y: number, ang: number, k: number, out: Vector3): Vector3 {
    const t = this.time
    const r = w.foot * (1 + (WHIRL_LAYERS[2].top - 1) * y ** WHIRL_CURVE) * (1 + 0.14 * Math.sin(y * 9 - t * 5 + w.seed * 6) * y) * k
    const s = w.sway * y * y
    return out.set(w.x + Math.sin(y * 2.6 + t * 1.9 + w.seed * 4) * s + Math.cos(ang) * r, y * w.height * (0.25 + 0.75 * w.grow), w.z + Math.cos(y * 2.1 - t * 1.5 + w.seed * 9) * s + Math.sin(ang) * r)
  }

  /**
   * 龍捲（炎龍捲）：一根從地面捲上天的火漏斗，`radius` 是它燒到的範圍：腳比這細、頂端張開到兩倍，整根一邊轉一邊甩；
   * 火舌從表面被甩出去、火星和碎石繞著它往上捲、頂端翻出一團團被火照紅的黑煙，地上一圈被吸過去的火。
   * 一直存在到回傳的 `end()` 被叫到為止；`life` 是預計撐幾秒（地上的焦痕留多久）。
   */
  twister(x: number, z: number, radius: number, height: number, life: number, pal: Palette = FIRE): Twister {
    let w = this.whirls[0]
    for (const c of this.whirls) {
      if (!c.on) {
        w = c
        break
      }
      if (c.age > w.age) w = c
    }
    w.on = true
    w.ending = false
    w.x = x
    w.z = z
    w.radius = radius
    w.foot = radius * WHIRL_FOOT
    w.height = height
    w.sway = radius * 0.34
    w.pal = pal
    w.crust = { ...pal, hot: pal.mid, mid: pal.dark, dark: pal.dark.clone().multiplyScalar(0.3) }
    w.age = 0
    w.grow = 0
    w.seed = Math.random()
    w.t.fill(0)
    this.dropBands(w)
    for (let i = 0; i < WHIRL_BANDS; i++) {
      w.bands[i] = null
      w.bandY[i] = i / WHIRL_BANDS
    }
    const looks = [{ ...pal, mid: pal.hot }, pal, w.crust]
    for (let i = 0; i < w.layers.length; i++) {
      const L = WHIRL_LAYERS[i]
      const mesh = w.layers[i]
      const u = (mesh.material as ShaderMaterial).uniforms
      ;(u.uHot.value as Color).copy(looks[i].hot)
      ;(u.uMid.value as Color).copy(looks[i].mid)
      ;(u.uDark.value as Color).copy(looks[i].dark)
      u.uCrisp.value = i === 0 ? 0 : 1
      u.uPow.value = L.pow
      u.uRag.value = i === 0 ? 0.5 : 1
      u.uCut.value = L.cut
      ;(u.uTile.value as Vector2).set(L.tile[0], L.tile[1])
      ;(u.uScroll.value as Vector2).set(L.scroll[0], L.scroll[1])
      ;(u.uEnds.value as Vector2).set(0, L.end)
      u.uOcclude.value = L.occlude
      u.uSeed.value = Math.random()
      u.uTop.value = L.top
      u.uTeeth.value = 0
      u.uCurve.value = WHIRL_CURVE
      u.uTwist.value = L.twist
      u.uPhase.value = w.seed
      u.uAlpha.value = 0
      mesh.visible = true
    }
    // 點起來的那一下：地面炸開一圈火，裂痕和焦痕留到龍捲散掉之後
    const at = new Vector3(x, 0.6, z)
    this.blast(at, radius * 0.5, pal, { ground: true, pillar: false, scorch: false })
    this.wave(at, 1, radius * 2.2, 0.6, pal, { height: 3.5 })
    this.decal('scorch', x, z, radius * 1.5, life + 9, pal.mid, pal.dark, { heat: 1.7 })
    this.decal('crack', x, z, radius * 1.15, life + 7, pal.mid, pal.dark, { sides: 8, heat: 1.6 })
    const me = w
    const born = w.seed
    return {
      end: () => {
        // 池子裡同一格已經被下一道龍捲拿去用的話就不管了
        if (me.on && me.seed === born) me.ending = true
      },
    }
  }

  private dropBands(w: Whirl) {
    for (let i = 0; i < w.bands.length; i++) {
      w.bands[i]?.end()
      w.bands[i] = null
    }
  }

  private updateWhirls(dt: number) {
    const fx = this.fx
    const time = this.time
    const density = Math.max(0.45, this.density)
    for (const w of this.whirls) {
      if (!w.on) continue
      w.age += dt
      w.grow += ((w.ending ? 0 : 1) - w.grow) * (1 - Math.exp(-dt * (w.ending ? 3.4 : 5)))
      if (w.ending && w.grow < 0.03) {
        w.on = false
        for (const mesh of w.layers) mesh.visible = false
        this.dropBands(w)
        continue
      }
      const pal = w.pal
      const g = w.grow
      // 火帶：一條一條從腳邊纏著漏斗繞上去，到頂就放掉、從腳邊再來一條
      for (let i = 0; i < w.bandY.length; i++) {
        let y = w.bandY[i] + dt / WHIRL_BAND_TIME
        if (y > 0.86 || w.ending) {
          w.bands[i]?.end()
          w.bands[i] = null
          if (w.ending) continue
          y = 0.02
        }
        w.bandY[i] = y
        // 不要白熱的芯：一整條白的話看起來像光劍，要的是一條橘色的火帶
        const band = (w.bands[i] ??= fx.trail(0.6 + w.radius * 0.18, pal.hex, 1.5, 0.42, 0.2))
        band.move(this.whirlPoint(w, y, w.seed * 9 + i * (6.283 / WHIRL_BANDS) + y * 6.283 * WHIRL_BAND_TURNS + time * 2.4, 1.05, a3))
      }
      const h = w.height * (0.25 + 0.75 * g)
      for (let i = 0; i < w.layers.length; i++) {
        const L = WHIRL_LAYERS[i]
        const mesh = w.layers[i]
        const r = w.foot * L.r
        mesh.position.set(w.x, 0, w.z)
        mesh.scale.set(r, h, r)
        const u = (mesh.material as ShaderMaterial).uniforms
        u.uTime.value = time
        u.uAlpha.value = L.alpha * Math.min(1, g * 1.5)
        // 擺動是照公尺算的：每一層的半徑不一樣，換回它自己的單位才會疊在一起
        u.uSway.value = w.sway / r
        if (i === 1) this.shine(u, 0.25).spill.column(w.x, w.z, 0, h, r * 1.6, glowNow, 4.5 * g * (0.9 + 0.1 * Math.sin(time * 17 + w.seed * 9)))
      }
      for (let i = 0; i < w.t.length; i++) w.t[i] += dt
      // 從表面被甩出去的火舌：越高的越大
      let every = 0.022 / density
      while (w.t[0] > every) {
        w.t[0] -= every
        const y = 0.04 + Math.random() ** 1.3 * 0.9
        const a = Math.random() * 6.283
        const p = this.whirlPoint(w, y, a, 1.02, a3)
        const v = rand(9, 15) * (0.5 + y)
        this.sprite(LOOK.flame, p.x, p.y, p.z, -Math.sin(a) * v + Math.cos(a) * 2, rand(3, 8), Math.cos(a) * v + Math.sin(a) * 2, rand(1.3, 2) * (0.7 + y * 1.4) * g, rand(2.2, 3.2) * (0.7 + y * 1.4) * g, rand(0.32, 0.55), pal.hot, pal.mid)
      }
      // 繞著往上捲的火星
      every = 0.014 / density
      while (w.t[1] > every) {
        w.t[1] -= every
        const y = Math.random() * 0.95
        const a = Math.random() * 6.283
        const p = this.whirlPoint(w, y, a, rand(1, 1.5), a3)
        const v = rand(14, 24)
        this.sprite(WHIRL_EMBER, p.x, p.y, p.z, -Math.sin(a) * v, rand(6, 15), Math.cos(a) * v, rand(0.22, 0.4), 0.08, rand(0.4, 0.8), pal.spark, pal.mid)
      }
      // 地上：燒到的範圍邊上一圈繞著轉的火牆，更外面是被吸過去的火絲
      every = 0.02 / density
      while (w.t[2] > every) {
        w.t[2] -= every
        const a = Math.random() * 6.283
        const ca = Math.cos(a)
        const sa = Math.sin(a)
        if (Math.random() < 0.65) {
          const r = w.radius * rand(0.78, 1.08)
          const v = rand(7, 11)
          this.sprite(LOOK.flame, w.x + ca * r, 0.05, w.z + sa * r, -sa * v - ca * 3, rand(1, 3), ca * v - sa * 3, rand(1.5, 2.2) * g, rand(2.6, 3.8) * g, rand(0.4, 0.7), pal.hot, pal.mid)
        } else {
          const r = w.radius * rand(1.5, 2.8)
          this.sprite(WHIRL_SUCK, w.x + ca * r, rand(0.3, 2.5), w.z + sa * r, -sa * 12 - ca * 16, rand(1, 5), ca * 12 - sa * 16, 0.3, 0.1, rand(0.35, 0.55), pal.spark, pal.mid)
        }
      }
      // 被捲上去的碎石：一塊塊黑的剪影，襯在火前面
      every = 0.045 / density
      while (w.t[3] > every) {
        w.t[3] -= every
        const y = Math.random() * 0.6
        const a = Math.random() * 6.283
        const p = this.whirlPoint(w, y, a, rand(1.1, 2.1), a3)
        const v = rand(11, 18)
        this.sprite(WHIRL_ROCK, p.x, p.y, p.z, -Math.sin(a) * v, rand(4, 10), Math.cos(a) * v, rand(0.5, 1.3), 0.4, rand(0.7, 1.3), DUST.hot, SMOKE.dark)
      }
      // 腳邊一團白熱的火光
      if (w.t[6] > 0.09) {
        w.t[6] = 0
        this.sprite(LOOK.flare, w.x + rand(-0.5, 0.5), rand(0.8, 2.4), w.z + rand(-0.5, 0.5), 0, 2, 0, w.foot * 2.2 * g, w.foot * 3.4 * g, 0.22, pal.hot, pal.mid)
      }
      // 頂端翻出來的黑煙（底下被火照紅）
      if (w.t[4] > 0.16 / density) {
        w.t[4] = 0
        const a = Math.random() * 6.283
        const p = this.whirlPoint(w, rand(0.8, 1), a, rand(0.5, 1.1), a3)
        this.sprite(LOOK.smoke, p.x, p.y, p.z, -Math.sin(a) * 5, rand(1.5, 3.5), Math.cos(a) * 5, w.radius * 0.6 * g, w.radius * 1.3 * g, rand(1.5, 2.3), EMBER_SMOKE, SMOKE.dark)
      }
      // 火光一閃一閃照在地上，每隔一下一圈熱浪貼著地面推出去
      if (w.t[5] > 0.45) {
        w.t[5] = 0
        this.decal('glow', w.x, w.z, w.radius * 3.4, 0.7, pal.mid, pal.mid, { alpha: 0.85 * g, pop: false })
        fx.light(a3.set(w.x, 4, w.z), pal.hex, 280 * g, 0.6, w.radius * 8)
        fx.ring(a3.set(w.x, 0.2, w.z), w.foot, w.radius * 2, 0.6, pal.hex, { width: 0.2, glow: 2.4 })
      }
    }
  }

  /**
   * 一招開始時腳下亮起來的法陣，加一圈往上竄的光；`sides` 是多邊形幾個邊（每個流派不一樣）。
   * 大招（`big`）的比較大、撐得比較久，外面多一圈。
   */
  castCircle(x: number, z: number, pal: Palette, sides: number, big: boolean) {
    const radius = big ? 4.6 : 2.4
    const life = big ? 1.9 : 0.9
    this.decal('sigil', x, z, radius, life, pal.hot, pal.mid, { sides, spin: big ? 1.6 : 2.4, reveal: big ? 0.3 : 0.16 })
    this.decal('glow', x, z, radius * 1.5, life * 0.8, pal.mid, pal.mid, { alpha: 0.2 })
    this.pillar(a3.set(x, 0, z), { r0: radius * 0.92, r1: radius * 0.98, h0: big ? 5 : 2.4, h1: big ? 9 : 3.6, life: life * 0.8, pal, pow: 0.7, rag: 0.9, cut: 0.45, tile: [4, 1], scroll: [0.2, 1.6], ends: [0.0, 0.85], alpha: big ? 0.4 : 0.3, fadeIn: 0.15 })
    if (big) this.decal('sigil', x, z, radius * 1.7, life, pal.mid, pal.dark, { sides: sides * 2, spin: -0.7, reveal: 0.4, alpha: 0.4 })
  }

  /** 註冊一個要跟著時間動的材質（飛行中的火球）；回傳的材質由呼叫的人自己釋放 */
  orb(pal: Palette, o: { tile?: number; rise?: number; bump?: number; dissolve?: number; occlude?: number; fill?: number; rim?: number } = {}): ShaderMaterial {
    const material = new ShaderMaterial({
      vertexShader: shockVertex,
      fragmentShader: shockFragment,
      uniforms: {
        uNoise: { value: noiseMap() },
        uHot: { value: pal.hot.clone() },
        uMid: { value: pal.mid.clone() },
        uDark: { value: pal.dark.clone() },
        uAlpha: { value: 1 },
        uTime: { value: 0 },
        uFill: { value: o.fill ?? 1 },
        uRim: { value: o.rim ?? 2 },
        uTile: { value: o.tile ?? 2 },
        uRise: { value: o.rise ?? 1.6 },
        uDissolve: { value: o.dissolve ?? 0.2 },
        uOcclude: { value: o.occlude ?? 0.96 },
        uSeed: { value: Math.random() },
        uGround: { value: 0 },
        uBump: { value: o.bump ?? 0.5 },
      },
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    })
    this.orbs.push(material)
    return material
  }

  // ───────────────────────── 每一格 ─────────────────────────

  update(dt: number) {
    this.time += dt
    const time = this.time
    this.sprites.flush(time)
    for (const m of this.orbs) m.uniforms.uTime.value = time

    for (let i = this.queue.length - 1; i >= 0; i--) {
      if (this.queue[i].at > time) continue
      const job = this.queue[i]
      this.queue.splice(i, 1)
      job.run()
    }

    for (let i = this.acts.length - 1; i >= 0; i--) {
      const a = this.acts[i]
      a.age += dt
      if (a.age < a.life) a.play(a.age / a.life, a.age)
      else {
        this.acts.splice(i, 1)
        this.strike(a)
      }
    }

    for (const s of this.shocks) {
      if (!s.mesh.visible) continue
      s.age += dt
      const k = s.age / s.life
      if (k >= 1) {
        s.mesh.visible = false
        continue
      }
      const e = 1 - (1 - k) ** s.ease
      const r = s.r0 + (s.r1 - s.r0) * e
      s.mesh.scale.set(r, r * s.squash, r)
      if (s.lift) s.mesh.position.y += s.lift * (1 - k) * dt
      s.u.uTime.value = time
      s.u.uDissolve.value = s.d0 + (s.d1 - s.d0) * k
      s.u.uAlpha.value = s.alpha * (s.fill ? Math.min(1, (1 - k) * 2.5) : (1 - k) ** 1.7)
      // 燒起來的火球照亮四周；只有一圈亮邊的殼不算
      if (s.u.uFill.value > 0.5) this.shine(s.u, 0.3).spill.point(s.mesh.position.x, s.mesh.position.y, s.mesh.position.z, r, glowNow, r * r * s.squash * 2.6 * s.shine * (1 - k) ** (s.lift ? 0.8 : 1.5))
    }

    for (const p of this.pillars) {
      if (!p.mesh.visible) continue
      p.age += dt
      const k = p.age / p.life
      if (k >= 1) {
        p.mesh.visible = false
        continue
      }
      const e = 1 - (1 - k) ** 3
      const r = p.r0 + (p.r1 - p.r0) * e
      p.mesh.scale.set(r, p.h0 + (p.h1 - p.h0) * e, r)
      p.u.uTime.value = time
      p.u.uAlpha.value = p.alpha * Math.min(1, k / p.fadeIn) * (1 - k) ** p.fadePow
      const { spill } = this.shine(p.u, 0.25)
      const at = p.mesh.position
      const h = p.mesh.scale.y
      if (p.u.uTeeth.value > 0) spill.ring(at.x, at.z, r, h, glowNow, h * 0.32 * p.u.uAlpha.value)
      else {
        a3.set(0, h, 0).applyQuaternion(p.mesh.quaternion).add(at)
        spill.line(at.x, at.y, at.z, a3.x, a3.y, a3.z, r, glowNow, Math.min(5, r) * 0.7 * p.u.uAlpha.value)
      }
    }

    for (const d of this.decals) {
      if (!d.mesh.visible) continue
      d.age += dt
      const k = d.age / d.life
      if (k >= 1) {
        d.mesh.visible = d.twin.visible = false
        continue
      }
      const pop = d.pop ? Math.min(1, d.age / 0.14) : 1
      d.mesh.scale.setScalar(d.radius * (d.grow + (1 - d.grow) * (1 - (1 - pop) ** 3)))
      if (d.twin.visible) d.twin.scale.copy(d.mesh.scale)
      d.u.uK.value = Math.min(1, d.age / d.reveal)
      d.u.uSpin.value = d.spin0 + d.spin * d.age
      // 餘燼：前四分之一的時間最亮，之後慢慢冷掉
      d.u.uHeat.value = d.heat * Math.max(0, 1 - k * 2.2) ** 2
      d.u.uAlpha.value = d.alpha * Math.min(1, d.age / 0.08) * Math.min(1, (1 - k) * 3.5)
    }

    this.updateWhirls(dt)
    this.updateSpikes(time)
  }

  private updateSpikes(time: number) {
    let ice = 0
    for (let i = this.spikes.length - 1; i >= 0; i--) {
      const s = this.spikes[i]
      const age = time - s.t0
      if (age < 0) continue
      const end = s.rise + s.hold + s.fall
      if (age >= end || (s.burst && age >= s.rise + s.hold)) {
        if (s.burst) this.shatter(s)
        this.spikes.splice(i, 1)
        continue
      }
      // 竄出來時衝過頭一點再彈回來；岩刺最後沉回地裡
      let e = 1
      if (age < s.rise) {
        const t = age / s.rise
        e = 1 + 1.9 * (t - 1) ** 3 + 0.9 * (t - 1) ** 2
      } else if (age > s.rise + s.hold) {
        e = 1 - (age - s.rise - s.hold) / s.fall
      }
      a3.set(s.x, s.y, s.z)
      // 岩刺是實心的：剛好長在鏡頭前面的縮小讓開（量的是整根離鏡頭最近的地方）
      if (s.kind !== ICE) {
        b3.set(0, 1, 0).applyQuaternion(s.quat)
        const along = Math.min(s.len, Math.max(0, s3.copy(this.fx.eye).sub(a3).dot(b3)))
        const k = clearOfLens(b3.multiplyScalar(along).add(a3).distanceTo(this.fx.eye))
        if (k < 0.02) continue
        e *= k
        s3.set(s.wid * k, s.len * Math.max(0.001, e), s.wid * k)
      } else s3.set(s.wid, s.len * Math.max(0.001, e), s.wid)
      m4.compose(a3, s.quat, s3)
      if (s.kind === ICE) {
        if (ice >= ICE_MAX) continue
        this.ice.setColorAt(ice, tint.setScalar(s.tint))
        this.ice.setMatrixAt(ice++, m4)
      } else this.rock.put(m4, tint.setHex(0x7d7a88).multiplyScalar(s.tint), Math.max(0, 1 - age / 1.1) ** 1.5)
    }
    this.rock.done()
    this.ice.count = ice
    if (ice > 0) {
      this.ice.instanceMatrix.needsUpdate = true
      if (this.ice.instanceColor) this.ice.instanceColor.needsUpdate = true
    }
  }

  /** 冰晶碎掉：沿著它灑一把冰屑和一點霧 */
  private shatter(s: Spike) {
    b3.set(0, 1, 0).applyQuaternion(s.quat)
    const n = Math.max(2, Math.round((2 + s.len * 1.6) * this.density))
    for (let i = 0; i < n; i++) {
      const t = Math.random() * s.len
      const x = s.x + b3.x * t
      const y = s.y + b3.y * t
      const z = s.z + b3.z * t
      scatter(a3, 0.2)
      const v = rand(2, 6)
      this.sprite(LOOK.shard, x, y, z, a3.x * v, a3.y * v + 1.5, a3.z * v, rand(0.14, 0.34) * (1 + s.wid), 0.08, rand(0.5, 0.95), FROST.hot, FROST.mid)
    }
    if (s.len > 1.5 && !s.dry) this.sprite(LOOK.mist, s.x + b3.x * s.len * 0.5, s.y + b3.y * s.len * 0.5, s.z + b3.z * s.len * 0.5, 0, 0.6, 0, s.len * 0.5, s.len * 1.1, 0.9, STEAM.hot, STEAM.mid)
    this.fx.spark(s.x + b3.x * s.len, s.y + b3.y * s.len, s.z + b3.z * s.len, 0, 1, 0, FROST.glow, 0.5, 0.3, 0, 1, 2.4)
  }

  /** 全部清掉（換一局） */
  clear() {
    for (const s of this.shocks) s.mesh.visible = false
    for (const p of this.pillars) p.mesh.visible = false
    for (const d of this.decals) d.mesh.visible = d.twin.visible = false
    for (const w of this.whirls) {
      w.on = false
      for (const mesh of w.layers) mesh.visible = false
      this.dropBands(w)
    }
    this.spikes.length = 0
    this.queue.length = 0
    for (const a of this.acts.splice(0)) this.strike(a)
    this.ice.count = this.rock.mesh.count = 0
  }

  /** 不再用的火球材質 */
  release(material: ShaderMaterial) {
    const i = this.orbs.indexOf(material)
    if (i >= 0) this.orbs.splice(i, 1)
    material.dispose()
  }

  dispose() {
    for (const a of this.acts.splice(0)) this.strike(a)
    this.sprites.dispose()
    for (const s of this.shocks) (s.mesh.material as ShaderMaterial).dispose()
    for (const p of this.pillars) (p.mesh.material as ShaderMaterial).dispose()
    for (const w of this.whirls) for (const mesh of w.layers) (mesh.material as ShaderMaterial).dispose()
    this.funnel.dispose()
    for (const d of this.decals) {
      ;(d.mesh.material as ShaderMaterial).dispose()
      ;(d.twin.material as ShaderMaterial).dispose()
      d.twin.removeFromParent()
    }
    for (const m of this.orbs) m.dispose()
    this.orbs.length = 0
    this.sphere.dispose()
    this.tube.dispose()
    this.plane.dispose()
    this.iceMaterial.dispose()
    this.rock.dispose()
    this.group.removeFromParent()
  }
}
