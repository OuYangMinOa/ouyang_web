// 角色的材質：three 的標準材質改成卡通的打光。明暗只分兩階、交界一小段漸層，暗面帶一點顏色不會死黑；
// 金屬照鏡頭的方向給一道反光，輪廓有一圈流派顏色的光，外面再描一條細細的深色邊。
// 貼圖的格子怎麼用看 `heroes.ts`、`scripts/raid-heroes/kit.py`：`mask` 的紅是金屬、綠是發光、藍是陰影。
import { BackSide, Color, CustomBlending, DoubleSide, FrontSide, MeshStandardMaterial, OneFactor, type Texture, ZeroFactor } from 'three'
import { breathe } from './air'

/** 一個角色身上的材質共用的數值 */
export type HeroLook = {
  uMask: { value: Texture | null }
  /** 輪廓光的顏色 */
  uRim: { value: Color }
  /** 從鏡頭這一邊打過來的補光：背光時也看得清楚 */
  uKey: { value: Color }
  /** 發光的花紋有多亮 */
  uGlow: { value: number }
}
export const heroLook = (): HeroLook => ({ uMask: { value: null }, uRim: { value: new Color() }, uKey: { value: new Color() }, uGlow: { value: 1 } })

const PARS = /* glsl */ `
  uniform sampler2D uMask;
  uniform vec3 uRim;
  uniform vec3 uKey;
  uniform float uGlow;
  varying vec3 vLook;
  vec3 heroMask;
  // 0 布、0.5 頭髮、1 皮膚
  float heroKind;
  float heroShade;
  vec3 heroTint;
  vec3 heroEmit;
  float heroRamp( float d ) {
    // 皮膚的交界軟一點；凹進去的地方早一點變暗
    float soft = mix( 0.1, 0.24, heroKind );
    return smoothstep( 0.02, 0.02 + soft, d - ( 1.0 - heroShade ) * 0.9 );
  }
`
/** 直接光：換掉標準材質的 `RE_Direct`（亮面、暗面兩階） */
const DIRECT = /* glsl */ `
  void RE_Direct_Hero( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
    float ndl = dot( geometryNormal, directLight.direction );
    float lit = heroRamp( ndl );
    reflectedLight.directSpecular += saturate( ndl ) * directLight.color * BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material );
    #if NUM_DIR_LIGHTS > 0
      // 月光照不到的那一面：留一點帶顏色的光
      float sun = step( 0.9999, dot( directLight.direction, directionalLights[ 0 ].direction ) );
    #else
      float sun = 0.0;
    #endif
    vec3 level = mix( heroTint * mix( 0.34, 0.58, smoothstep( 0.6, 1.0, heroKind ) ) * sun, vec3( 1.0 ), lit );
    reflectedLight.directDiffuse += level * directLight.color * BRDF_Lambert( material.diffuseContribution );
  }
  #undef RE_Direct
  #define RE_Direct RE_Direct_Hero
`

/**
 * `line` 是描邊（把背面往外推一點點，畫成深色）；`face` 是臉（陰影淡一點）；`over` 是疊在臉上的眉毛、睫毛
 */
export function heroMaterial(look: HeroLook, kind: 'body' | 'face' | 'over' | 'line'): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ roughness: 0.8, metalness: 0 })
  material.defines = { ...material.defines, [`HERO_${kind.toUpperCase()}`]: '' }
  if (kind === 'over') {
    material.transparent = true
    material.depthWrite = false
    // 只疊顏色，底下那張臉留的記號（見下面的 `gl_FragColor.a`）不動
    material.blending = CustomBlending
    material.blendSrcAlpha = ZeroFactor
    material.blendDstAlpha = OneFactor
  } else material.alphaTest = 0.5
  material.side = kind === 'line' ? BackSide : kind === 'body' ? DoubleSide : FrontSide
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, look)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 look;\nvarying vec3 vLook;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLook = look.xyz;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        #ifdef HERO_LINE
          // 離鏡頭遠一點就推多一點：畫面上看起來差不多粗
          mvPosition.xyz += normalize( transformedNormal ) * look.z * clamp( - mvPosition.z * 0.00085, 0.0012, 0.02 );
          gl_Position = projectionMatrix * mvPosition;
          // 往後挪一點點：只在輪廓的地方露出來，不會從一層一層的頭髮中間穿出來
          gl_Position.z += 0.00025 * gl_Position.w;
        #endif`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${PARS}`)
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${DIRECT}`)
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        heroMask = texture2D( uMask, vMapUv ).rgb;
        heroKind = vLook.y;
        heroShade = vLook.x * heroMask.b;
        // 暗面的顏色：皮膚偏紅、頭髮和布偏冷
        heroTint = mix( vec3( 0.72, 0.74, 1.05 ), vec3( 1.2, 0.78, 0.74 ), smoothstep( 0.6, 1.0, heroKind ) );
        #ifdef HERO_LINE
          diffuseColor.rgb *= diffuseColor.rgb * 0.22 + 0.02;
          heroMask = vec3( 0.0, heroMask.g * 0.3, 1.0 );
        #endif`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        #ifdef DOUBLE_SIDED
          // 頭髮的法線是整團頭髮的形狀，看到背面也不用翻；布的背面（裙子、披風的裡面）暗一點
          if ( heroKind > 0.25 && heroKind < 0.75 ) normal *= faceDirection;
          else if ( ! gl_FrontFacing ) heroShade *= 0.62;
        #endif`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix( 0.82, 0.3, heroMask.r );')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = heroMask.r * 0.85;')
      .replace(
        '#include <emissivemap_fragment>',
        `{
          vec3 eye = normalize( vViewPosition );
          float edge = 1.0 - clamp( dot( eye, normal ), 0.0, 1.0 );
          #ifndef HERO_LINE
            // 補光：從鏡頭左上方來，一樣分兩階
            float key = heroRamp( dot( normal, normalize( vec3( -0.42, 0.62, 0.66 ) ) ) );
            totalEmissiveRadiance += diffuseColor.rgb * uKey * mix( heroTint * 0.5, vec3( 1.0 ), key ) * mix( 1.0, 0.55, heroMask.r );
            // 金屬：上緣一道亮、中間暗、下緣反光
            float up = normal.y * 0.5 + 0.5 + normal.x * 0.12;
            float streak = smoothstep( 0.58, 0.74, up ) * ( 1.0 - 0.6 * smoothstep( 0.82, 0.98, up ) ) + 0.35 * smoothstep( 0.3, 0.12, up );
            totalEmissiveRadiance += diffuseColor.rgb * uKey * heroMask.r * streak * 3.2;
            #ifndef HERO_OVER
              float rim = smoothstep( 0.5, 0.86, edge ) * ( 0.45 + 0.55 * clamp( normal.y * 0.7 + 0.5, 0.0, 1.0 ) ) * heroShade;
              #ifdef HERO_FACE
                rim *= 0.5;
              #endif
              totalEmissiveRadiance += uRim * rim * ( 0.35 + diffuseColor.rgb );
            #endif
          #endif
          heroEmit = diffuseColor.rgb * heroMask.g * uGlow;
        }`,
      )
      .replace(
        '#include <opaque_fragment>',
        `{
          // 場上的光再強（月光、爆炸、巨像的核心），衣服和皮膚也只亮到一個程度，不會白成一片；發光的花紋另外加
          float peak = max( outgoingLight.r, max( outgoingLight.g, outgoingLight.b ) );
          float top = 0.94;
          float knee = top * 0.6;
          if ( peak > knee ) outgoingLight *= ( knee + ( top - knee ) * ( 1.0 - exp( - ( peak - knee ) / ( top - knee ) ) ) ) / peak;
          outgoingLight += heroEmit;
        }
        #include <opaque_fragment>
        #ifndef HERO_OVER
          // 記號：這裡不吃接觸陰影（post.ts）。它是半解析度的，一束一束的頭髮會被畫成一點一點的
          gl_FragColor.a = 2.0;
        #endif`,
      )
      .replace(
        '#include <aomap_fragment>',
        `reflectedLight.indirectDiffuse *= mix( 0.45, 1.0, heroShade ) * mix( vec3( 1.0 ), heroTint, 0.4 );
        // 金屬照得到天空和場景：比場上其他東西多亮幾倍，小小的金邊才看得出是金的
        reflectedLight.indirectSpecular *= 1.0 + 3.0 * heroMask.r;`,
      )
    breathe(shader)
  }
  return material
}
