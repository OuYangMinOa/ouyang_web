// 巨像的材質：整尊只有這一個（四種質感寫在頂點的 `aLook` 裡），所以一次 draw call 就畫完。
//   - 玄武岩、淺色的石頭：鑿過的石面，稜角磨白、縫裡積灰，後面的階段裂開、從裡面透出光
//   - 老金：稜角磨亮、凹下去的地方發黑
//   - 刻紋（`ornament.ts`）：凹痕有自己的斜面，會發光的線跟著能量一波一波亮
// 環境光照烘好的遮蔽打折；另外有一盞跟著鏡頭走的補光：月亮在它背後，正面不補光的話只剩剪影。
import { Color, DataTexture, MeshStandardMaterial, type Texture } from 'three'
import { breathe } from './air'
import type { StoneMaps } from './stone'

export class BossSkin {
  readonly material = new MeshStandardMaterial({ roughness: 1, metalness: 1 })
  /** 能量的顏色、刻紋多亮、眼睛多亮、裂開多少（0～1） */
  readonly energy = { value: new Color(1, 1, 1) }
  readonly power = { value: 1 }
  readonly eye = { value: 1 }
  readonly vein = { value: 0 }
  /** 輪廓光、鏡頭這一側的補光 */
  readonly rim = { value: new Color() }
  readonly fill = { value: new Color() }
  readonly time = { value: 0 }

  /** 烘不了遮蔽的顯示卡：當作到處都沒被擋住 */
  private readonly blank = new DataTexture(new Uint8Array([255, 128, 128, 255]), 1, 1)

  /** `fine` 是畫不畫第二層細節和裂縫 */
  constructor(maps: StoneMaps, cut: Texture, occlusion: Texture | null, fine: boolean) {
    this.blank.needsUpdate = true
    const uniforms = {
      tDetail: { value: maps.detail },
      tCracks: { value: maps.cracks },
      tCut: { value: cut },
      tOcc: { value: occlusion ?? this.blank },
      uEnergy: this.energy,
      uPower: this.power,
      uEye: this.eye,
      uVein: this.vein,
      uRim: this.rim,
      uFill: this.fill,
      uTime: this.time,
    }
    this.material.customProgramCacheKey = () => `raid-boss-${fine}`
    this.material.onBeforeCompile = (shader) => {
      breathe(shader, { fire: 'spill( spot, facing ) * ( 0.25 + 0.75 * occ )' })
      Object.assign(shader.uniforms, uniforms)
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute vec2 uv1;
          attribute vec4 aLook;
          attribute vec3 aOrn;
          varying vec2 vSt;
          varying vec2 vOcc;
          varying vec4 vLook;
          varying vec3 vOrn;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vSt = uv;
          vOcc = uv1;
          vLook = aLook;
          vOrn = aOrn;`,
        )
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `${fine ? '#define FINE\n' : ''}#include <common>\n${PARS}`)
        .replace('#include <map_fragment>', SURFACE)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = rough;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metal;')
        .replace('#include <normal_fragment_maps>', NORMAL)
        .replace('#include <emissivemap_fragment>', GLOW)
        .replace('#include <aomap_fragment>', LIGHT)
    }
  }

  dispose() {
    this.blank.dispose()
    this.material.dispose()
  }
}

const PARS = /* glsl */ `
  uniform sampler2D tDetail;
  uniform sampler2D tCracks;
  uniform sampler2D tCut;
  uniform sampler2D tOcc;
  uniform vec3 uEnergy;
  uniform float uPower;
  uniform float uEye;
  uniform float uVein;
  uniform vec3 uRim;
  uniform vec3 uFill;
  uniform float uTime;
  varying vec2 vSt;
  varying vec2 vOcc;
  varying vec4 vLook;
  varying vec3 vOrn;
  // 照貼圖座標的走向，把斜面（貼圖座標的 xy）換到畫面座標
  vec3 tilt( vec3 n, vec2 uv, vec2 slope ) {
    vec3 px = dFdx( -vViewPosition );
    vec3 py = dFdy( -vViewPosition );
    vec2 ux = dFdx( uv );
    vec2 uy = dFdy( uv );
    vec3 a = cross( py, n );
    vec3 b = cross( n, px );
    vec3 t = a * ux.x + b * uy.x;
    vec3 v = a * ux.y + b * uy.y;
    float big = max( dot( t, t ), dot( v, v ) );
    return big > 0.0 ? ( t * slope.x + v * slope.y ) * inversesqrt( big ) : vec3( 0.0 );
  }
`

const SURFACE = /* glsl */ `
  float kind = floor( vLook.x + 0.5 );
  float isPale = kind == 1.0 ? 1.0 : 0.0;
  float isGold = kind == 2.0 ? 1.0 : 0.0;
  float isLit = kind == 3.0 ? 1.0 : 0.0;
  vec4 d1 = texture2D( tDetail, vSt * 0.19 );
  #ifdef FINE
    vec4 d2 = texture2D( tDetail, vSt * 0.71 + 0.31 );
  #else
    vec4 d2 = d1;
  #endif
  float occ = texture2D( tOcc, vOcc ).r;

  // 刻紋：前四種是帶子，後面是四塊圖
  float orn = floor( vOrn.z + 0.5 );
  vec2 inside = step( vec2( 0.0 ), vOrn.xy ) * step( vOrn.xy, vec2( 1.0 ) );
  vec2 cutAt = orn < 4.5
    ? vec2( vOrn.x, ( orn - clamp( vOrn.y, 0.01, 0.99 ) ) / 8.0 )
    : vec2( ( orn - 5.0 + clamp( vOrn.x, 0.004, 0.996 ) ) * 0.25, 1.0 - 0.5 * clamp( vOrn.y, 0.004, 0.996 ) );
  vec4 cut = texture2D( tCut, cutAt );
  float has = orn < 0.5 ? 0.0 : inside.y * ( orn < 4.5 ? 1.0 : inside.x );
  cut = mix( vec4( 0.5, 0.5, 0.0, 0.0 ), cut, has );

  float grain = d1.b * 0.55 + d2.b * 0.45;
  float worn = 1.0 - smoothstep( 0.0, 0.15, min( vLook.y, vLook.z ) + ( grain - 0.42 ) * 0.24 );
  float grime = 1.0 - smoothstep( 0.15, 0.78, occ + ( grain - 0.5 ) * 0.3 );
  float patchy = 0.76 + 0.48 * d1.a;

  vec3 basalt = mix( vec3( 0.022, 0.025, 0.04 ), vec3( 0.1, 0.106, 0.15 ), grain ) * patchy;
  basalt = mix( basalt, vec3( 0.26, 0.27, 0.33 ), worn * 0.5 );
  vec3 pale = mix( vec3( 0.25, 0.235, 0.27 ), vec3( 0.6, 0.57, 0.55 ), grain ) * patchy;
  pale = mix( pale, vec3( 0.76, 0.73, 0.7 ), worn * 0.6 );
  vec3 stone = mix( basalt, pale, isPale ) * mix( vec3( 1.0 ), vec3( 0.4, 0.35, 0.36 ), grime );
  float polish = clamp( 0.42 + 0.45 * worn + 0.7 * ( grain - 0.42 ) - 0.95 * grime, 0.0, 1.0 );
  vec3 gold = mix( vec3( 0.2, 0.115, 0.055 ), vec3( 0.96, 0.74, 0.4 ), polish );
  diffuseColor.rgb = mix( stone, gold, isGold ) * ( 1.0 - cut.b * mix( 0.62, 0.86, isGold ) );
  float metal = isGold * ( 1.0 - 0.8 * cut.b ) * ( 1.0 - 0.45 * grime );
  float rough = mix( mix( 0.94, 0.62, worn ) - 0.12 * ( grain - 0.5 ), mix( 0.58, 0.25, polish ), isGold );

  // 裂縫：只裂在石頭上，一片一片的
  float vein = 0.0;
  #ifdef FINE
    vec4 k = texture2D( tCracks, vSt * 0.12 + vLook.w * vec2( 3.1, 5.3 ) );
    float open = uVein * smoothstep( 0.42, 0.72, d1.a + 0.1 * vLook.w ) * ( 1.0 - isGold ) * ( 1.0 - isLit );
    float line = min( k.r, k.g * 1.6 + 0.02 );
    vein = smoothstep( 0.075 * open, 0.02 * open, line ) * step( 0.001, open );
    diffuseColor.rgb *= 1.0 - 0.75 * smoothstep( 0.2 * open, 0.05 * open, line ) * step( 0.001, open );
  #endif
  if ( isLit > 0.5 ) {
    diffuseColor.rgb = vec3( 0.02 );
    metal = 0.0;
    rough = 0.35;
  }
`

const NORMAL = /* glsl */ `
  {
    vec2 bumps = ( d1.xy - 0.5 ) * 0.9;
    #ifdef FINE
      bumps += ( d2.xy - 0.5 ) * 0.8;
    #endif
    // 淺色的石頭磨過，臉又更光滑
    float coarse = orn == 7.0 ? 0.28 : isPale > 0.5 ? 0.52 : mix( 0.85, 0.14, isGold );
    vec3 lean = tilt( normal, vSt, bumps * ( 1.0 - isLit ) * coarse );
    lean += has * tilt( normal, orn < 4.5 ? vec2( vOrn.x * 16.0, vOrn.y ) : vOrn.xy, ( cut.xy - 0.5 ) * vec2( 2.0, -2.0 ) );
    normal = normalize( normal + lean );
  }
`

const GLOW = /* glsl */ `
  vec3 toEye = normalize( vViewPosition );
  float facing = clamp( dot( toEye, normal ), 0.0, 1.0 );
  {
    // 能量沿著刻紋一波一波走
    float wave = 0.62 + 0.38 * sin( vSt.x * 0.9 + vSt.y * 1.3 - uTime * 1.7 + vLook.w * 6.2832 );
    float strength = uPower * wave;
    if ( orn > 6.5 && orn < 7.5 ) {
      vec2 e = abs( vec2( abs( vOrn.x - 0.5 ) - 0.163, vOrn.y - 0.562 ) );
      strength = e.x < 0.12 && e.y < 0.04 ? uEye : uPower * 0.5;
    }
    float bright = cut.a * strength + vein * uPower * ( 0.6 + 0.8 * wave );
    totalEmissiveRadiance += uEnergy * bright;
    // 寶石：每個切面亮度不一樣、慢慢輪流亮，正對著的那幾面發白
    float facet = fract( vLook.w * 7.7 );
    facet = 0.25 + 0.75 * facet * ( 0.7 + 0.3 * sin( uTime * ( 1.0 + facet ) + facet * 40.0 ) );
    float hot = facet * facing * facing;
    totalEmissiveRadiance += isLit * uPower * ( uEnergy * ( 0.16 + 1.15 * hot ) + dot( uEnergy, vec3( 0.3333 ) ) * hot * hot * 0.8 );
    totalEmissiveRadiance += uRim * pow( 1.0 - facing, 2.6 ) * ( 0.25 + 0.75 * occ );
  }
`

const LIGHT = /* glsl */ `
  {
    float air_ = occ * ( 1.0 - 0.45 * cut.b );
    float nv = saturate( dot( geometryNormal, geometryViewDir ) );
    reflectedLight.indirectDiffuse *= air_;
    reflectedLight.indirectSpecular *= saturate( pow( nv + air_, exp2( -16.0 * material.roughness - 1.0 ) ) - 1.0 + air_ );
    float reach = mix( 0.45, 1.0, smoothstep( 0.05, 0.7, air_ ) );
    reflectedLight.directDiffuse *= reach;
    // 金邊很多，直射光的反光壓一點，不然每一條都亮成一片
    reflectedLight.directSpecular *= reach * mix( 1.0, 0.5, isGold );
    // 補光：從鏡頭的左上方來
    vec3 key = vec3( -0.42, 0.6, 0.68 );
    float soft = saturate( dot( geometryNormal, key ) * 0.62 + 0.38 );
    reflectedLight.directDiffuse += uFill * soft * soft * material.diffuseContribution * air_;
    // 金色照到藍光會變成灰的：金屬吃的補光偏暖白
    vec3 warm = mix( uFill, dot( uFill, vec3( 0.3333 ) ) * vec3( 1.25, 1.02, 0.78 ), 0.75 * isGold );
    reflectedLight.directSpecular += warm * saturate( dot( geometryNormal, key ) ) * BRDF_GGX( key, geometryViewDir, geometryNormal, material ) * reach;
    reflectedLight.indirectSpecular += isGold * warm * diffuseColor.rgb * 0.1 * air_ * ( 0.4 + 0.6 * soft );
  }
`
