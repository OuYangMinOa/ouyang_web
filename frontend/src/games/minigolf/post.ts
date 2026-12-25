// 畫完場景之後的處理：亮的地方暈開、色調、暗角、一點顆粒。
import {
  BufferAttribute, BufferGeometry, Camera, DepthTexture, GLSL3, HalfFloatType, LinearFilter, Mesh, NearestFilter, RawShaderMaterial, RGBAFormat, Scene, Vector2,
  Vector3, WebGLRenderTarget, type IUniform, type Texture, type WebGLRenderer,
} from 'three'

const VERTEX = `precision highp float;
in vec3 position;
out vec2 uv;
void main() { uv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`

const DOWN = `precision highp float;
in vec2 uv;
uniform sampler2D from;
uniform vec2 texel;
uniform float first;
out vec4 color;
vec3 get(vec2 o) {
  vec3 c = texture(from, uv + o * texel).rgb;
  // 太亮的單獨一點會閃：壓住
  return first > 0.0 ? min(c, vec3(24.0)) : c;
}
void main() {
  vec3 a = get(vec2(-2., 2.)), b = get(vec2(0., 2.)), c = get(vec2(2., 2.));
  vec3 d = get(vec2(-2., 0.)), e = get(vec2(0.)), f = get(vec2(2., 0.));
  vec3 g = get(vec2(-2., -2.)), h = get(vec2(0., -2.)), i = get(vec2(2., -2.));
  vec3 j = get(vec2(-1., 1.)), k = get(vec2(1., 1.)), l = get(vec2(-1., -1.)), m = get(vec2(1., -1.));
  vec3 s = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  if (first > 0.0) {
    float y = dot(s, vec3(0.2126, 0.7152, 0.0722));
    s *= smoothstep(first, first * 2.6, y);
  }
  color = vec4(s, 1.0);
}`

const UP = `precision highp float;
in vec2 uv;
uniform sampler2D from;
uniform sampler2D add;
uniform vec2 texel;
uniform float mixing;
out vec4 color;
void main() {
  vec3 s = texture(from, uv).rgb * 4.0;
  s += (texture(from, uv + vec2(1., 0.) * texel).rgb + texture(from, uv - vec2(1., 0.) * texel).rgb + texture(from, uv + vec2(0., 1.) * texel).rgb + texture(from, uv - vec2(0., 1.) * texel).rgb) * 2.0;
  s += texture(from, uv + texel).rgb + texture(from, uv - texel).rgb + texture(from, uv + vec2(1., -1.) * texel).rgb + texture(from, uv + vec2(-1., 1.) * texel).rgb;
  color = vec4(mix(texture(add, uv).rgb, s / 16.0, mixing), 1.0);
}`

const FINAL = `precision highp float;
in vec2 uv;
uniform sampler2D from;
uniform sampler2D bloom;
uniform float glow;
uniform float exposure;
uniform float contrast;
uniform float vivid;
uniform vec3 shadows;
uniform vec3 lights;
uniform float corner;
uniform float seed;
uniform float fade;
uniform vec2 size;
out vec4 color;

// Hable 的底片曲線換過參數：暗部厚、亮部慢慢收
vec3 film(vec3 x) {
  const float a = 0.22, b = 0.30, c = 0.10, d = 0.20, e = 0.012, f = 0.30;
  return ((x * (a * x + c * b) + d * e) / (x * (a * x + b) + d * f)) - e / f;
}

void main() {
  vec3 c = texture(from, uv).rgb;
  c = mix(c, texture(bloom, uv).rgb, glow);
  c *= exposure;
  // 太亮的顏色往白色靠，不會變成刺眼的純色
  float peak = max(max(c.r, c.g), c.b);
  float over = smoothstep(1.2, 9.0, peak);
  c = mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))), over * 0.55);
  c = film(c * 2.3) / film(vec3(9.5));
  c = clamp(c, 0.0, 1.0);
  c = pow(c, vec3(1.0 / 2.2));
  float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(y), c, vivid);
  c += shadows * (1.0 - y) * (1.0 - y) + lights * y * y;
  c = mix(vec3(0.5), c, contrast);
  vec2 q = (uv - 0.5) * vec2(min(size.x / size.y, 1.6), 1.0);
  c *= 1.0 - corner * smoothstep(0.25, 1.05, dot(q, q) * 1.6);
  float n = fract(sin(dot(gl_FragCoord.xy + seed * 61.7, vec2(12.9898, 78.233))) * 43758.5453);
  c += (n - 0.5) * 0.014;
  color = vec4(c * fade, 1.0);
}`

interface Grade {
  exposure: number
  contrast: number
  vivid: number
  shadows: [number, number, number]
  lights: [number, number, number]
  corner: number
  glow: number
}

export class Post {
  readonly scene: WebGLRenderTarget
  private chain: WebGLRenderTarget[] = []
  private back: WebGLRenderTarget[] = []
  private quad: Mesh<BufferGeometry, RawShaderMaterial>
  private stage = new Scene()
  private camera = new Camera()
  private down: RawShaderMaterial
  private up: RawShaderMaterial
  readonly final: RawShaderMaterial
  private levels: number

  private renderer: WebGLRenderer

  constructor(renderer: WebGLRenderer, samples: number, levels: number) {
    this.renderer = renderer
    this.levels = levels
    const depthTexture = new DepthTexture(4, 4)
    this.scene = new WebGLRenderTarget(4, 4, { type: HalfFloatType, format: RGBAFormat, samples, depthTexture, minFilter: LinearFilter, magFilter: LinearFilter })
    const make = (fragmentShader: string, uniforms: Record<string, IUniform>) =>
      new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false })
    this.down = make(DOWN, { from: { value: null }, texel: { value: new Vector2() }, first: { value: 0 } })
    this.up = make(UP, { from: { value: null }, add: { value: null }, texel: { value: new Vector2() }, mixing: { value: 0.6 } })
    this.final = make(FINAL, {
      from: { value: this.scene.texture }, bloom: { value: null }, glow: { value: 0.06 }, exposure: { value: 1 }, contrast: { value: 1.04 }, vivid: { value: 1.1 },
      shadows: { value: new Vector3() }, lights: { value: new Vector3() }, corner: { value: 0.22 }, seed: { value: 0 }, fade: { value: 1 }, size: { value: new Vector2(1, 1) },
    })
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
    this.quad = new Mesh(g, this.final)
    this.quad.frustumCulled = false
    this.stage.add(this.quad)
    const small = { type: HalfFloatType, format: RGBAFormat, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter }
    for (let i = 0; i < levels; i++) {
      this.chain.push(new WebGLRenderTarget(4, 4, small))
      if (i < levels - 1) this.back.push(new WebGLRenderTarget(4, 4, small))
    }
    this.scene.depthTexture!.minFilter = this.scene.depthTexture!.magFilter = NearestFilter
  }

  resize(w: number, h: number) {
    this.scene.setSize(w, h)
    for (let i = 0; i < this.levels; i++) {
      const a = Math.max(2, w >> (i + 1))
      const b = Math.max(2, h >> (i + 1))
      this.chain[i].setSize(a, b)
      this.back[i]?.setSize(a, b)
    }
    this.final.uniforms.size.value.set(w, h)
  }

  grade(g: Grade) {
    const u = this.final.uniforms
    u.exposure.value = g.exposure
    u.contrast.value = g.contrast
    u.vivid.value = g.vivid
    u.shadows.value.set(...g.shadows)
    u.lights.value.set(...g.lights)
    u.corner.value = g.corner
    u.glow.value = g.glow
  }

  private pass(material: RawShaderMaterial, to: WebGLRenderTarget | null) {
    this.quad.material = material
    this.renderer.setRenderTarget(to)
    this.renderer.render(this.stage, this.camera)
  }

  /** 場景已經畫在 `scene` 上了，輸出到畫面 */
  finish(seed: number) {
    let from: { texture: Texture; width: number; height: number } = this.scene
    for (let i = 0; i < this.levels; i++) {
      const u = this.down.uniforms
      u.from.value = from.texture
      u.texel.value.set(1 / from.width, 1 / from.height)
      u.first.value = i === 0 ? 1.1 : 0
      this.pass(this.down, this.chain[i])
      from = this.chain[i]
    }
    for (let i = this.levels - 2; i >= 0; i--) {
      const u = this.up.uniforms
      u.from.value = from.texture
      u.add.value = this.chain[i].texture
      u.texel.value.set(1 / from.width, 1 / from.height)
      this.pass(this.up, this.back[i])
      from = this.back[i]
    }
    this.final.uniforms.bloom.value = from.texture
    this.final.uniforms.seed.value = seed % 1
    this.pass(this.final, null)
  }

  dispose() {
    this.scene.dispose()
    for (const t of [...this.chain, ...this.back]) t.dispose()
    for (const m of [this.down, this.up, this.final]) m.dispose()
    this.quad.geometry.dispose()
  }
}

export type { Grade }
