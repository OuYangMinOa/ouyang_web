// 石頭表面的細節：兩張上下左右都接得起來的貼圖，開場時在顯示卡上算一次（不下載圖檔），地板、巨像、石柱共用。
//   - `detail`：鑿過的石面。紅綠是起伏的法線（xy）、藍是高低（凹下去的地方比較暗、比較髒）、透明度是一片一片深淺不一的斑
//   - `cracks`：裂縫。紅是離大裂縫多遠、綠是離細裂縫多遠（0 就在縫上）、藍是被裂縫隔開的每一塊自己的深淺、透明度是坑洞
import {
  HalfFloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  UnsignedByteType,
  WebGLRenderTarget,
  type Texture,
  type WebGLRenderer,
  type Wrapping,
} from 'three'

export type StoneMaps = { detail: Texture; cracks: Texture; dispose(): void }

/** 接得起來的雜訊：格點每 `period` 格重複一次 */
export const TILING = /* glsl */ `
  varying vec2 vUv;
  float cellHash( ivec2 c, int period, uint seed ) {
    uvec2 q = uvec2( ( ( c % period ) + period ) % period );
    uint n = q.x * 1597334677u ^ q.y * 3812015801u ^ seed * 2246822519u;
    n = ( n ^ ( n >> 15u ) ) * 2654435769u;
    n ^= n >> 13u;
    return float( n & 0xffffffu ) / 16777215.0;
  }
  float valueNoise( vec2 uv, int period, uint seed ) {
    vec2 p = uv * float( period );
    ivec2 i = ivec2( floor( p ) );
    vec2 f = fract( p );
    f = f * f * f * ( f * ( f * 6.0 - 15.0 ) + 10.0 );
    return mix(
      mix( cellHash( i, period, seed ), cellHash( i + ivec2( 1, 0 ), period, seed ), f.x ),
      mix( cellHash( i + ivec2( 0, 1 ), period, seed ), cellHash( i + ivec2( 1, 1 ), period, seed ), f.x ),
      f.y
    );
  }
  float layered( vec2 uv, int period, uint seed, int layers ) {
    float s = 0.0;
    float a = 0.5;
    float t = 0.0;
    for ( int i = 0; i < layers; i++ ) {
      s += a * valueNoise( uv, period, seed + uint( i ) * 31u );
      t += a;
      period *= 2;
      a *= 0.52;
    }
    return s / t;
  }
`

// 先畫高低（紅）和斑（綠），再從高低算法線：高低只要算一次，著色器也編得快很多
const heightFragment = /* glsl */ `
  ${TILING}
  // 圓圓的小坑：每一格放一個點，亂數決定有沒有、多大
  float pits( vec2 uv, int period, uint seed ) {
    vec2 p = uv * float( period );
    ivec2 i = ivec2( floor( p ) );
    vec2 f = fract( p );
    float deep = 0.0;
    for ( int y = -1; y <= 1; y++ ) for ( int x = -1; x <= 1; x++ ) {
      ivec2 c = i + ivec2( x, y );
      float size = cellHash( c, period, seed );
      vec2 at = vec2( x, y ) + vec2( cellHash( c, period, seed + 1u ), cellHash( c, period, seed + 2u ) ) - f;
      deep = max( deep, smoothstep( 0.52 * size, 0.1 * size, length( at ) ) * step( 0.62, size ) );
    }
    return deep;
  }
  void main() {
    // 鑿痕：一刀一刀短短的平面，加上風化的細坑
    vec2 warp = vec2( layered( vUv, 6, 71u, 3 ), layered( vUv, 6, 137u, 3 ) ) - 0.5;
    float broad = layered( vUv + warp * 0.05, 5, 11u, 5 );
    float ridge = 1.0 - abs( layered( vUv + warp * 0.08, 9, 23u, 4 ) * 2.0 - 1.0 );
    float fine = layered( vUv, 40, 37u, 3 );
    float worn = smoothstep( 0.4, 0.65, layered( vUv, 7, 59u, 2 ) );
    float h = broad * 0.5 + ridge * ridge * 0.24 + fine * 0.2 - pits( vUv + warp * 0.03, 34, 53u ) * worn * 0.22;
    gl_FragColor = vec4( h, layered( vUv, 4, 91u, 5 ), 0.0, 1.0 );
  }
`
const detailFragment = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tIn;
  uniform float uTexel;
  void main() {
    vec4 c = texture2D( tIn, vUv );
    float hx = texture2D( tIn, vUv + vec2( uTexel, 0.0 ) ).r - texture2D( tIn, vUv - vec2( uTexel, 0.0 ) ).r;
    float hy = texture2D( tIn, vUv + vec2( 0.0, uTexel ) ).r - texture2D( tIn, vUv - vec2( 0.0, uTexel ) ).r;
    vec2 slope = -vec2( hx, hy ) / ( 2.0 * uTexel ) * 0.075;
    slope /= sqrt( 1.0 + dot( slope, slope ) );
    gl_FragColor = vec4( slope * 0.5 + 0.5, clamp( c.r * 1.25 - 0.1, 0.0, 1.0 ), clamp( ( c.g - 0.5 ) * 1.9 + 0.5, 0.0, 1.0 ) );
  }
`

const cracksFragment = /* glsl */ `
  ${TILING}
  vec2 site( ivec2 c, int period, uint seed ) {
    return vec2( cellHash( c, period, seed ), cellHash( c, period, seed + 7u ) ) * 0.86 + 0.07;
  }
  // 沃羅諾伊：x 是離兩塊中間那條縫多遠（一格是 1）、y 是這一塊自己的亂數
  vec2 shards( vec2 uv, int period, uint seed ) {
    vec2 p = uv * float( period );
    ivec2 i = ivec2( floor( p ) );
    vec2 f = fract( p );
    ivec2 best = ivec2( 0 );
    vec2 to = vec2( 0.0 );
    float near = 9.0;
    for ( int y = -1; y <= 1; y++ ) for ( int x = -1; x <= 1; x++ ) {
      ivec2 o = ivec2( x, y );
      vec2 r = vec2( o ) + site( i + o, period, seed ) - f;
      float d = dot( r, r );
      if ( d < near ) {
        near = d;
        to = r;
        best = o;
      }
    }
    float edge = 9.0;
    for ( int y = -2; y <= 2; y++ ) for ( int x = -2; x <= 2; x++ ) {
      ivec2 o = best + ivec2( x, y );
      vec2 r = vec2( o ) + site( i + o, period, seed ) - f;
      vec2 between = r - to;
      if ( dot( between, between ) > 0.0001 ) edge = min( edge, dot( 0.5 * ( to + r ), normalize( between ) ) );
    }
    return vec2( edge, cellHash( i + best, period, seed + 19u ) );
  }
  void main() {
    // 縫要彎彎曲曲、有鋸齒，不是筆直的線
    vec2 jag = vec2( layered( vUv, 10, 3u, 5 ), layered( vUv, 10, 41u, 5 ) ) - 0.5;
    vec2 big = shards( vUv + jag * 0.13, 3, 101u );
    vec2 small = shards( vUv + jag * 0.07, 8, 211u );
    vec2 rough = vec2( layered( vUv, 48, 401u, 2 ), layered( vUv, 48, 433u, 2 ) ) - 0.5;
    float pit = smoothstep( 0.6, 0.72, layered( vUv + jag * 0.05 + rough * 0.045, 11, 307u, 2 ) );
    gl_FragColor = vec4( clamp( big.x * 3.2, 0.0, 1.0 ), clamp( small.x * 3.2, 0.0, 1.0 ), mix( big.y, small.y, 0.35 ), pit );
  }
`

const vertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4( position.xy, 0.0, 1.0 );
  }
`

const plate = (fragment: string, texel: number, from: Texture | null) =>
  new ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, uniforms: { uTexel: { value: texel }, tIn: { value: from } }, depthTest: false, depthWrite: false })

/**
 * 等一下要 `drawTexture` 的著色器先全部送去編，再一張一張畫：驅動會同時編好幾個，比畫一張等一張快得多（開場少等兩秒左右）。
 * 都畫完了再叫回傳的函式丟掉；太早丟的話，編好的也跟著不見
 */
export function paintAhead(renderer: WebGLRenderer, fragments: string[]): () => void {
  const target = new WebGLRenderTarget(1, 1, { depthBuffer: false })
  const geometry = new PlaneGeometry(2, 2)
  const materials = fragments.map((f) => plate(f, 1, null))
  const scene = new Scene()
  scene.add(...materials.map((m) => new Mesh(geometry, m)))
  const before = renderer.getRenderTarget()
  renderer.setRenderTarget(target)
  renderer.compile(scene, new OrthographicCamera(-1, 1, 1, -1, 0, 1))
  renderer.setRenderTarget(before)
  return () => {
    for (const m of materials) m.dispose()
    geometry.dispose()
    target.dispose()
  }
}

/** 在顯示卡上算一張貼圖。`fragment` 用 `vUv` 知道自己在哪、`uTexel` 是一格多大，`from` 是上一道的結果（`tIn`）；`half` 是中間結果（半精度浮點、不做縮小版） */
export function drawTexture(renderer: WebGLRenderer, fragment: string, width: number, height: number, from: Texture | null = null, half = false, wrapT: Wrapping = RepeatWrapping): WebGLRenderTarget {
  const target = new WebGLRenderTarget(width, height, {
    type: half ? HalfFloatType : UnsignedByteType,
    depthBuffer: false,
    wrapS: RepeatWrapping,
    wrapT,
    minFilter: half ? LinearFilter : LinearMipmapLinearFilter,
    magFilter: LinearFilter,
    generateMipmaps: !half,
    anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()),
  })
  const scene = new Scene()
  const geometry = new PlaneGeometry(2, 2)
  const material = plate(fragment, 1 / width, from)
  const quad = new Mesh(geometry, material)
  quad.frustumCulled = false
  scene.add(quad)
  const before = renderer.getRenderTarget()
  renderer.setRenderTarget(target)
  renderer.render(scene, new OrthographicCamera(-1, 1, 1, -1, 0, 1))
  renderer.setRenderTarget(before)
  geometry.dispose()
  material.dispose()
  return target
}

/** 石頭的貼圖用到的著色器（`paintAhead`） */
export const STONE_PAINT = [heightFragment, detailFragment, cracksFragment]

export function createStoneMaps(renderer: WebGLRenderer, size: number): StoneMaps {
  const height = drawTexture(renderer, heightFragment, size, size, null, true)
  const detail = drawTexture(renderer, detailFragment, size, size, height.texture)
  height.dispose()
  const cracks = drawTexture(renderer, cracksFragment, size, size)
  return {
    detail: detail.texture,
    cracks: cracks.texture,
    dispose() {
      detail.dispose()
      cracks.dispose()
    },
  }
}
