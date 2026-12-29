// 球、旗子、推桿、瞄準的箭頭。模型和球面的凹痕是 Blender 那邊做的（`scripts/golf/props.py`）。
import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, GLSL3, Group, Matrix4, Mesh, NoColorSpace, Quaternion, RepeatWrapping, ShaderMaterial, SphereGeometry, Vector3,
  type IUniform, type Texture,
} from 'three'
import { bytes, picture, retry } from '../raid/assets'
import { readProps, type Light } from './assets'
import { COMMON, makeLook, type Shared } from './look'
import { RADIUS } from './physics'
import DIMPLES from './ball.webp?url&no-inline'
import PROPS from './props.bin?url&no-inline'

const VERTEX = /* glsl */ `
out vec3 vPos;
out vec3 vObj;
out vec2 vUv;
void main() {
  vObj = normalize(position);
  vUv = uv;
  vec4 p = modelMatrix * vec4(position, 1.0);
  vPos = p.xyz;
  gl_Position = projectionMatrix * viewMatrix * p;
}`

const FRAGMENT = /* glsl */ `
precision highp float;
in vec3 vPos;
in vec3 vObj;
in vec2 vUv;
uniform sampler2D dimples;
uniform vec3 paint;
uniform vec3 trim;
uniform float pattern;
uniform mat4 spin;
uniform vec3 lightUp;
uniform vec3 lightDown;
uniform float lightSun;
uniform float ghost;
out vec4 outColor;
${COMMON}

void main() {
  if (ghost > 0.0 && ghost > dither(gl_FragCoord.xy)) discard;
  vec3 o = normalize(vObj);
  vec3 eye = normalize(cameraPosition - vPos);
  mat3 turn = mat3(spin);
  vec3 geo = normalize(turn * o);
  float near = 1.0 - smoothstep(1.5, 9.0, length(cameraPosition - vPos));
  // 用球面上的距離決定取多模糊，不然南北極和接縫會有雜點
  float lod = log2(max(length(dFdx(vObj)), length(dFdy(vObj))) * 163.0);
  vec3 n = normalize(turn * mix(o, textureLod(dimples, vec2(vUv.x, 1.0 - vUv.y), clamp(lod, 0.0, 4.0)).xyz * 2.0 - 1.0, near));
  // 圖案：每個座位不一樣，看得出來在滾、也不用只靠顏色分辨
  float w = 0.02;
  float band = 0.0;
  if (pattern < 0.5) band = 1.0 - smoothstep(0.17 - w, 0.17 + w, abs(o.y));
  else if (pattern < 1.5) band = (1.0 - smoothstep(0.09 - w, 0.09 + w, abs(abs(o.y) - 0.30)));
  else if (pattern < 2.5) band = smoothstep(-w, w, o.x);
  else if (pattern < 3.5) band = smoothstep(-w, w, o.x * o.y * o.z * 6.0);
  else if (pattern < 4.5) band = 1.0 - smoothstep(0.09 - w, 0.09 + w, min(min(abs(o.x), abs(o.y)), abs(o.z)));
  else if (pattern < 5.5) band = 1.0 - smoothstep(0.42, 0.46, min(length(o - vec3(1, 0, 0)), min(length(o + vec3(1, 0, 0)), min(length(o - vec3(0, 1, 0)), min(length(o + vec3(0, 1, 0)), min(length(o - vec3(0, 0, 1)), length(o + vec3(0, 0, 1))))))));
  else if (pattern < 6.5) band = smoothstep(-w, w, sin(atan(o.x, o.z) * 3.0 + o.y * 3.4) * 0.3);
  else band = smoothstep(0.0, w * 2.0, abs(o.y) - 0.52);
  vec3 albedo = mix(paint, trim, band);
  albedo *= 1.0 - 0.25 * (1.0 - dot(n, geo)) * 4.0 * near;

  vec3 ambient = mix(lightDown, lightUp, n.y * 0.5 + 0.5);
  float sun = lightSun * max(dot(n, sunWay), 0.0) * shade(vPos + geo * 0.03, 0.002);
  float nv = max(dot(n, eye), 0.0);
  vec3 h = normalize(eye + sunWay);
  float fresnel = 0.04 + 0.96 * edge5(nv);
  vec3 color = albedo * (ambient + sunColor * sun);
  color += mirror(vPos, reflect(-eye, n), 0.18) * fresnel * clamp(dot(ambient, vec3(0.5)), 0.15, 1.0);
  color += sunColor * lightSun * min(ggx(max(dot(n, h), 0.0), 0.045), 80.0) * 0.045 * step(0.0, dot(geo, sunWay)) * shade(vPos + geo * 0.03, 0.002);
  outColor = vec4(haze(color, vPos), 1.0);
}`

export interface Props {
  pole: BufferGeometry
  cloth: BufferGeometry
  putter: BufferGeometry
  dimples: Texture
}

export async function loadProps(): Promise<Props> {
  const [data, dimples] = await Promise.all([retry(() => bytes(PROPS)), retry(() => picture(DIMPLES))])
  dimples.colorSpace = NoColorSpace
  dimples.wrapS = RepeatWrapping
  dimples.generateMipmaps = true
  const parts = readProps(data)
  return { pole: parts.pole, cloth: parts.cloth, putter: parts.putter, dimples }
}

const ball = new SphereGeometry(RADIUS, 48, 32)

/** 一顆球：滾動的樣子、殘影 */
export class BallView {
  readonly mesh: Mesh<SphereGeometry, ShaderMaterial>
  readonly trail: Trail
  readonly at = new Vector3()
  /** 倒帶修正之後，跟算出來的位置差多少；慢慢縮到 0 */
  readonly off = new Vector3()
  readonly light: Light = { up: [1, 1, 1], down: [0.4, 0.4, 0.4], sun: 1 }
  private turn = new Quaternion()
  private spinVel = new Vector3()
  /** 進洞、落水時縮小、變淡 */
  fade = 0

  constructor(shared: Shared, dimples: Texture, color: Color, seat: number) {
    const white = new Color(0.86, 0.85, 0.82)
    const uniforms: Record<string, IUniform> = {
      ...shared,
      dimples: { value: dimples },
      paint: { value: color },
      trim: { value: white },
      pattern: { value: seat },
      spin: { value: new Matrix4() },
      lightUp: { value: new Vector3(1, 1, 1) },
      lightDown: { value: new Vector3(0.4, 0.4, 0.4) },
      lightSun: { value: 1 },
      ghost: { value: 0 },
    }
    this.mesh = new Mesh(ball, new ShaderMaterial({ glslVersion: GLSL3, uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT }))
    this.mesh.layers.enable(1)
    this.mesh.frustumCulled = false
    this.mesh.visible = false
    this.trail = new Trail(color)
  }

  /** 照速度滾：貼著地時轉軸垂直前進的方向，在空中維持原本的轉 */
  roll(velocity: Vector3, up: Vector3, grounded: boolean, dt: number) {
    if (grounded) {
      this.spinVel.crossVectors(up, velocity).multiplyScalar(1 / RADIUS)
    } else {
      this.spinVel.multiplyScalar(Math.exp(-dt * 0.4))
    }
    const w = this.spinVel.length()
    if (w > 1e-3) {
      const q = new Quaternion().setFromAxisAngle(this.spinVel.clone().divideScalar(w), w * dt)
      this.turn.premultiply(q).normalize()
    }
  }

  place(at: Vector3, squash: number) {
    this.at.copy(at)
    this.mesh.position.copy(at)
    this.mesh.quaternion.copy(this.turn)
    this.mesh.scale.setScalar(Math.max(0.001, squash))
    this.mesh.updateMatrix()
    ;(this.mesh.material.uniforms.spin.value as Matrix4).makeRotationFromQuaternion(this.turn)
  }

  lit() {
    const u = this.mesh.material.uniforms
    u.lightUp.value.set(...this.light.up)
    u.lightDown.value.set(...this.light.down)
    u.lightSun.value = this.light.sun
  }

  dispose() {
    this.mesh.material.dispose()
    this.trail.dispose()
  }
}

const POINTS = 40

/** 球後面拖的一條殘影 */
export class Trail {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>
  private at: Vector3[] = []
  private age: number[] = []
  private position: BufferAttribute
  private side: BufferAttribute
  private life: BufferAttribute

  constructor(color: Color) {
    const g = new BufferGeometry()
    this.position = new BufferAttribute(new Float32Array(POINTS * 6), 3).setUsage(DynamicDrawUsage)
    this.side = new BufferAttribute(new Float32Array(POINTS * 8), 4).setUsage(DynamicDrawUsage)
    this.life = new BufferAttribute(new Float32Array(POINTS * 2), 1).setUsage(DynamicDrawUsage)
    g.setAttribute('position', this.position)
    g.setAttribute('way', this.side)
    g.setAttribute('life', this.life)
    const index: number[] = []
    for (let i = 0; i < POINTS - 1; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2)
    g.setIndex(index)
    this.mesh = new Mesh(
      g,
      new ShaderMaterial({
        glslVersion: GLSL3,
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        uniforms: { color: { value: color } },
        vertexShader: `in vec4 way; in float life; out float vLife; out float vSide;
void main() {
  vec3 eye = normalize(cameraPosition - position);
  vec3 s = normalize(cross(way.xyz, eye) + 1e-5);
  vLife = life; vSide = way.w;
  vec3 p = position + s * way.w * ${RADIUS.toFixed(2)} * (0.25 + 0.6 * life);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`,
        fragmentShader: `precision highp float; in float vLife; in float vSide; uniform vec3 color; out vec4 c;
void main() { float a = pow(max(vLife, 0.0), 1.6) * (1.0 - vSide * vSide) * 0.55; c = vec4(mix(color, vec3(1.0), 0.35) * 1.25, a); }`,
      }),
    )
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 8
  }

  clear() {
    this.at.length = this.age.length = 0
  }

  /** `speed` 越快殘影越明顯；停下來就慢慢消失 */
  update(at: Vector3 | null, speed: number, now: number) {
    const last = this.at[0]
    if (at && speed > 0.8 && (!last || last.distanceToSquared(at) > 0.0036)) {
      // 跳得太遠（放回原位）：重新開始
      if (last && last.distanceToSquared(at) > 9) this.clear()
      this.at.unshift(at.clone())
      this.age.unshift(now)
      if (this.at.length > POINTS) {
        this.at.pop()
        this.age.pop()
      }
    }
    while (this.age.length && now - this.age[this.age.length - 1] > 0.55) {
      this.at.pop()
      this.age.pop()
    }
    const n = this.at.length
    this.mesh.visible = n > 1
    if (n < 2) return
    const way = new Vector3()
    for (let i = 0; i < POINTS; i++) {
      const k = Math.min(i, n - 1)
      const p = this.at[k]
      way.subVectors(this.at[Math.max(0, k - 1)], this.at[Math.min(n - 1, k + 1)])
      const life = i < n ? Math.max(0, 1 - (now - this.age[k]) / 0.55) * Math.min(1, speed / 5 + 0.35) * (1 - k / POINTS) * Math.min(1, Math.max(0, p.distanceTo(this.at[0]) - RADIUS * 0.8) * 4) : 0
      for (const s of [0, 1]) {
        this.position.setXYZ(i * 2 + s, p.x, p.y, p.z)
        this.side.setXYZW(i * 2 + s, way.x, way.y, way.z, s ? 1 : -1)
        this.life.setX(i * 2 + s, life)
      }
    }
    this.position.needsUpdate = this.side.needsUpdate = this.life.needsUpdate = true
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}

function lookOf(shared: Shared, own: Record<string, IUniform>, cloth = false) {
  const m = makeLook(shared, 'mover', own)
  m.defines.SOLID = ''
  if (cloth) m.defines.CLOTH = ''
  return m
}

const own = () => ({ lightUp: { value: new Vector3(1, 1, 1) }, lightDown: { value: new Vector3(0.4, 0.4, 0.4) }, lightSun: { value: 1 } })

/** 旗子：球靠近就往上升，不擋視線 */
export class Flag {
  readonly group = new Group()
  private lift = 0
  private materials: ShaderMaterial[] = []

  constructor(shared: Shared, props: Props) {
    const a = lookOf(shared, own())
    const b = lookOf(shared, own(), true)
    this.materials.push(a, b)
    const pole = new Mesh(props.pole, a)
    const cloth = new Mesh(props.cloth, b)
    for (const m of [pole, cloth]) {
      m.layers.enable(1)
      m.frustumCulled = false
      this.group.add(m)
    }
  }

  light(l: Light) {
    for (const m of this.materials) {
      m.uniforms.lightUp.value.set(...l.up)
      m.uniforms.lightDown.value.set(...l.down)
      m.uniforms.lightSun.value = l.sun
    }
  }

  /** `near` 最近的球離洞口多遠 */
  update(cup: Vector3, near: number, dt: number) {
    const want = near < 2.6 ? 1.35 : 0
    this.lift += (want - this.lift) * (1 - Math.exp(-dt * 5))
    this.group.position.set(cup.x, cup.y + this.lift, cup.z)
  }

  dispose() {
    for (const m of this.materials) m.dispose()
  }
}

/** 推桿：蓄力時往後拉，放開甩出去 */
export class Putter {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>
  private angle = 0
  private swing = -1
  private from = 0
  private show = 0

  constructor(shared: Shared, props: Props) {
    this.mesh = new Mesh(props.putter, lookOf(shared, own()))
    this.mesh.layers.enable(1)
    this.mesh.frustumCulled = false
    this.mesh.visible = false
    this.mesh.matrixAutoUpdate = false
  }

  hit() {
    this.swing = 0
    this.from = this.angle
  }

  /** `power` 是 null 表示沒有在蓄力；`visible`：現在輪到自己打 */
  update(ball: Vector3, yaw: number, power: number | null, visible: boolean, light: Light, dt: number) {
    if (this.swing >= 0) {
      this.swing += dt / 0.34
      const t = Math.min(1, this.swing)
      // 往前甩過去，再慢慢收回來
      this.angle = this.from + (-0.95 * Math.min(1, this.from + 0.35) - this.from) * (1 - (1 - Math.min(1, t * 2.4)) ** 2)
      if (t >= 1) this.swing = -1
    } else {
      const want = power === null ? 0.07 : 0.09 + power * 1.05
      this.angle += (want - this.angle) * (1 - Math.exp(-dt * (power === null ? 7 : 24)))
    }
    const on = visible || this.swing >= 0
    this.show += ((on ? 1 : 0) - this.show) * (1 - Math.exp(-dt * (on ? 12 : 9)))
    this.mesh.visible = this.show > 0.02
    if (!this.mesh.visible) return
    // 桿頭的面貼著球
    const high = 1.15 + (1 - this.show) * 0.5
    const m = new Matrix4().makeRotationY(yaw)
    m.multiply(new Matrix4().makeTranslation(0, high - RADIUS, RADIUS + 0.012))
    m.multiply(new Matrix4().makeRotationX(-this.angle))
    m.multiply(new Matrix4().makeScale(this.show, this.show, this.show))
    this.mesh.matrix.makeTranslation(ball.x, ball.y, ball.z).multiply(m)
    this.mesh.matrixWorldNeedsUpdate = true
    const u = this.mesh.material.uniforms
    u.lightUp.value.set(...light.up)
    u.lightDown.value.set(...light.down)
    u.lightSun.value = light.sun
  }

  dispose() {
    this.mesh.material.dispose()
  }
}

const DASHES = 26

/** 瞄準的箭頭：貼著地面往前鋪，越大力越長；上一桿的力道畫一條短線 */
export class Arrow {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>
  private position: BufferAttribute
  private data: BufferAttribute

  constructor() {
    const g = new BufferGeometry()
    this.position = new BufferAttribute(new Float32Array((DASHES + 1) * 6), 3).setUsage(DynamicDrawUsage)
    this.data = new BufferAttribute(new Float32Array((DASHES + 1) * 4), 2).setUsage(DynamicDrawUsage)
    g.setAttribute('position', this.position)
    g.setAttribute('uv', this.data)
    const index: number[] = []
    for (let i = 0; i < DASHES; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2)
    g.setIndex(index)
    this.mesh = new Mesh(
      g,
      new ShaderMaterial({
        glslVersion: GLSL3,
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -8,
        uniforms: { color: { value: new Color() }, span: { value: 1 }, last: { value: -1 }, show: { value: 0 } },
        vertexShader: 'out vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
        // vUv.x：離球幾公尺；vUv.y：-1～1 左右
        fragmentShader: `precision highp float; in vec2 vUv; uniform vec3 color; uniform float span; uniform float last; uniform float show; out vec4 c;
void main() {
  float d = vUv.x, s = abs(vUv.y);
  float w = fwidth(d) + 1e-4, ws = fwidth(vUv.y) + 1e-4;
  float head = 0.34;
  float body = (1.0 - smoothstep(span - head - w, span - head, d)) * (1.0 - smoothstep(0.36 - ws, 0.36, s));
  float tip = smoothstep(span - head - w, span - head, d) * (1.0 - smoothstep(-ws, 0.0, s - (span - d) / head));
  float shape = max(body, tip);
  // 外面一圈白邊
  float line = max((1.0 - smoothstep(0.24 - ws, 0.24, s)) * body, smoothstep(span - head + 0.05 - w, span - head + 0.05, d) * (1.0 - smoothstep(-ws, 0.0, s + 0.26 - (span - d) / head)));
  vec3 fill = mix(vec3(1.0), color, line);
  float a = shape * mix(0.62, 0.95, line) * smoothstep(0.0, 0.12, d - 0.13);
  if (last > 0.0) {
    float m = 1.0 - smoothstep(0.028, 0.028 + w, abs(d - last));
    fill = mix(fill, vec3(1.0, 0.72, 0.18), m);
    a = max(a, m * (1.0 - smoothstep(0.92 - ws, 0.92, s)));
  }
  c = vec4(fill * 1.15, a * show);
}`,
      }),
    )
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 7
    this.mesh.visible = false
  }

  /** `ground(x, z, from)` 從 `from` 往下找地面的高度 */
  update(ball: Vector3, yaw: number, power: number | null, last: number | null, visible: boolean, color: Color, ground: (x: number, z: number, y: number) => number, dt: number) {
    const u = this.mesh.material.uniforms
    u.show.value += ((visible ? 1 : 0) - u.show.value) * (1 - Math.exp(-dt * 14))
    this.mesh.visible = u.show.value > 0.02
    if (!this.mesh.visible) return
    const reach = (p: number) => 0.75 + p * 3.6
    const long = reach(power ?? 0)
    u.span.value = long
    u.last.value = power !== null && last !== null ? reach(last) : -1
    u.color.value.copy(color)
    const far = Math.max(long, u.last.value) + 0.12
    const [sx, sz] = [-Math.sin(yaw), -Math.cos(yaw)]
    let y = ball.y - RADIUS
    for (let i = 0; i <= DASHES; i++) {
      const d = (i / DASHES) * far
      const x = ball.x + sx * d
      const z = ball.z + sz * d
      y = ground(x, z, y)
      for (const s of [0, 1]) {
        const k = i * 2 + s
        const side = s ? 1 : -1
        this.position.setXYZ(k, x - sz * side * 0.13, y + 0.018, z + sx * side * 0.13)
        this.data.setXY(k, d, side)
      }
    }
    this.position.needsUpdate = this.data.needsUpdate = true
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
