// 接觸陰影（環境光遮蔽）：東西靠在一起的地方暗一點，角色、石柱才像踩在地上、零件之間才有深淺。
// 從深度圖算：每個像素在附近取十幾個點，看有多少點擋在自己上方。畫成一半解析度、照深度糊一次，
// 調色的時候乘上去（`post.ts`）。只有「高」畫質才有。
import { HalfFloatType, Matrix4, ShaderMaterial, Vector2, WebGLRenderTarget, type Camera, type DepthTexture, type Texture, type WebGLRenderer } from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

const vertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4( position.xy, 0.0, 1.0 );
  }
`
const occlusionFragment = /* glsl */ `
  uniform sampler2D tDepth;
  uniform mat4 uUnproject;
  uniform mat4 uProject;
  varying vec2 vUv;
  vec3 at( vec2 uv ) {
    // 對準深度圖那一格的正中間：這裡是一半解析度，取樣的點剛好落在兩格的交界，
    // 不對準的話一下算到左邊、一下算到右邊，斜的平面上會出現一條一條的
    vec2 cells = vec2( textureSize( tDepth, 0 ) );
    uv = ( floor( uv * cells ) + 0.5 ) / cells;
    vec4 p = uUnproject * vec4( uv * 2.0 - 1.0, texture2D( tDepth, uv ).r * 2.0 - 1.0, 1.0 );
    return p.xyz / p.w;
  }
  void main() {
    if ( texture2D( tDepth, vUv ).r >= 1.0 ) {
      gl_FragColor = vec4( 1.0 );
      return;
    }
    vec3 p = at( vUv );
    vec3 n = normalize( cross( dFdx( p ), dFdy( p ) ) );
    // 看多大的範圍：越遠越大（遠的東西也是大東西），但在畫面上不超過兩成
    float reach = 0.5 + 0.045 * -p.z;
    float spread = min( 0.2, reach * uProject[ 1 ][ 1 ] * 0.5 / -p.z );
    float aspect = uProject[ 0 ][ 0 ] / uProject[ 1 ][ 1 ];
    float spin = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) * 6.28318;
    float hidden = 0.0;
    for ( int i = 0; i < 14; i++ ) {
      float k = ( float( i ) + 0.5 ) / 14.0;
      float a = spin + float( i ) * 2.39996;
      vec3 v = at( vUv + spread * sqrt( k ) * vec2( cos( a ) * aspect, sin( a ) ) ) - p;
      float d = dot( v, v );
      hidden += max( 0.0, 1.0 - d / ( reach * reach ) ) * max( 0.0, dot( v, n ) / sqrt( d + 0.0001 ) - 0.06 );
    }
    float open = clamp( 1.0 - hidden * 2.9 / 14.0, 0.0, 1.0 );
    // 遠處的東西已經蒙在霧裡，不用再壓暗
    gl_FragColor = vec4( mix( open, 1.0, smoothstep( 55.0, 130.0, -p.z ) ) );
  }
`
const blurFragment = /* glsl */ `
  uniform sampler2D tIn;
  uniform sampler2D tDepth;
  uniform vec2 uPixel;
  varying vec2 vUv;
  float far( float z ) {
    return 1.0 / max( 0.00001, 1.0 - z );
  }
  void main() {
    float here = far( texture2D( tDepth, vUv ).r );
    float sum = 0.0;
    float total = 0.0;
    for ( int y = -2; y < 2; y++ ) for ( int x = -2; x < 2; x++ ) {
      vec2 uv = vUv + ( vec2( float( x ), float( y ) ) + 0.5 ) * uPixel;
      float k = exp( -abs( far( texture2D( tDepth, uv ).r ) - here ) / here * 14.0 ) + 0.001;
      sum += texture2D( tIn, uv ).r * k;
      total += k;
    }
    gl_FragColor = vec4( sum / total );
  }
`

export class Contact {
  private readonly raw = new WebGLRenderTarget(4, 4, { type: HalfFloatType, depthBuffer: false })
  private readonly smooth = new WebGLRenderTarget(4, 4, { type: HalfFloatType, depthBuffer: false })
  private readonly occlusion = new ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: occlusionFragment,
    uniforms: { tDepth: { value: null }, uUnproject: { value: new Matrix4() }, uProject: { value: new Matrix4() } },
    depthTest: false,
    depthWrite: false,
  })
  private readonly blur = new ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: blurFragment,
    uniforms: { tIn: { value: this.raw.texture }, tDepth: { value: null }, uPixel: { value: new Vector2() } },
    depthTest: false,
    depthWrite: false,
  })
  private readonly quad = new FullScreenQuad()

  /** 1 是完全沒被擋，0 是完全擋住 */
  get texture(): Texture {
    return this.smooth.texture
  }

  resize(width: number, height: number) {
    const w = Math.max(1, Math.ceil(width / 2))
    const h = Math.max(1, Math.ceil(height / 2))
    this.raw.setSize(w, h)
    this.smooth.setSize(w, h)
    this.blur.uniforms.uPixel.value.set(1 / w, 1 / h)
  }

  render(renderer: WebGLRenderer, depth: DepthTexture, camera: Camera) {
    this.occlusion.uniforms.tDepth.value = this.blur.uniforms.tDepth.value = depth
    this.occlusion.uniforms.uUnproject.value.copy(camera.projectionMatrixInverse)
    this.occlusion.uniforms.uProject.value.copy(camera.projectionMatrix)
    this.quad.material = this.occlusion
    renderer.setRenderTarget(this.raw)
    this.quad.render(renderer)
    this.quad.material = this.blur
    renderer.setRenderTarget(this.smooth)
    this.quad.render(renderer)
  }

  dispose() {
    this.raw.dispose()
    this.smooth.dispose()
    this.occlusion.dispose()
    this.blur.dispose()
    this.quad.dispose()
  }
}
