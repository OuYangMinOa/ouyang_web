// 後處理：場景先畫到一張浮點數的貼圖上（亮度可以超過 1，保留多重取樣的反鋸齒），
// 很亮的地方（法術、核心、月亮、地上發光的刻紋）往外暈開（泛光），最後才做色調映射和調色：
// 邊緣一點點色散、四個角暗一點、底片的顆粒；被打到時邊緣泛紅、倒下時褪色、「蝕」炸開時整個畫面白一下。
//
// 重擊的時候畫面本身也要有反應：爆炸的地方往外推一圈扭曲的波（`ripple`）、整個畫面朝爆點拉出放射狀的殘影和色散（`jolt`）、
// 帶顏色的閃光（`glare`）、最重的那幾下插一兩格黑白反差的畫面（`impact`）。這些都會自己退掉；
// 系統設定了「減少動態效果」的話扭曲、殘影和黑白格都不做，閃光也淡很多。
//
// 自動收光（`meter`）：四個人的大招疊在一起時，光是加上去的，整個畫面會越疊越白、什麼都看不清楚。
// 所以每一格量一次「照現在的曝光，整個畫面平均有多亮」，超過 `METER_KNEE` 之後多出來的只算 `METER_SLOPE` 成：
// 曝光自動壓下來，最亮的芯還是亮的，周圍暗下去，對比留得住。壓下去很快（重擊的那一下還是會閃）、放回來慢一點。
// 暈開的光另外收：一大片都在發光的時候（火柱、天雷）它像一層霧，蓋掉站在前面的人和火焰自己的層次，
// 整個畫面平均的光暈超過 `HAZE_KNEE` 就按比例收小；平常和小招式不受影響。
import {
  Color,
  DepthTexture,
  HalfFloatType,
  PerspectiveCamera,
  RawShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type Camera,
  type Scene,
  type ShaderMaterial,
  type Texture,
  UnsignedIntType,
  type WebGLRenderer,
} from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { Contact } from './ao'
import { noiseMap } from './fx'
import { prime } from './gpu'
import { Shafts } from './shafts'

/** 超過這個亮度才暈開 */
const THRESHOLD = 1.05
/** 平常泛光的強度 */
const BLOOM = 0.46
/** 很亮的顏色留住多少本色（0 是照 ACES 洗白） */
const HUE_KEEP = 0.42
const RIPPLES = 4
/** 兩次黑白格至少隔這麼久（秒）：閃太密對眼睛不好 */
const IMPACT_GAP = 1.4
/** 整個畫面的閃光：這麼短的時間內（秒）再來一次就減弱 */
const FLASH_GAP = 0.4
/** 閃光有多少是把場景照亮、有多少是蓋在上面的一層光 */
const FLASH_LIFT = 2.4
const FLASH_VEIL = 0.4
/**
 * 自動收光：畫面的平均亮度（顯示出來的亮度，0～1）超過 `METER_KNEE` 之後多出來的只算 `METER_SLOPE` 成，最多到 `METER_MAX`；
 * 曝光最低壓到 `METER_FLOOR`。平常的畫面大約 0.4，不會動到
 */
const METER_KNEE = 0.54
const METER_SLOPE = 0.3
const METER_MAX = 0.66
const METER_FLOOR = 0.4
/** 取樣的格子（每一格取一點，每一格的位置都抖一下）、試幾種曝光（每一種是前一種的 `METER_STEP` 倍） */
const METER_GRID = [16, 9] as const
const METER_TRIES = 8
const METER_STEP = Math.pow(METER_FLOOR, 1 / (METER_TRIES - 1))
/** 量的時候用的曲線吃多少曝光才和畫面上實際的色調映射一樣亮（拿截圖的平均亮度對出來的） */
const METER_GAIN = 0.83
/** 暈開的光：整個畫面平均超過這麼多就收小，收得多兇 */
const HAZE_KNEE = 0.12
const HAZE_SLOPE = 3
/** 曝光壓下去、放回來各要多久（秒） */
const METER_ATTACK = 0.1
const METER_RELEASE = 0.22
/** 暈開的光收下去要多久（秒） */
const HAZE_ATTACK = 0.03

/**
 * 量亮度：在整張畫面上取一格一格的點，算出「曝光乘上 e 之後，顯示出來平均有多亮」，
 * e 從 1 一路試到 `METER_FLOOR`，找出剛好落在目標亮度的那個曝光；再和上一格的結果慢慢靠過去。
 * 畫在一張 1×1 的貼圖上：r 是這一格要用的曝光、g 是不壓的話平均有多亮（除錯用）、a 是暈開的光留幾成
 */
const meterFragment = /* glsl */ `
  precision highp float;
  #define METER_GAIN ${METER_GAIN.toFixed(3)}
  uniform sampler2D tDiffuse;
  uniform sampler2D tGlow;
  uniform float uGlow;
  uniform sampler2D tPrev;
  uniform vec2 uJitter;
  uniform vec3 uRate;
  uniform float uReset;
  uniform float uOn;
  uniform float uExposure;
  uniform float uDim;
  uniform float uAdd;
  uniform float uTint;
  varying vec2 vUv;
  // 顯示出來的亮度：和調色用的色調映射（ACES）差不多的曲線、加一點對比、乘上整個畫面的色調，再換成螢幕上的數值
  float shown( float x ) {
    x *= uExposure * METER_GAIN;
    float y = clamp( ( x * ( 2.51 * x + 0.03 ) ) / ( x * ( 2.43 * x + 0.59 ) + 0.14 ), 0.0, 1.0 );
    y = mix( y, y * y * ( 3.0 - 2.0 * y ), 0.18 ) * uTint;
    return pow( y, 0.4545 );
  }
  void main() {
    vec4 last = texture2D( tPrev, vec2( 0.5 ) );
    float haze = 0.0;
    for ( int y = 0; y < ${METER_GRID[1]}; y++ ) {
      for ( int x = 0; x < ${METER_GRID[0]}; x++ ) {
        vec3 g = texture2D( tGlow, ( vec2( float( x ), float( y ) ) + uJitter ) / vec2( ${METER_GRID[0]}.0, ${METER_GRID[1]}.0 ) ).rgb;
        float peak = max( g.r, max( g.g, g.b ) );
        haze += peak >= 0.0 ? min( peak, 16.0 ) : 0.0;
      }
    }
    haze *= uGlow / ${METER_GRID[0] * METER_GRID[1]}.0;
    float soft = 1.0 / ( 1.0 + max( haze - ${HAZE_KNEE.toFixed(3)}, 0.0 ) * ${HAZE_SLOPE.toFixed(2)} );
    // 收得比曝光快：火柱砸下來的那一下就要收住；稍微靠一下上一格，取樣的抖動才不會變成閃爍
    soft = last.a > 0.0 && last.a <= 1.0 ? mix( mix( last.a, soft, soft < last.a ? uRate.z : uRate.x ), soft, uReset ) : soft;
    float sums[ ${METER_TRIES} ];
    for ( int i = 0; i < ${METER_TRIES}; i++ ) sums[ i ] = 0.0;
    for ( int y = 0; y < ${METER_GRID[1]}; y++ ) {
      for ( int x = 0; x < ${METER_GRID[0]}; x++ ) {
        vec2 uv = ( vec2( float( x ), float( y ) ) + uJitter ) / vec2( ${METER_GRID[0]}.0, ${METER_GRID[1]}.0 );
        float lum = dot( texture2D( tDiffuse, uv ).rgb + texture2D( tGlow, uv ).rgb * uGlow * soft, vec3( 0.2126, 0.7152, 0.0722 ) );
        // 壞掉的像素（無限大、不是數字）當成沒有，不然整張的平均會跟著壞掉
        lum = lum >= 0.0 ? min( lum, 64.0 ) : 0.0;
        // 和調色的時候一樣：周圍暗下來、四個角暗一點、整個畫面的閃光
        lum *= mix( 1.0, 0.3 + 0.7 * smoothstep( 0.15, 1.5, lum ), uDim );
        vec2 q = uv - 0.5;
        lum = lum * ( 1.0 - dot( q, q ) * 0.62 ) * ( 1.0 + uAdd * ${FLASH_LIFT.toFixed(2)} ) + uAdd * ${FLASH_VEIL.toFixed(2)};
        float e = 1.0;
        for ( int i = 0; i < ${METER_TRIES}; i++ ) {
          sums[ i ] += shown( lum * e );
          e *= ${METER_STEP.toFixed(5)};
        }
      }
    }
    float count = ${METER_GRID[0] * METER_GRID[1]}.0;
    float open = sums[ 0 ] / count;
    float want = open <= ${METER_KNEE.toFixed(3)} ? open : min( ${METER_MAX.toFixed(3)}, ${METER_KNEE.toFixed(3)} + ( open - ${METER_KNEE.toFixed(3)} ) * ${METER_SLOPE.toFixed(3)} );
    // 從 1 往下找：第一個不超過目標的曝光，和前一個之間內插
    float found = 1.0;
    float lastE = 1.0;
    float lastM = open;
    bool done = open <= want + 0.0001;
    float e = 1.0;
    for ( int i = 1; i < ${METER_TRIES}; i++ ) {
      e *= ${METER_STEP.toFixed(5)};
      float m = sums[ i ] / count;
      if ( ! done ) {
        if ( m <= want ) {
          found = mix( lastE, e, clamp( ( lastM - want ) / max( lastM - m, 0.00001 ), 0.0, 1.0 ) );
          done = true;
        } else {
          found = e;
        }
        lastE = e;
        lastM = m;
      }
    }
    float prev = mix( last.r, 1.0, uReset );
    // 上一格的結果萬一壞了（不在合理的範圍裡）就從頭來
    prev = prev >= ${(METER_FLOOR * 0.9).toFixed(3)} ? min( prev, 1.0 ) : 1.0;
    found = mix( 1.0, found, uOn );
    found = found >= ${METER_FLOOR.toFixed(3)} ? min( found, 1.0 ) : ( found < ${METER_FLOOR.toFixed(3)} ? ${METER_FLOOR.toFixed(3)} : 1.0 );
    float next = mix( prev, found, found < prev ? uRate.x : uRate.y );
    gl_FragColor = vec4( next, open, found, soft );
  }
`

const gradeVertex = /* glsl */ `
  precision highp float;
  uniform mat4 modelViewMatrix;
  uniform mat4 projectionMatrix;
  attribute vec3 position;
  attribute vec2 uv;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
  }
`
const gradeFragment = /* glsl */ `
  precision highp float;
  uniform sampler2D tDiffuse;
  uniform sampler2D tGlow;
  uniform float uGlow;
  uniform sampler2D tAo;
  uniform float uAo;
  uniform sampler2D uNoise;
  uniform float uTime;
  uniform float uAspect;
  uniform float uAberration;
  uniform float uHurt;
  uniform float uGrey;
  uniform float uFlash;
  uniform vec3 uGlare;
  uniform vec3 uTint;
  uniform vec4 uRipple[ ${RIPPLES} ];
  uniform float uBlur;
  uniform vec2 uBlurAt;
  uniform float uSplit;
  uniform float uDim;
  uniform float uFrost;
  uniform float uHeat;
  uniform float uHeatT;
  uniform vec4 uImpact;
  uniform sampler2D tMeter;
  #include <tonemapping_pars_fragment>
  #include <colorspace_pars_fragment>
  varying vec2 vUv;
  float gGlow;
  // 場景（乘上接觸陰影；會發光的東西不受影響）加上暈開的光。場景的透明度是記號：0～1 是「吃多少暈開的光」
  // （日蝕的圓盤不吃），超過 1 的部分是「少吃多少接觸陰影」（角色是 2，完全不吃）
  vec3 finish( vec4 c, vec3 glow, float open ) {
    float lum = dot( c.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
    return c.rgb * mix( 1.0, open, uAo * ( 1.0 - smoothstep( 0.7, 1.8, lum ) ) * clamp( 2.0 - c.a, 0.0, 1.0 ) ) + glow * gGlow * mix( 0.18, 1.0, clamp( c.a, 0.0, 1.0 ) );
  }
  float hash( vec2 p ) {
    return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
  }
  void main() {
    // 自動收光（見檔頭）：曝光和暈開的光各剩幾成；讀到不合理的數字就當作沒有收
    vec4 meter = texture2D( tMeter, vec2( 0.5 ) );
    float expo = meter.r >= ${(METER_FLOOR * 0.9).toFixed(3)} ? min( meter.r, 1.0 ) : 1.0;
    gGlow = uGlow * ( meter.a > 0.05 ? min( meter.a, 1.0 ) : 1.0 );
    vec2 uv = vUv;
    // 衝擊波：一圈往外推的扭曲（波前面的畫面被往外擠、後面的被往裡拉）
    for ( int i = 0; i < ${RIPPLES}; i++ ) {
      vec4 rp = uRipple[ i ];
      if ( rp.w > 0.0 ) {
        vec2 d = ( uv - rp.xy ) * vec2( uAspect, 1.0 );
        float dist = length( d );
        float x = ( dist - rp.z ) / ( 0.03 + rp.z * 0.16 );
        float wave = x * exp( -x * x * 1.6 );
        // 中心附近推得越來越少：每個方向都往外推一樣多的話，正中央會拉出一朵放射狀的花
        uv -= d / max( dist, 0.06 ) / vec2( uAspect, 1.0 ) * wave * rp.w * 0.075;
      }
    }
    vec2 q = uv - 0.5;
    float r2 = dot( q, q );
    // 色散：越靠邊緣紅藍分得越開；重擊時整個畫面都分開一下
    vec2 shift = q * ( r2 * uAberration + uSplit * 0.03 );
    vec3 c;
    float open = uAo > 0.0 ? texture2D( tAo, uv ).r : 1.0;
    if ( uBlur > 0.002 ) {
      // 放射狀的殘影：朝爆點的方向取幾次樣，遠的偏紅、近的偏藍
      vec2 dir = ( uv - uBlurAt ) * uBlur * 0.11;
      float jitter = hash( gl_FragCoord.xy );
      vec3 acc = vec3( 0.0 );
      vec3 total = vec3( 0.0 );
      for ( int i = 0; i < 8; i++ ) {
        float t = ( float( i ) + jitter ) / 8.0;
        vec3 w = vec3( t, 1.0 - abs( t * 2.0 - 1.0 ), 1.0 - t ) + 0.15;
        vec2 from = uv - dir * t + shift * ( 1.0 - t * 2.0 );
        acc += finish( texture2D( tDiffuse, from ), texture2D( tGlow, from ).rgb, open ) * w;
        total += w;
      }
      c = acc / total;
    } else {
      // 暈開的光本來就糊，不用跟著分三次讀
      vec4 mid = texture2D( tDiffuse, uv );
      mid.rb = vec2( texture2D( tDiffuse, uv - shift ).r, texture2D( tDiffuse, uv + shift ).b );
      c = finish( mid, texture2D( tGlow, uv ).rgb, open );
    }
    // 放大招時周圍暗下來：暗的地方更暗，發光的特效不受影響
    float lum = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
    c *= mix( 1.0, 0.3 + 0.7 * smoothstep( 0.15, 1.5, lum ), uDim );
    c *= 1.0 - r2 * 0.62;
    // 閃光：大部分是把場景照亮（乘上去），只有一點點是蓋一層光；全部用加的話，畫面會變成一片牛奶
    vec3 burst = uFlash * vec3( 0.9, 0.85, 0.8 ) + uGlare;
    c = c * ( 1.0 + burst * ${FLASH_LIFT.toFixed(2)} ) + burst * ${FLASH_VEIL.toFixed(2)};
    c *= expo;
    // 色調映射：ACES 會把很亮的顏色一路洗成白的（紫色的閃電、藍色的冰全變成白霧）；
    // 摻一部分「只壓亮度、顏色不變」的版本，亮的地方才留得住自己的顏色
    float peak = max( c.r, max( c.g, c.b ) );
    vec3 pure = c / max( peak, 0.0001 ) * ACESFilmicToneMapping( vec3( peak ) );
    c = mix( ACESFilmicToneMapping( c ), pure, ${HUE_KEEP.toFixed(2)} * smoothstep( 0.6, 2.0, peak ) );
    float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
    // 調色：陰影偏冷、亮的地方偏暖，彩度和對比加一點
    c = mix( vec3( l ), c, 1.12 - uGrey );
    c *= mix( vec3( 0.94, 0.99, 1.08 ), vec3( 1.05, 1.0, 0.95 ), smoothstep( 0.0, 0.7, l ) );
    c = mix( c, c * c * ( 3.0 - 2.0 * c ), 0.18 );
    c *= uTint;
    // 重擊的那一兩格：只剩黑白兩個色階（第一格反過來），亮的地方帶一點那一招的顏色
    if ( uImpact.w > 0.0 ) {
      float hard = smoothstep( 0.3, 0.42, l );
      vec3 ink = mix( vec3( 0.02, 0.02, 0.05 ), mix( vec3( 1.0 ), uImpact.rgb, 0.35 ), uImpact.w > 1.5 ? 1.0 - hard : hard );
      c = mix( c, ink, 0.92 );
    }
    // 被打到：邊緣泛紅
    c = mix( c, vec3( 0.75, 0.05, 0.08 ), smoothstep( 0.08, 0.5, r2 ) * uHurt );
    // 永冬：畫面邊緣結一圈霜
    if ( uFrost > 0.002 ) {
      float ice = texture2D( uNoise, vUv * vec2( uAspect, 1.0 ) * 1.3 ).r * 0.6 + texture2D( uNoise, vUv * vec2( uAspect, 1.0 ) * 4.0 ).g * 0.4;
      float rim = smoothstep( 0.72 - uFrost * 0.3, 0.86, sqrt( r2 ) * 1.25 + ( ice - 0.5 ) * 0.4 );
      c = mix( c, vec3( 0.62, 0.84, 1.0 ) * ( 0.6 + 0.5 * ice ), rim * min( 1.0, uFrost * 1.4 ) * 0.7 );
    }
    // 焚天：火舌從畫面下緣往上竄，兩邊高、中間矮（不擋住角色和準星）；根部黃、尖端紅、邊緣透過去。
    // 顏色在色調映射之後才疊上去，不會被洗成粉白
    if ( uHeat > 0.002 ) {
      vec2 hv = vUv * vec2( uAspect, 1.0 );
      hv.x += ( texture2D( uNoise, vec2( hv.x * 0.7, hv.y * 0.6 - uHeatT * 0.35 ) ).r - 0.5 ) * vUv.y * 1.2;
      float lick = texture2D( uNoise, vec2( hv.x * 2.3, hv.y * 0.7 - uHeatT * 0.7 ) ).g;
      float fine = texture2D( uNoise, vec2( hv.x * 5.2 + 0.37, hv.y * 1.5 - uHeatT * 1.3 ) ).b;
      float side = abs( vUv.x * 2.0 - 1.0 );
      float up = vUv.y / ( uHeat * ( 0.13 + 0.36 * side * side ) );
      float burn = 1.0 - up - ( lick - 0.3 ) * ( 0.5 + 1.1 * up ) - ( fine - 0.5 ) * 0.35;
      vec3 flame = mix( vec3( 0.42, 0.02, 0.0 ), vec3( 0.95, 0.2, 0.01 ), smoothstep( 0.0, 0.3, burn ) );
      flame = mix( flame, vec3( 1.0, 0.5, 0.06 ), smoothstep( 0.25, 0.6, burn ) );
      flame = mix( flame, vec3( 1.0, 0.8, 0.3 ), smoothstep( 0.6, 1.0, burn ) );
      c = mix( c, flame, smoothstep( 0.0, 0.3, burn ) * min( 1.0, uHeat * 2.0 ) * 0.88 );
    }
    gl_FragColor = sRGBTransferOETF( vec4( max( c, 0.0 ), 1.0 ) );
    // 底片的顆粒：換成螢幕上的數值之後才加（之前加的話暗的地方會被放大十幾倍，天空整片都是雜點）。
    // 暗的地方只留剛好蓋掉色階的一點點，亮的地方多一些
    vec2 seed = gl_FragCoord.xy + fract( uTime ) * 61.0;
    float grain = hash( seed ) + hash( seed + 17.3 ) - 1.0;
    gl_FragColor.rgb += grain * mix( 0.6, 1.7, smoothstep( 0.02, 0.4, l ) ) / 255.0;
  }
`

/**
 * 泛光。算法就是 three 的 `UnrealBloomPass`，只差最後一步：它會把結果疊回場景那張貼圖，
 * 可是那張有多重取樣，疊一次就要整張重新合併一次，內顯上光這一下就要六、七毫秒。
 * 這裡只算到「暈開的光」為止，留在 `result`，測光和調色的時候自己加上去，畫面是一樣的。
 *
 * 挑亮的地方時多做一件事：特別亮的壓到 `GLARE_MAX` 以下。閃電的芯、好幾層疊在一起的光可以亮到二、三十，
 * 照原樣暈開的話半個畫面都是白霧；壓過之後芯還是白的，光暈留在它旁邊，後面的東西看得見
 */
const GLARE_KNEE = 1.6
const GLARE_MAX = 3.6
const brightFragment = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform float luminosityThreshold;
  uniform float smoothWidth;
  varying vec2 vUv;
  void main() {
    vec3 c = texture2D( tDiffuse, vUv ).rgb;
    float m = max( c.r, max( c.g, c.b ) );
    float over = max( m - ${GLARE_KNEE.toFixed(2)}, 0.0 );
    float want = min( m, ${GLARE_KNEE.toFixed(2)} ) + over / ( 1.0 + over / ${(GLARE_MAX - GLARE_KNEE).toFixed(2)} );
    gl_FragColor = vec4( c * ( want / max( m, 0.0001 ) ) * smoothstep( luminosityThreshold, luminosityThreshold + smoothWidth, luminance( c ) ), 1.0 );
  }
`

class Bloom extends UnrealBloomPass {
  private readonly quad = new FullScreenQuad()

  constructor(size: Vector2, strength: number, radius: number, threshold: number) {
    super(size, strength, radius, threshold)
    this.materialHighPassFilter.fragmentShader = brightFragment
  }

  get result(): Texture {
    return this.target.texture
  }

  /** 結果所在的那一張（光束也加在上面） */
  get target(): WebGLRenderTarget {
    return this.renderTargetsHorizontal[0]
  }

  spread(renderer: WebGLRenderer, scene: Texture) {
    const pass = (material: ShaderMaterial, to: WebGLRenderTarget) => {
      this.quad.material = material
      renderer.setRenderTarget(to)
      this.quad.render(renderer)
    }
    // 挑出亮的地方 → 一層比一層小、每一層都橫著糊一次直著糊一次 → 全部疊起來
    const bright = this.materialHighPassFilter
    bright.uniforms.tDiffuse.value = scene
    bright.uniforms.luminosityThreshold.value = this.threshold
    pass(bright, this.renderTargetBright)
    let from = this.renderTargetBright
    for (let i = 0; i < this.nMips; i++) {
      const blur = this.separableBlurMaterials[i]
      blur.uniforms.colorTexture.value = from.texture
      blur.uniforms.direction.value = ACROSS
      pass(blur, this.renderTargetsHorizontal[i])
      blur.uniforms.colorTexture.value = this.renderTargetsHorizontal[i].texture
      blur.uniforms.direction.value = DOWNWARD
      pass(blur, this.renderTargetsVertical[i])
      from = this.renderTargetsVertical[i]
    }
    const mix = this.compositeMaterial
    mix.uniforms.bloomStrength.value = this.strength
    mix.uniforms.bloomRadius.value = this.radius
    pass(mix, this.renderTargetsHorizontal[0])
  }

  override dispose() {
    super.dispose()
    this.quad.dispose()
  }
}

type Ripple = { at: Vector3; radius: number; age: number; life: number; power: number }

const view = new Vector3()
const ACROSS = new Vector2(1, 0)
const DOWNWARD = new Vector2(0, 1)

export class Post {
  private readonly renderer: WebGLRenderer
  private readonly target: WebGLRenderTarget
  private readonly bloom: Bloom
  /** 接觸陰影：要讀深度圖，用到時才做 */
  private contact: Contact | null = null
  /** 月亮的光束：同上 */
  private shafts: Shafts | null = null
  private readonly grade: RawShaderMaterial
  private readonly quad: FullScreenQuad
  /** 自動收光：兩張 1×1 的貼圖輪流寫（這一格的結果要參考上一格的）、量亮度的那一道 */
  private readonly meters: [WebGLRenderTarget, WebGLRenderTarget]
  private readonly meter: RawShaderMaterial
  private readonly meterQuad: FullScreenQuad
  private meterAt = 0
  private meterFresh = true
  private meterDt = 1 / 60
  private meterFrame = 0
  private readonly size = new Vector2()
  private readonly ripples: Ripple[] = []
  private readonly rippleValue: Vector4[] = []
  private readonly glareColor = new Color(0, 0, 0)
  /** 留比較久的那一層閃光、它每秒退多快；`glareSum` 是兩層加起來（畫面和測光用的都是這個） */
  private readonly linger = new Color(0, 0, 0)
  private lingerRate = 3
  private readonly glareSum = new Color(0, 0, 0)
  private readonly impactColor = new Color(1, 1, 1)
  /** 整個畫面的色調（大招把天色染掉）：現在的、這一格有人要的 */
  private readonly mood = new Color(1, 1, 1)
  private readonly moodWant = new Color(1, 1, 1)
  private readonly blurAt = new Vector2(0.5, 0.5)
  private readonly blurWorld = new Vector3()
  /** 鏡頭上一格在哪：離爆點越遠，殘影越淡 */
  private readonly eye = new Vector3()
  private blurPinned = false
  /** 黑白格還剩幾秒、離下一次能再用還有幾秒 */
  private impactLeft = 0
  private impactWait = 0
  private flashWait = 0
  /** 系統設定了「減少動態效果」 */
  private readonly calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  /** 畫質：泛光開著沒、接觸陰影和光束開著沒，反鋸齒每個像素取幾個樣（改了要呼叫 `resize`） */
  glow = true
  rich = false
  samples = 4
  /** 選單的背景：衝擊收斂一點（不插黑白格、閃光和殘影減半） */
  quiet = false
  /** 自動收光開著沒 */
  limit = true
  /** 月亮：方向、顏色（場景那邊的同一份）、光束多強 */
  moon: { dir: Vector3; color: Color; beams: number } | null = null
  /** 被打到（0～1，自己慢慢退）、倒下時褪色（0～1）、整個畫面的白光（0～1） */
  hurt = 0
  grey = 0
  flash = 0
  /** 放射狀的殘影、整個畫面的色散、泛光多出來的強度：都會自己退 */
  blur = 0
  split = 0
  boost = 0
  /** 周圍暗下來（0～1）、畫面邊緣結霜（0～1）、畫面邊緣燒起來（0～1）：要的人每一格自己設 */
  dim = 0
  frost = 0
  heat = 0

  constructor(renderer: WebGLRenderer) {
    this.renderer = renderer
    renderer.getDrawingBufferSize(this.size)
    this.target = new WebGLRenderTarget(this.size.x, this.size.y, { type: HalfFloatType, samples: this.samples })
    this.bloom = new Bloom(this.size.clone(), BLOOM, 0.6, THRESHOLD)
    for (let i = 0; i < RIPPLES; i++) this.rippleValue.push(new Vector4())
    const meter = () => new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false })
    this.meters = [meter(), meter()]
    this.meter = new RawShaderMaterial({
      vertexShader: gradeVertex,
      fragmentShader: meterFragment,
      uniforms: {
        tDiffuse: { value: this.target.texture },
        tGlow: { value: this.bloom.result },
        uGlow: { value: 1 },
        tPrev: { value: this.meters[0].texture },
        uJitter: { value: new Vector2(0.5, 0.5) },
        uRate: { value: new Vector3() },
        uReset: { value: 1 },
        uOn: { value: 1 },
        uExposure: { value: 1 },
        uDim: { value: 0 },
        uAdd: { value: 0 },
        uTint: { value: 1 },
      },
      depthTest: false,
      depthWrite: false,
    })
    this.meterQuad = new FullScreenQuad(this.meter)
    this.grade = new RawShaderMaterial({
      vertexShader: gradeVertex,
      fragmentShader: gradeFragment,
      uniforms: {
        tDiffuse: { value: this.target.texture },
        tGlow: { value: this.bloom.result },
        uGlow: { value: 1 },
        tAo: { value: null },
        uAo: { value: 0 },
        uNoise: { value: noiseMap() },
        toneMappingExposure: { value: 1 },
        uTime: { value: 0 },
        uAspect: { value: 1 },
        uAberration: { value: 0.006 },
        uHurt: { value: 0 },
        uGrey: { value: 0 },
        uFlash: { value: 0 },
        uGlare: { value: this.glareSum },
        uTint: { value: this.mood },
        uRipple: { value: this.rippleValue },
        uBlur: { value: 0 },
        uBlurAt: { value: this.blurAt },
        uSplit: { value: 0 },
        uDim: { value: 0 },
        uFrost: { value: 0 },
        uHeat: { value: 0 },
        uHeatT: { value: 0 },
        uImpact: { value: new Vector4() },
        tMeter: { value: this.meters[0].texture },
      },
      depthTest: false,
      depthWrite: false,
    })
    this.quad = new FullScreenQuad(this.grade)
  }

  /** 畫面大小或畫質變了（`renderer.setSize`、`setPixelRatio` 之後呼叫） */
  resize() {
    this.renderer.getDrawingBufferSize(this.size)
    if (this.target.samples !== this.samples || !!this.target.depthTexture !== this.rich) {
      // 取樣數變了、要不要留深度圖變了：貼圖要重做
      this.target.dispose()
      this.target.samples = this.samples
      this.target.depthTexture?.dispose()
      this.target.depthTexture = this.rich ? new DepthTexture(this.size.x, this.size.y, UnsignedIntType) : null
    }
    this.target.setSize(this.size.x, this.size.y)
    this.bloom.setSize(this.size.x, this.size.y)
    if (this.rich) {
      this.contact ??= new Contact()
      this.contact.resize(this.size.x, this.size.y)
      this.shafts ??= new Shafts()
      this.shafts.resize(this.size.x, this.size.y)
    }
  }

  /** 從 `at` 往外推一圈扭曲的波：`radius` 是最後推到多遠（公尺），`power` 0～1 */
  ripple(at: Vector3, radius: number, life = 0.45, power = 0.6) {
    if (this.calm) return
    let slot = this.ripples.find((r) => r.age >= r.life)
    if (!slot) {
      if (this.ripples.length < RIPPLES) {
        slot = { at: new Vector3(), radius: 0, age: 0, life: 0, power: 0 }
        this.ripples.push(slot)
      } else {
        // 都在用：換掉最弱的那一圈（比它還弱就算了）
        slot = this.ripples.reduce((a, b) => (a.power * (1 - a.age / a.life) < b.power * (1 - b.age / b.life) ? a : b))
        if (slot.power * (1 - slot.age / slot.life) > power) return
      }
    }
    slot.at.copy(at)
    slot.radius = radius
    slot.age = 0
    slot.life = life
    slot.power = Math.min(1, power)
  }

  /** 重擊：畫面朝 `at`（沒給就是畫面正中間）拉出放射狀的殘影（`blur`）、紅藍分開（`split`），泛光也強一下 */
  jolt(blur: number, split = blur * 0.6, at?: Vector3) {
    if (this.calm) return
    if (this.quiet) {
      blur *= 0.4
      split *= 0.4
    }
    if (at) {
      const far = 1 / (1 + (at.distanceTo(this.eye) / 34) ** 2)
      blur *= far
      split *= far
    }
    if (blur >= this.blur) {
      this.blurPinned = !!at
      if (at) this.blurWorld.copy(at)
    }
    this.blur = Math.min(1, Math.max(this.blur, blur))
    this.split = Math.min(1, Math.max(this.split, split))
    this.boost = Math.min(0.32, Math.max(this.boost, blur * 0.35))
  }

  /** 整個畫面閃一下某個顏色（`amount` 0～1）；連續閃的話後面幾次會自動減弱 */
  glare(color: number, amount: number) {
    let k = amount * (this.calm ? 0.3 : this.quiet ? 0.4 : 1)
    if (this.flashWait > 0) k *= 0.35
    this.flashWait = FLASH_GAP
    const c = this.impactColor.setHex(color)
    this.glareColor.r = Math.min(0.7, this.glareColor.r + c.r * k)
    this.glareColor.g = Math.min(0.7, this.glareColor.g + c.g * k)
    this.glareColor.b = Math.min(0.7, this.glareColor.b + c.b * k)
  }

  /** 一道留比較久的閃光：整個畫面染上 `color`，花 `seconds` 秒慢慢退（萬雷最後那一道、聖裁貫穿之後） */
  afterglow(color: number, amount: number, seconds: number) {
    const k = amount * (this.calm ? 0.3 : this.quiet ? 0.4 : 1)
    const c = this.impactColor.setHex(color)
    this.linger.setRGB(Math.min(0.5, c.r * k), Math.min(0.5, c.g * k), Math.min(0.5, c.b * k))
    this.lingerRate = 2.6 / Math.max(0.1, seconds)
  }

  /**
   * 整個畫面染成某個色調（永冬的冷藍、萬雷的暗紫）：`r g b` 是每個顏色乘上多少，`amount` 0～1。
   * 要的人每一格都要呼叫；沒人呼叫就慢慢回到原本的顏色
   */
  tone(r: number, g: number, b: number, amount: number) {
    const k = Math.max(0, Math.min(1, amount)) * (this.quiet ? 0.6 : 1)
    const w = this.moodWant
    w.r += (r - w.r) * k
    w.g += (g - w.g) * k
    w.b += (b - w.b) * k
  }

  /** 白一下（`amount` 0～1）；和 `glare` 一樣會自動減弱 */
  white(amount: number) {
    let k = amount * (this.calm ? 0.3 : this.quiet ? 0.4 : 1)
    if (this.flashWait > 0) k *= 0.35
    this.flashWait = FLASH_GAP
    this.flash = Math.min(0.7, Math.max(this.flash, k))
  }

  /**
   * 最重的那幾下：插兩格黑白反差的畫面（第一格反白）。隔太近的話不做，回傳有沒有做
   * （沒做的話呼叫的人可以改用普通的閃光）
   */
  impact(color: number): boolean {
    if (this.calm || this.quiet || this.impactWait > 0) return false
    this.impactColor.setHex(color)
    const u = this.grade.uniforms.uImpact.value as Vector4
    u.set(this.impactColor.r, this.impactColor.g, this.impactColor.b, 0)
    this.impactLeft = 0.085
    this.impactWait = IMPACT_GAP
    this.flashWait = FLASH_GAP
    return true
  }

  /** 每一格呼叫一次（真實的時間，定格的時候也照走）：各種衝擊自己退掉 */
  tick(dt: number) {
    this.meterDt = dt
    this.blur *= Math.exp(-dt * 7.5)
    this.split *= Math.exp(-dt * 6.5)
    this.boost *= Math.exp(-dt * 4.5)
    const fade = Math.exp(-dt * 5.5)
    this.glareColor.r *= fade
    this.glareColor.g *= fade
    this.glareColor.b *= fade
    this.linger.multiplyScalar(Math.exp(-dt * this.lingerRate))
    this.impactLeft = Math.max(0, this.impactLeft - dt)
    this.impactWait = Math.max(0, this.impactWait - dt)
    this.flashWait = Math.max(0, this.flashWait - dt)
    this.mood.lerp(this.moodWant, 1 - Math.exp(-dt * 4.5))
    this.moodWant.setRGB(1, 1, 1)
    for (const r of this.ripples) if (r.age < r.life) r.age += dt
  }

  /** 場景的著色器先送去編，不等它（`RaidGame` 還在等檔案的時候） */
  ahead(scene: Scene, camera: Camera) {
    const before = this.renderer.getRenderTarget()
    this.renderer.setRenderTarget(this.target)
    this.renderer.compile(scene, camera)
    this.renderer.setRenderTarget(before)
  }

  /** 先把場景的著色器準備好（`RaidGame.warm`）：場景是畫進這張貼圖，不是直接畫到畫面上 */
  warm(scene: Scene, camera: Camera) {
    prime(this.renderer, scene, camera, this.target)
  }

  /** `time` 是秒（顆粒每一格不一樣） */
  render(scene: Scene, camera: Camera, time: number) {
    const { renderer, target } = this
    this.eye.setFromMatrixPosition(camera.matrixWorld)
    this.glareSum.copy(this.glareColor).add(this.linger)
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    if (this.glow) {
      this.bloom.strength = BLOOM + this.boost
      this.bloom.spread(renderer, target.texture)
    }
    const u = this.grade.uniforms
    u.uAo.value = this.rich ? 1 : 0
    if (this.rich && this.contact && target.depthTexture) {
      this.contact.render(renderer, target.depthTexture, camera)
      u.tAo.value = this.contact.texture
      const moon = this.moon
      if (this.glow && moon) this.shafts?.render(renderer, target.texture, target.depthTexture, camera, moon.dir, moon.color, moon.beams, this.bloom.target)
    }
    u.uGlow.value = this.meter.uniforms.uGlow.value = this.glow ? 1 : 0
    this.measure()
    const aspect = this.size.x / Math.max(1, this.size.y)
    const tan = camera instanceof PerspectiveCamera ? Math.tan((camera.fov * Math.PI) / 360) : 1
    u.toneMappingExposure.value = renderer.toneMappingExposure
    u.uTime.value = time
    u.uAspect.value = aspect
    u.uHurt.value = this.hurt
    u.uGrey.value = this.grey
    u.uFlash.value = this.flash
    u.uBlur.value = this.blur
    u.uSplit.value = this.split
    u.uDim.value = this.dim
    u.uFrost.value = this.frost
    // 系統設定了「減少動態效果」：火小一點、不會往上竄；選單預覽也小一點
    u.uHeat.value = this.heat * (this.calm || this.quiet ? 0.5 : 1)
    u.uHeatT.value = this.calm ? 0 : time
    // 黑白格：前一半反白（2）、後一半正常（1）
    ;(u.uImpact.value as Vector4).w = this.impactLeft > 0 ? (this.impactLeft > 0.042 ? 2 : 1) : 0
    for (let i = 0; i < RIPPLES; i++) {
      const out = this.rippleValue[i]
      const r = this.ripples[i]
      out.w = 0
      if (!r || r.age >= r.life) continue
      // 世界座標換成畫面上的位置；半徑照距離換成畫面高度的比例
      view.copy(r.at).applyMatrix4(camera.matrixWorldInverse)
      const depth = -view.z
      if (depth < 0.5) continue
      const k = r.age / r.life
      const grow = 1 - (1 - k) ** 2.4
      const ndcX = view.x / (depth * tan * aspect)
      const ndcY = view.y / (depth * tan)
      out.set(ndcX * 0.5 + 0.5, ndcY * 0.5 + 0.5, (r.radius * (0.08 + 0.92 * grow)) / (depth * tan * 2), r.power * (1 - k) ** 1.3)
    }
    if (this.blurPinned) {
      view.copy(this.blurWorld).applyMatrix4(camera.matrixWorldInverse)
      const depth = Math.max(0.5, -view.z)
      this.blurAt.set(Math.min(1.2, Math.max(-0.2, view.x / (depth * tan * aspect) / 2 + 0.5)), Math.min(1.2, Math.max(-0.2, view.y / (depth * tan) / 2 + 0.5)))
    } else {
      this.blurAt.set(0.5, 0.5)
    }
    renderer.setRenderTarget(null)
    this.quad.render(renderer)
  }

  /** 自動收光：量這一格（泛光之後）平均有多亮，算出要用的曝光，寫到 1×1 的貼圖上給調色用 */
  private measure() {
    const { renderer, meters } = this
    const from = meters[this.meterAt]
    const to = meters[1 - this.meterAt]
    this.meterAt = 1 - this.meterAt
    const m = this.meter.uniforms
    m.tPrev.value = from.texture
    // 每一格取樣的位置都不一樣（在格子裡照固定的順序繞），幾格平均下來就很準
    const n = this.meterFrame++
    ;(m.uJitter.value as Vector2).set((n * 0.618034) % 1, (n * 0.754878) % 1)
    const dt = Math.min(0.1, Math.max(0, this.meterDt))
    ;(m.uRate.value as Vector3).set(1 - Math.exp(-dt / METER_ATTACK), 1 - Math.exp(-dt / METER_RELEASE), 1 - Math.exp(-dt / HAZE_ATTACK))
    m.uOn.value = this.limit ? 1 : 0
    m.uReset.value = this.meterFresh ? 1 : 0
    this.meterFresh = false
    m.uExposure.value = renderer.toneMappingExposure
    m.uDim.value = this.dim
    const g = this.glareSum
    m.uAdd.value = this.flash * 0.86 + g.r * 0.2126 + g.g * 0.7152 + g.b * 0.0722
    m.uTint.value = this.mood.r * 0.2126 + this.mood.g * 0.7152 + this.mood.b * 0.0722
    renderer.setRenderTarget(to)
    this.meterQuad.render(renderer)
    this.grade.uniforms.tMeter.value = to.texture
  }

  dispose() {
    this.target.depthTexture?.dispose()
    this.target.dispose()
    this.contact?.dispose()
    this.shafts?.dispose()
    this.bloom.dispose()
    this.grade.dispose()
    this.quad.dispose()
    this.meters[0].dispose()
    this.meters[1].dispose()
    this.meter.dispose()
    this.meterQuad.dispose()
  }
}
