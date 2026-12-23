// 空氣：越遠越濃、越貼近地面越濃的薄霧，朝著月亮看過去的那一邊染上月光，遠近才分得開。
// 寫在每個材質自己的著色器裡（換掉 three 內建的霧），不是最後才照深度圖蓋一層：
// 半透明的火和光沒有深度，事後再蓋的話會在地平線被切一刀。
// 這幾個值全場共用一份，`World` 每一格更新。
//
// 套上空氣的材質也一起吃火光（`spill.ts`）：場上的火照得到的東西就是這些。
import { Color, Vector3, type MeshStandardMaterial } from 'three'
import { SPILL, SPILL_PARS } from './spill'

export const AIR = {
  uAirFog: { value: new Color() },
  uAirGlow: { value: new Color() },
  uAirMoon: { value: new Vector3(0, 1, 0) },
  /** 平方衰減的那一層（跟 `FogExp2` 一樣的密度） */
  uAirDensity: { value: 0.004 },
}

/** `air( ray, y )`：`ray` 是鏡頭到這一點、`y` 是這一點離地多高；回傳霧的顏色和濃度 */
export const AIR_PARS = /* glsl */ `
  uniform vec3 uAirFog;
  uniform vec3 uAirGlow;
  uniform vec3 uAirMoon;
  uniform float uAirDensity;
  vec4 air( vec3 ray, float y ) {
    float d = length( ray );
    float low = exp( -max( y + 0.5, 0.0 ) * 0.2 );
    // 很遠的東西（天邊的浮島）：下半截化在霧裡、上半截露出來
    float far = min( d, 260.0 ) * uAirDensity;
    float thick = max( min( d, 120.0 ) - 12.0, 0.0 ) * mix( 0.0012, 0.0085, low ) + far * far * ( 0.22 + 1.1 * exp( -max( y + 25.0, 0.0 ) / 32.0 ) );
    float toMoon = max( dot( ray / d, uAirMoon ), 0.0 );
    vec3 c = mix( uAirFog, uAirGlow, 0.04 + 0.34 * pow( toMoon, 6.0 ) );
    return vec4( c, ( 1.0 - exp( -thick ) ) * 0.92 );
  }
`

type Shader = Parameters<MeshStandardMaterial['onBeforeCompile']>[0]

/**
 * 把一個標準材質的霧換成這裡的空氣，順便吃火光（在 `onBeforeCompile` 裡呼叫）。兩個參數都是 GLSL：
 * `less` 是這一點的霧要打幾折；`fire` 是這一點吃到多少火光，可以用 `spot`、`facing`（世界座標的位置、法線）
 */
export function breathe(shader: Shader, { less = '1.0', fire = 'spill( spot, facing )' } = {}) {
  Object.assign(shader.uniforms, AIR, SPILL)
  shader.fragmentShader = shader.fragmentShader.replace('#include <fog_pars_fragment>', AIR_PARS + SPILL_PARS).replace(
    '#include <fog_fragment>',
    `{
      vec3 ray = ( vec4( -vViewPosition, 0.0 ) * viewMatrix ).xyz;
      vec3 spot = cameraPosition + ray;
      vec3 facing = ( vec4( normal, 0.0 ) * viewMatrix ).xyz;
      gl_FragColor.rgb += diffuseColor.rgb * ( ${fire} );
      vec4 mist = air( ray, spot.y );
      gl_FragColor.rgb = mix( gl_FragColor.rgb, mist.rgb, mist.a * ( ${less} ) );
    }`,
  )
}

/** 一般的材質直接套上空氣 */
export function aired<T extends MeshStandardMaterial>(material: T): T {
  material.onBeforeCompile = (shader) => breathe(shader)
  return material
}
