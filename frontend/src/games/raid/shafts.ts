// 光束：月亮在畫面裡的時候，月光從巨像、浮島的空隙一道一道射過來。
// 每個像素往月亮的方向走一趟，路上看得到天空的地方有多亮就收多少（被東西擋住的地方收不到，就成了暗的那幾道）。
// 光束本來就糊，畫成四分之一解析度，再直接加在泛光那張貼圖上：調色和測光都不用多讀一張。只有「高」畫質才有。
import { AdditiveBlending, Color, HalfFloatType, ShaderMaterial, Vector2, Vector3, WebGLRenderTarget, type Camera, type DepthTexture, type Texture, type WebGLRenderer } from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

const STEPS = 28
const vertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4( position.xy, 0.0, 1.0 );
  }
`
// 起點錯開的量每 4×4 個像素剛好把一步分成 16 等分：等一下糊一個 4×4 的方塊，雜點就完全抵消
const marchFragment = /* glsl */ `
  uniform sampler2D tScene;
  uniform sampler2D tDepth;
  uniform vec2 uMoon;
  uniform float uAspect;
  varying vec2 vUv;
  float bayer( ivec2 p ) {
    int x = p.x ^ p.y;
    return ( float( ( ( x & 1 ) << 3 ) | ( ( p.y & 1 ) << 2 ) | ( x & 2 ) | ( ( p.y & 2 ) >> 1 ) ) + 0.5 ) / 16.0;
  }
  void main() {
    vec2 way = uMoon - vUv;
    vec2 pace = way / ${STEPS}.0;
    vec2 uv = vUv + pace * bayer( ivec2( gl_FragCoord.xy ) & 3 );
    float sum = 0.0;
    float keep = 1.0;
    for ( int i = 0; i < ${STEPS}; i++ ) {
      if ( uv == clamp( uv, 0.0, 1.0 ) && texture2D( tDepth, uv ).r >= 1.0 ) {
        float l = dot( texture2D( tScene, uv ).rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
        sum += min( l, 1.5 ) * smoothstep( 0.45, 1.0, l ) * keep;
      }
      keep *= 0.97;
      uv += pace;
    }
    // 離月亮越遠越淡：地面上的東西不會蒙上一層白
    way.x *= uAspect;
    gl_FragColor = vec4( sum / ${STEPS}.0 * exp( -length( way ) * 2.4 ) );
  }
`
const blurFragment = /* glsl */ `
  uniform sampler2D tIn;
  uniform vec2 uPixel;
  varying vec2 vUv;
  void main() {
    // 站在四個像素的交界上取樣：四次剛好是 4×4 個像素的平均
    vec2 uv = vUv + uPixel * 0.5;
    float s = texture2D( tIn, uv + uPixel ).r + texture2D( tIn, uv - uPixel ).r;
    s += texture2D( tIn, uv + vec2( uPixel.x, -uPixel.y ) ).r + texture2D( tIn, uv + vec2( -uPixel.x, uPixel.y ) ).r;
    gl_FragColor = vec4( s * 0.25 );
  }
`
const addFragment = /* glsl */ `
  uniform sampler2D tIn;
  uniform vec2 uPixel;
  uniform vec3 uTint;
  varying vec2 vUv;
  void main() {
    gl_FragColor = vec4( uTint * texture2D( tIn, vUv - uPixel * 0.5 ).r, 1.0 );
  }
`

const at = new Vector3()
const ahead = new Vector3()

export class Shafts {
  private readonly raw = new WebGLRenderTarget(4, 4, { type: HalfFloatType, depthBuffer: false })
  private readonly smooth = new WebGLRenderTarget(4, 4, { type: HalfFloatType, depthBuffer: false })
  private readonly pixel = { value: new Vector2() }
  private readonly march = new ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: marchFragment,
    uniforms: { tScene: { value: null }, tDepth: { value: null }, uMoon: { value: new Vector2() }, uAspect: { value: 1 } },
    depthTest: false,
    depthWrite: false,
  })
  private readonly blur = new ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: blurFragment,
    uniforms: { tIn: { value: this.raw.texture }, uPixel: this.pixel },
    depthTest: false,
    depthWrite: false,
  })
  private readonly add = new ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: addFragment,
    uniforms: { tIn: { value: this.smooth.texture }, uPixel: this.pixel, uTint: { value: new Color() } },
    blending: AdditiveBlending,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  })
  private readonly quad = new FullScreenQuad()

  resize(width: number, height: number) {
    const w = Math.max(1, Math.ceil(width / 4))
    const h = Math.max(1, Math.ceil(height / 4))
    this.raw.setSize(w, h)
    this.smooth.setSize(w, h)
    this.pixel.value.set(1 / w, 1 / h)
    this.march.uniforms.uAspect.value = w / h
  }

  /** `moon` 是月亮的方向、`color` 是它的顏色；結果加在 `into` 上（原本的內容要留著） */
  render(renderer: WebGLRenderer, scene: Texture, depth: DepthTexture, camera: Camera, moon: Vector3, color: Color, power: number, into: WebGLRenderTarget) {
    // 月亮離開畫面之前就慢慢淡掉
    const facing = camera.getWorldDirection(ahead).dot(moon)
    const on = power * Math.min(1, Math.max(0, (facing - 0.5) / 0.25))
    if (on <= 0.001) return
    at.setFromMatrixPosition(camera.matrixWorld).addScaledVector(moon, 1000).project(camera)
    const m = this.march.uniforms
    m.tScene.value = scene
    m.tDepth.value = depth
    m.uMoon.value.set(at.x * 0.5 + 0.5, at.y * 0.5 + 0.5)
    this.add.uniforms.uTint.value.copy(color).multiplyScalar(on)
    this.pass(renderer, this.march, this.raw)
    this.pass(renderer, this.blur, this.smooth)
    const clear = renderer.autoClear
    renderer.autoClear = false
    this.pass(renderer, this.add, into)
    renderer.autoClear = clear
  }

  private pass(renderer: WebGLRenderer, material: ShaderMaterial, to: WebGLRenderTarget) {
    this.quad.material = material
    renderer.setRenderTarget(to)
    this.quad.render(renderer)
  }

  dispose() {
    this.raw.dispose()
    this.smooth.dispose()
    this.march.dispose()
    this.blur.dispose()
    this.add.dispose()
    this.quad.dispose()
  }
}
