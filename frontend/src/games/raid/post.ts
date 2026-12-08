// 後處理：場景先畫到一張浮點數的貼圖上（亮度可以超過 1，保留多重取樣的反鋸齒），
// 很亮的地方（法術、核心、月亮、地上發光的刻紋）往外暈開（泛光），最後才做色調映射和調色：
// 邊緣一點點色散、四個角暗一點、底片的顆粒；被打到時邊緣泛紅、倒下時褪色、「蝕」炸開時整個畫面白一下。
import { HalfFloatType, RawShaderMaterial, Vector2, WebGLRenderTarget, type Camera, type Scene, type WebGLRenderer } from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'

/** 超過這個亮度才暈開 */
const THRESHOLD = 1.05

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
  uniform float uTime;
  uniform float uAberration;
  uniform float uHurt;
  uniform float uGrey;
  uniform float uFlash;
  uniform vec3 uTint;
  #include <tonemapping_pars_fragment>
  #include <colorspace_pars_fragment>
  varying vec2 vUv;
  void main() {
    vec2 q = vUv - 0.5;
    float r2 = dot( q, q );
    // 色散：越靠邊緣紅藍分得越開
    vec2 shift = q * r2 * uAberration;
    vec3 c = vec3(
      texture2D( tDiffuse, vUv - shift ).r,
      texture2D( tDiffuse, vUv ).g,
      texture2D( tDiffuse, vUv + shift ).b
    );
    c *= 1.0 - r2 * 0.62;
    c += uFlash * vec3( 0.9, 0.85, 0.8 );
    c = ACESFilmicToneMapping( c );
    float l = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
    // 調色：陰影偏冷、亮的地方偏暖，彩度和對比加一點
    c = mix( vec3( l ), c, 1.12 - uGrey );
    c *= mix( vec3( 0.94, 0.99, 1.08 ), vec3( 1.05, 1.0, 0.95 ), smoothstep( 0.0, 0.7, l ) );
    c = mix( c, c * c * ( 3.0 - 2.0 * c ), 0.18 );
    c *= uTint;
    // 被打到：邊緣泛紅
    c = mix( c, vec3( 0.75, 0.05, 0.08 ), smoothstep( 0.08, 0.5, r2 ) * uHurt );
    float n = fract( sin( dot( gl_FragCoord.xy + fract( uTime ) * 61.0, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
    c += ( n - 0.5 ) * 0.012;
    gl_FragColor = sRGBTransferOETF( vec4( max( c, 0.0 ), 1.0 ) );
  }
`

export class Post {
  private readonly renderer: WebGLRenderer
  private readonly target: WebGLRenderTarget
  private readonly bloom: UnrealBloomPass
  private readonly grade: RawShaderMaterial
  private readonly quad: FullScreenQuad
  private readonly size = new Vector2()
  /** 泛光開著沒（畫質低時關掉） */
  glow = true
  /** 被打到（0～1，自己慢慢退）、倒下時褪色（0～1）、整個畫面的白光（0～1） */
  hurt = 0
  grey = 0
  flash = 0

  constructor(renderer: WebGLRenderer) {
    this.renderer = renderer
    renderer.getDrawingBufferSize(this.size)
    this.target = new WebGLRenderTarget(this.size.x, this.size.y, { type: HalfFloatType, samples: this.samples() })
    this.bloom = new UnrealBloomPass(this.size.clone(), 0.46, 0.6, THRESHOLD)
    this.grade = new RawShaderMaterial({
      vertexShader: gradeVertex,
      fragmentShader: gradeFragment,
      uniforms: {
        tDiffuse: { value: this.target.texture },
        toneMappingExposure: { value: 1 },
        uTime: { value: 0 },
        uAberration: { value: 0.012 },
        uHurt: { value: 0 },
        uGrey: { value: 0 },
        uFlash: { value: 0 },
        uTint: { value: [1, 1, 1] },
      },
      depthTest: false,
      depthWrite: false,
    })
    this.quad = new FullScreenQuad(this.grade)
  }

  /** 像素很多（4K、高 DPI）時少取樣一點 */
  private samples(): number {
    return this.size.x * this.size.y > 4.6e6 ? 2 : 4
  }

  /** 畫面大小變了（`renderer.setSize`、`setPixelRatio` 之後呼叫） */
  resize() {
    this.renderer.getDrawingBufferSize(this.size)
    this.target.samples = this.samples()
    this.target.setSize(this.size.x, this.size.y)
    this.bloom.setSize(this.size.x, this.size.y)
  }

  /** `time` 是秒（顆粒每一格不一樣） */
  render(scene: Scene, camera: Camera, time: number) {
    const { renderer, target } = this
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    if (this.glow) this.bloom.render(renderer, target, target, 0, false)
    const u = this.grade.uniforms
    u.toneMappingExposure.value = renderer.toneMappingExposure
    u.uTime.value = time
    u.uHurt.value = this.hurt
    u.uGrey.value = this.grey
    u.uFlash.value = this.flash
    renderer.setRenderTarget(null)
    this.quad.render(renderer)
  }

  dispose() {
    this.target.dispose()
    this.bloom.dispose()
    this.grade.dispose()
    this.quad.dispose()
  }
}
