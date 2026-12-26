// 把一張地圖畫出來：場景、天空、影子、反射、後製。遊戲的規則和操作在 `game.ts`。
import {
  BackSide, Color, CubeCamera, DepthTexture, DoubleSide, GLSL3, Group, HalfFloatType, InstancedBufferGeometry, LinearMipmapLinearFilter, Mesh, MeshBasicMaterial,
  NearestFilter, OrthographicCamera, PerspectiveCamera, Scene, ShaderMaterial, SphereGeometry, Vector3, WebGLCubeRenderTarget, WebGLRenderer, WebGLRenderTarget, type Texture,
} from 'three'
import { loadSkin, loadWorld, type Light, type World } from './assets'
import { Air } from './fx'
import { makeLook, shared, type Shared } from './look'
import { moodOf } from './moods'
import { Post } from './post'
import type { WorldId } from './types'

export type Quality = 'low' | 'medium' | 'high'

/** 每一檔畫質：解析度倍數、邊緣取樣、光暈幾層、影子圖和反射圖多大、飄多少東西、極光切幾片 */
const LEVELS: Record<Quality, { ratio: number; samples: number; bloom: number; shadow: number; cube: number; air: number; veil: number }> = {
  low: { ratio: 1, samples: 0, bloom: 3, shadow: 512, cube: 64, air: 0.3, veil: 10 },
  medium: { ratio: 1.5, samples: 2, bloom: 4, shadow: 1024, cube: 128, air: 0.6, veil: 16 },
  high: { ratio: 2, samples: 4, bloom: 5, shadow: 2048, cube: 256, air: 1, veil: 26 },
}

const SKY = /* glsl */ `
precision highp float;
in vec3 vWay;
uniform vec3 sunWay;
uniform vec3 sunColor;
uniform vec3 zenith;
uniform vec3 horizon;
uniform vec3 toward;
uniform float cloud;
uniform float time;
uniform sampler2D far;
uniform float hasFar;
/** 0 是白天；1 是晚上：有星星、月亮和極光 */
uniform float night;
uniform int veil;
out vec4 outColor;

float hash(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + 11.7; a *= 0.5; }
  return s;
}

/** 極光：幾道彎彎曲曲的光幕。從低到高切成很多片，看這個方向在每一片打到哪裡、離光幕多近 */
vec3 curtains(vec3 d) {
  if (d.y < 0.015) return vec3(0.0);
  vec3 sum = vec3(0.0);
  float step1 = 1.0 / float(veil);
  float start = hash(gl_FragCoord.xy * 0.37) * step1;
  for (int i = 0; i < veil; i++) {
    float k = start + float(i) * step1;
    // x 往東、y 往北
    vec2 q = vec2(d.x, -d.z) / (d.y + 0.05) * (1.0 + 1.15 * k);
    float t = time * 0.035;
    float bend = sin(q.x * 0.55 + t * 1.3) * 0.85 + sin(q.x * 1.27 - t * 2.1 + 1.7) * 0.42 + sin(q.x * 3.1 + t * 3.3) * 0.12;
    float glow = 0.0;
    for (int j = 0; j < 3; j++) {
      float o = float(j);
      float off = q.y - 1.35 - o * 1.55 - bend * (1.0 + 0.35 * o) - 0.35 * sin(q.x * 0.8 + o * 2.4);
      float ray = 0.42 + 0.58 * noise(vec2(q.x * (5.5 + o * 2.0) + off * 2.2 + o * 17.0, t * 4.0 + o * 3.0));
      float part = smoothstep(0.16, 0.62, noise(vec2(q.x * 0.33 + o * 5.3 - t * 0.8, o * 9.1 + t * 0.5)));
      glow += exp(-off * off * (34.0 - 7.0 * o)) * ray * part * (1.0 - 0.18 * o);
    }
    // 下緣最亮、是綠色，越往上越淡、越紫
    vec3 tone = mix(vec3(0.10, 1.0, 0.46), vec3(0.50, 0.22, 0.98), smoothstep(0.18, 0.95, k));
    tone = mix(vec3(0.55, 1.0, 0.72), tone, smoothstep(0.0, 0.10, k));
    sum += tone * glow * smoothstep(0.0, 0.05, k) * exp(-k * 2.6);
  }
  return sum * step1 * 5.2 * smoothstep(0.015, 0.17, d.y);
}

/** 星星、銀河、月亮 */
vec3 dark(vec3 d) {
  vec3 q = d * 150.0;
  vec3 cell = floor(q);
  float r = hash(cell.xy + cell.z * 17.13);
  float big = fract(r * 713.7);
  float blink = 0.72 + 0.28 * sin(time * (1.2 + 2.0 * big) + r * 400.0);
  float star = step(0.968, r) * (1.0 - smoothstep(0.0, 0.18 + 0.34 * big * big, length(q - cell - 0.5))) * (0.25 + 1.5 * big * big * big) * blink;
  vec3 way = normalize(vec3(0.62, 0.35, 0.70));
  float band = exp(-pow(dot(d, way) * 3.6, 2.0));
  float dust = fbm(d.xz * 5.0 + d.y * 3.0);
  vec3 c = star * mix(vec3(0.72, 0.84, 1.15), vec3(1.15, 0.95, 0.74), fract(r * 91.7)) * (1.0 + band);
  c += vec3(0.055, 0.065, 0.115) * band * smoothstep(0.28, 0.72, dust);
  return c * smoothstep(0.0, 0.2, d.y);
}

void main() {
  vec3 d = normalize(vWay);
  float h = max(d.y, 0.0);
  float s = max(dot(d, sunWay), 0.0);
  vec3 c = mix(horizon, zenith, 1.0 - exp(-h * 3.4));
  c = mix(c, toward, pow(s, 5.0) * 0.55 * (1.0 - h * 0.7));
  vec3 veils = vec3(0.0);
  if (night > 0.0) {
    veils = curtains(d) * night;
    c += dark(d) * night * (1.0 - smoothstep(0.1, 1.2, veils.g));
  }
  if (cloud > 0.0 && d.y > 0.02) {
    vec2 q = d.xz / (d.y + 0.16) * 1.15 + time * 0.003;
    float n = fbm(q + fbm(q * 1.7) * 0.55);
    float m = smoothstep(1.02 - cloud, 1.24 - cloud * 0.72, n) * smoothstep(0.02, 0.2, d.y);
    float lit = smoothstep(0.25, 0.9, fbm(q + sunWay.xz * 0.16) * 0.7 + 0.35);
    vec3 cc = mix(mix(horizon, zenith, 0.35) * 0.92, toward * 1.06 + 0.12, 1.0 - lit * 0.62);
    c = mix(c, cc, m * 0.92);
  }
  c += veils;
  if (night > 0.0) {
    // 月亮：圓圓的一面，有幾塊暗的
    vec3 a = normalize(cross(sunWay, vec3(0.0, 1.0, 0.0)));
    vec2 q = vec2(dot(d, a), dot(d, cross(a, sunWay))) / 0.034;
    float disc = (1.0 - smoothstep(0.94, 1.03, length(q))) * step(0.0, dot(d, sunWay));
    float spots = smoothstep(0.42, 0.72, fbm(q * 1.5 + 4.0));
    c = mix(c, vec3(1.9, 1.95, 1.85) * (1.0 - 0.34 * spots) * (1.0 - 0.22 * dot(q, q)), disc);
    c += vec3(0.30, 0.42, 0.62) * (pow(s, 380.0) * 0.55 + pow(s, 26.0) * 0.12);
  } else {
    c += sunColor * (pow(s, 900.0) * 9.0 + pow(s, 60.0) * 0.10);
  }
  if (hasFar > 0.0) {
    // 遠山：Blender 算的一圈，透明的地方是天空
    float u = atan(d.x, -d.z) / 6.2831853 + 0.5;
    float v = (asin(clamp(d.y, -1.0, 1.0)) / 1.5707963 + 0.10) / 0.45;
    if (v < 1.0) {
      vec4 f = texture(far, vec2(u, 1.0 - max(v, 0.002)));
      c = mix(c, f.rgb * f.rgb * 2.2, f.a);
    }
  }
  outColor = vec4(c, 1.0);
}`

export class View {
  readonly scene = new Scene()
  readonly camera = new PerspectiveCamera(55, 1, 0.06, 600)
  readonly renderer: WebGLRenderer
  readonly uniforms: Shared = shared()
  /** 會動的東西：地圖上的機關、球和旗子這些 */
  readonly movers = new Group()
  readonly actors = new Group()
  world: World | null = null
  quality!: Quality
  private post!: Post
  private cube: CubeCamera | null = null
  private cubeTarget!: WebGLCubeRenderTarget
  private sunCamera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 80)
  private shadowTarget!: WebGLRenderTarget
  private air: Air | null = null
  /** 現在的畫面多大（CSS 像素） */
  private box = { w: 1, h: 1, dpr: 1 }
  mood = moodOf('')
  private depthOnly = new MeshBasicMaterial({ colorWrite: false, side: DoubleSide })
  private sky: Mesh<SphereGeometry, ShaderMaterial>
  private still = new Group()
  private frame = 0
  /** 第幾次換地圖：下載到一半又換別張，前一次的就不要了 */
  private turn = 0

  constructor(canvas: HTMLCanvasElement, quality: Quality) {
    this.renderer = new WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', alpha: false, stencil: false })
    this.renderer.info.autoReset = false
    this.setQuality(quality)
    const u = this.uniforms
    this.sky = new Mesh(
      new SphereGeometry(400, 48, 32),
      new ShaderMaterial({
        glslVersion: GLSL3,
        side: BackSide,
        depthWrite: false,
        uniforms: {
          sunWay: u.sunWay, sunColor: u.sunColor, time: u.time, zenith: { value: new Color() }, horizon: { value: new Color() }, toward: { value: new Color() }, cloud: { value: 0 },
          far: { value: null }, hasFar: { value: 0 }, night: { value: 0 }, veil: { value: LEVELS[quality].veil },
        },
        vertexShader: 'out vec3 vWay; void main() { vWay = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }',
        fragmentShader: SKY,
      }),
    )
    this.sky.frustumCulled = false
    this.sky.renderOrder = 5
    this.scene.add(this.sky, this.still, this.movers, this.actors)
    this.scene.matrixWorldAutoUpdate = true
  }

  setQuality(quality: Quality) {
    if (this.quality === quality) return
    this.quality = quality
    const q = LEVELS[quality]
    this.post?.dispose()
    this.cubeTarget?.dispose()
    this.shadowTarget?.dispose()
    this.cube = null
    if (this.sky) this.sky.material.uniforms.veil.value = q.veil
    this.post = new Post(this.renderer, q.samples, q.bloom)
    this.post.grade(this.mood.grade)
    this.cubeTarget = new WebGLCubeRenderTarget(q.cube, { type: HalfFloatType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter })
    this.shadowTarget = new WebGLRenderTarget(q.shadow, q.shadow, { depthTexture: new DepthTexture(q.shadow, q.shadow) })
    this.shadowTarget.depthTexture!.minFilter = this.shadowTarget.depthTexture!.magFilter = NearestFilter
    this.uniforms.shadowMap.value = this.shadowTarget.depthTexture as Texture
    this.uniforms.around.value = null
    this.resize(this.box.w, this.box.h, this.box.dpr)
  }

  /** 把上一張地圖收掉 */
  private clear() {
    for (const o of [...this.still.children, ...this.movers.children]) {
      if (!(o instanceof Mesh)) continue
      o.geometry.dispose()
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose()
    }
    this.still.clear()
    this.movers.clear()
    this.uniforms.lightMap.value?.dispose()
    this.uniforms.sunMap.value?.dispose()
    if (this.air) {
      this.scene.remove(this.air.mesh)
      this.air.dispose()
      this.air = null
    }
    this.world = null
  }

  /** 換地圖。下載到一半又換了一次就放棄，回傳 false */
  async load(name: WorldId): Promise<boolean> {
    const turn = ++this.turn
    const world = await loadWorld(name)
    const skin = turn === this.turn ? await loadSkin(this.renderer, world.head.layers) : null
    if (!skin || turn !== this.turn) {
      for (const t of [world.light, world.sun, skin?.color, skin?.bump]) t?.dispose()
      return false
    }
    const u = this.uniforms
    const { color, bump, slot } = skin
    this.clear()
    u.skin.value?.dispose()
    u.bump.value?.dispose()
    u.skin.value = color
    u.bump.value = bump
    u.slot.value = slot
    this.world = world
    const { head } = world
    u.lightMap.value = world.light
    u.sunMap.value = world.sun
    u.range.value = head.range
    u.sunWay.value.set(...head.sun.way)
    u.sunColor.value.setRGB(...head.sun.color)
    const mood = moodOf(name)
    this.mood = mood
    u.fogNear.value.copy(mood.fogNear)
    u.fogSun.value.copy(mood.fogSun)
    u.fog.value.copy(mood.fog)
    u.cover.value.copy(mood.cover)
    const s = this.sky.material.uniforms
    s.zenith.value.copy(mood.zenith)
    s.horizon.value.copy(mood.horizon)
    s.toward.value.copy(mood.toward)
    s.cloud.value = mood.cloud
    s.night.value = mood.night ?? 0
    this.post.grade(mood.grade)

    const look = makeLook(u, 'mapped')
    const dots = makeLook(u, 'dotted')
    for (const g of world.mapped) this.still.add(new Mesh(g, look))
    for (const g of world.dotted) this.still.add(new Mesh(g, dots))
    const tree = makeLook(u, 'tree', { lightUp: { value: new Vector3() }, lightDown: { value: new Vector3() }, lightSun: { value: 1 } })
    for (const t of world.trees) {
      const g = new InstancedBufferGeometry()
      g.index = t.geometry.index
      for (const [k, a] of Object.entries(t.geometry.attributes)) g.setAttribute(k, a)
      g.instanceCount = t.places
      const m = new Mesh(g, tree)
      m.frustumCulled = false
      this.still.add(m)
    }
    for (const m of world.movers) {
      const light: Light = { up: [1, 1, 1], down: [0.5, 0.5, 0.5], sun: 1 }
      world.probe(new Vector3(...m.light), light)
      const mesh = new Mesh(m.geometry, makeLook(u, 'mover', { lightUp: { value: new Vector3(...light.up) }, lightDown: { value: new Vector3(...light.down) }, lightSun: { value: light.sun } }))
      mesh.matrixAutoUpdate = false
      mesh.userData = { hole: m.hole, index: m.index }
      mesh.layers.enable(1)
      this.movers.add(mesh)
    }
    for (const o of this.still.children) o.matrixAutoUpdate = false
    if (mood.air !== 'none') {
      this.air = new Air(u, mood.air, LEVELS[this.quality].air)
      this.scene.add(this.air.mesh)
    }
    return true
  }

  /** 站在 `at` 拍一圈周圍當作反射（冰面、玻璃、球）；`size` 是周圍大概多大 */
  capture(at: Vector3, size = 14) {
    const keep = this.uniforms.focus.value.w
    this.uniforms.focus.value.w = 0
    this.uniforms.around.value = null
    this.cube ??= new CubeCamera(0.1, 500, this.cubeTarget)
    this.cube.position.copy(at)
    this.movers.visible = false
    this.actors.visible = false
    if (this.air) this.air.mesh.visible = false
    this.cube.update(this.renderer, this.scene)
    this.movers.visible = this.actors.visible = true
    if (this.air) this.air.mesh.visible = true
    this.uniforms.around.value = this.cubeTarget.texture
    this.uniforms.aroundAt.value.set(at.x, at.y, at.z, size)
    this.uniforms.focus.value.w = keep
  }

  resize(w: number, h: number, dpr = window.devicePixelRatio) {
    this.box = { w, h, dpr }
    const r = Math.min(dpr, LEVELS[this.quality].ratio)
    this.renderer.setPixelRatio(r)
    this.renderer.setSize(w, h, false)
    this.post.resize(Math.round(w * r), Math.round(h * r))
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
  }

  /** 太陽的方向看過去，拍一張只有球和機關的深淺圖 */
  private shadows(at: Vector3, reach: number) {
    const c = this.sunCamera
    c.left = c.bottom = -reach
    c.right = c.top = reach
    c.near = 0.1
    c.far = 90
    c.position.copy(at).addScaledVector(this.uniforms.sunWay.value, 45)
    c.lookAt(at)
    c.updateMatrixWorld()
    c.updateProjectionMatrix()
    c.layers.set(1)
    this.uniforms.shadowMatrix.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse)
    this.scene.overrideMaterial = this.depthOnly
    this.renderer.setRenderTarget(this.shadowTarget)
    this.renderer.clear()
    this.renderer.render(this.scene, c)
    this.scene.overrideMaterial = null
  }

  render(time: number, focus: Vector3, reach = 9) {
    this.renderer.info.reset()
    this.uniforms.time.value = time
    this.shadows(focus, reach)
    this.renderer.setRenderTarget(this.post.scene)
    this.renderer.render(this.scene, this.camera)
    this.post.finish(++this.frame * 0.137)
  }

  get grade() {
    return this.post.final.uniforms
  }

  dispose() {
    this.turn++
    this.air = null
    this.scene.traverse((o) => {
      if (!(o instanceof Mesh)) return
      o.geometry.dispose()
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose()
    })
    for (const u of [this.uniforms.skin, this.uniforms.bump, this.uniforms.lightMap, this.uniforms.sunMap]) (u.value as Texture | null)?.dispose()
    this.cubeTarget.dispose()
    this.shadowTarget.dispose()
    this.post.dispose()
    this.renderer.dispose()
  }
}
