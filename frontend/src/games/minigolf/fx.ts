// 粒子：雪花、撞擊的粉塵、水花、彩帶、煙囪的煙。全部是同一批面向鏡頭的小方塊，位置在顯示卡上算。
import {
  BufferAttribute, BufferGeometry, Color, GLSL3, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial, Vector3, type IUniform,
} from 'three'
import type { Shared } from './look'
import { COMMON } from './look'

/** 同時最多幾顆：最後一洞的煙火加彩帶，四秒內會噴出三千多顆 */
const COUNT = 3600

export const Look = { Puff: 0, Drop: 1, Paper: 2, Smoke: 3, Star: 4, Ring: 5, Flame: 6, Streak: 7, Spark: 8 } as const

const VERTEX = /* glsl */ `
in vec4 born;
in vec4 speed;
in vec4 style;
in vec4 paint;
uniform float time;
out vec2 vUv;
out vec4 vPaint;
out vec3 vPos;
flat out float vKind;
out float vAge;
void main() {
  float age = (time - born.w) / style.y;
  vAge = age;
  vKind = style.w;
  vPaint = paint;
  vUv = position.xy * 2.0;
  if (age < 0.0 || age > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float t = age * style.y;
  float drag = style.w == 8.0 ? 1.9 : style.w == 2.0 ? 2.2 : style.w == 3.0 ? 0.25 : style.w == 0.0 ? 3.2 : 0.4;
  float k = (1.0 - exp(-drag * t)) / drag;
  vec3 p = born.xyz + speed.xyz * k - vec3(0.0, speed.w * 0.5 * t * t, 0.0);
  if (style.w == 2.0) { p.y = born.y + speed.y * k - speed.w * max(0.0, t - 0.25) * 0.5; p.x += sin(t * 5.0 + style.z * 40.0) * 0.06; }
  float grow = style.w == 3.0 ? 0.35 + age * 2.4 : style.w == 0.0 ? 0.45 + age * 1.1 : style.w == 5.0 ? 0.2 + age * 1.6 : style.w == 6.0 ? 0.65 + age * 0.8 : 1.0;
  float size = style.x * grow;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float a = style.z * 6.283 + (style.w == 3.0 ? t * 0.25 : 0.0);
  vec2 q = position.xy;
  if (style.w == 2.0) {
    // 彩帶：自己翻滾的小紙片
    float s = t * (6.0 + style.z * 8.0) + style.z * 30.0;
    right = vec3(cos(s), 0.0, sin(s));
    up = vec3(sin(s * 0.7) * 0.6, cos(s * 0.7), 0.3);
    q *= vec2(1.0, 0.55);
  } else if (style.w == 1.0) {
    vec3 v = normalize(speed.xyz * exp(-drag * t) - vec3(0.0, speed.w * t, 0.0));
    vec3 e = normalize(cameraPosition - p);
    up = v; right = normalize(cross(v, e)); q *= vec2(0.55, 1.5);
  } else if (style.w == 5.0) {
    right = vec3(1, 0, 0); up = vec3(0, 0, 1);
  } else if (style.w == 8.0) {
    // 煙火的火花：飛得越快拖得越長
    vec3 v = speed.xyz * exp(-drag * t) - vec3(0.0, speed.w * t, 0.0);
    float l = length(v);
    up = v / max(l, 1e-3); right = normalize(cross(up, normalize(cameraPosition - p))); q *= vec2(0.30, clamp(l * 0.55, 0.30, 3.2));
  } else if (style.w == 7.0) {
    // 風：順著飛的方向拉成細細長長的一條
    up = normalize(speed.xyz); right = normalize(cross(up, normalize(cameraPosition - p))); q *= vec2(0.035, 1.0);
  } else q = vec2(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a));
  p += (right * q.x + up * q.y) * size;
  vPos = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`

const FRAGMENT = /* glsl */ `
precision highp float;
in vec2 vUv;
in vec4 vPaint;
in vec3 vPos;
flat in float vKind;
in float vAge;
out vec4 outColor;
${COMMON}
float h(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
void main() {
  float r = length(vUv);
  float a = 0.0;
  vec3 c = vPaint.rgb;
  if (vKind == 0.0 || vKind == 3.0) {
    // 一團一團的：邊緣用雜訊咬掉
    float n = noise(vUv * 2.6 + vPaint.rg * 9.0) * 0.6 + noise(vUv * 6.0) * 0.4;
    a = 1.0 - smoothstep(0.35, 1.0, r + (n - 0.5) * 0.7);
    a *= vKind == 3.0 ? smoothstep(0.0, 0.12, vAge) * (1.0 - vAge) * (1.0 - vAge) : (1.0 - vAge) * (1.0 - vAge);
    c *= 0.82 + 0.3 * smoothstep(-0.6, 0.8, vUv.y + (n - 0.5));
  } else if (vKind == 1.0) {
    a = (1.0 - smoothstep(0.6, 1.0, r)) * (1.0 - vAge * vAge);
    c *= 0.8 + 0.7 * smoothstep(0.1, 0.8, vUv.y - vUv.x * 0.4);
  } else if (vKind == 2.0) {
    a = 1.0 - smoothstep(0.85, 1.0, vAge);
    c *= 0.75 + 0.4 * abs(sin(vAge * 22.0 + vPaint.r * 9.0));
  } else if (vKind == 4.0) {
    float s = 0.012 / (abs(vUv.x * vUv.y) + 0.012);
    float e = 1.0 - smoothstep(0.1, 1.0, r);          // 平方：很亮的閃光才不會看到方塊的邊
    a = s * e * e * sin(vAge * 3.1416);
    c *= 2.2;
  } else if (vKind == 6.0) {
    // 火焰：剛噴出來黃得發亮，越遠越橘、越紅
    float n = noise(vUv * 2.8 + vPaint.rg * 9.0 + vAge * 2.0);
    a = (1.0 - smoothstep(0.2, 1.0, r + (n - 0.5) * 0.7)) * (1.0 - vAge * vAge);
    c = mix(vec3(2.8, 2.0, 0.85), mix(vec3(2.3, 0.72, 0.10), vec3(0.75, 0.13, 0.03), smoothstep(0.35, 0.95, vAge)), smoothstep(0.0, 0.35, vAge + r * 0.22));
  } else if (vKind == 8.0) {
    float s = vUv.x * vUv.x + vUv.y * vUv.y;
    a = (1.0 - smoothstep(0.1, 1.0, s)) * (1.0 - vAge * vAge * vAge);
    // 快熄掉的時候一閃一閃
    a *= 1.0 - smoothstep(0.55, 0.8, vAge) * step(0.5, h(vec2(floor(vAge * 26.0), vPaint.r * 7.0 + vPos.x * 0.01)));
    c = mix(c, vec3(max(max(c.r, c.g), c.b)), 0.75 * (1.0 - smoothstep(0.0, 0.22, vAge)));
  } else if (vKind == 7.0) {
    a = (1.0 - vUv.x * vUv.x) * (1.0 - smoothstep(0.2, 1.0, abs(vUv.y))) * sin(vAge * 3.1416);
  } else {
    a = smoothstep(0.62, 0.78, r) * (1.0 - smoothstep(0.86, 1.0, r)) * (1.0 - vAge);
  }
  a *= vPaint.a;
  if (a < 0.004) discard;
  outColor = vec4(haze(c, vPos), a);
}`

export class Fx {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>
  private born: InstancedBufferAttribute
  private speed: InstancedBufferAttribute
  private style: InstancedBufferAttribute
  private paint: InstancedBufferAttribute
  private next = 0

  constructor(shared: Shared) {
    const g = new InstancedBufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3))
    g.setIndex([0, 1, 2, 0, 2, 3])
    const make = () => new InstancedBufferAttribute(new Float32Array(COUNT * 4), 4)
    this.born = make()
    this.speed = make()
    this.style = make()
    this.paint = make()
    this.born.array.fill(-1000)
    this.style.array.fill(1)
    g.setAttribute('born', this.born)
    g.setAttribute('speed', this.speed)
    g.setAttribute('style', this.style)
    g.setAttribute('paint', this.paint)
    g.instanceCount = COUNT
    this.mesh = new Mesh(g, new ShaderMaterial({ glslVersion: GLSL3, transparent: true, depthWrite: false, side: 2, uniforms: shared as Record<string, IUniform>, vertexShader: VERTEX, fragmentShader: FRAGMENT }))
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 12
  }

  /** 一顆粒子；`fall` 是往下掉多快 */
  add(kind: number, at: Vector3, v: Vector3, size: number, life: number, color: Color, alpha: number, fall: number, now: number) {
    const i = this.next
    this.next = (this.next + 1) % COUNT
    this.born.setXYZW(i, at.x, at.y, at.z, now)
    this.speed.setXYZW(i, v.x, v.y, v.z, fall)
    this.style.setXYZW(i, size, life, Math.random(), kind)
    this.paint.setXYZW(i, color.r, color.g, color.b, alpha)
    for (const a of [this.born, this.speed, this.style, this.paint]) {
      a.addUpdateRange(i * 4, 4)
      a.needsUpdate = true
    }
  }

  /** 往外噴一圈 */
  burst(kind: number, at: Vector3, n: number, o: { up?: number; out?: number; size?: number; life?: number; color: Color | Color[]; alpha?: number; fall?: number; way?: Vector3; spread?: number }, now: number) {
    const v = new Vector3()
    const p = new Vector3()
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2
      const r = Math.sqrt(Math.random()) * (o.out ?? 1)
      v.set(Math.cos(a) * r, (o.up ?? 1) * (0.45 + Math.random() * 0.75), Math.sin(a) * r)
      if (o.way) v.addScaledVector(o.way, 0.5 + Math.random() * 0.6)
      const s = o.spread ?? 0.04
      p.set(at.x + (Math.random() - 0.5) * s, at.y + (Math.random() - 0.5) * s, at.z + (Math.random() - 0.5) * s)
      const c = Array.isArray(o.color) ? o.color[i % o.color.length] : o.color
      this.add(kind, p, v, (o.size ?? 0.1) * (0.65 + Math.random() * 0.7), (o.life ?? 0.6) * (0.7 + Math.random() * 0.6), c, o.alpha ?? 1, o.fall ?? 9, now)
    }
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}

const FLAKES = 2600

/** 飄在空中的東西（雪、灰塵、螢火蟲）：一個跟著鏡頭的方盒子，飄出去從另一邊回來 */
export class Air {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>

  constructor(shared: Shared, kind: 'snow' | 'embers' | 'dust', many = 1) {
    const g = new InstancedBufferGeometry()
    const quad = new BufferGeometry()
    quad.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3))
    g.setAttribute('position', quad.getAttribute('position'))
    g.setIndex([0, 1, 2, 0, 2, 3])
    const seed = new Float32Array(FLAKES * 4)
    for (let i = 0; i < seed.length; i++) seed[i] = Math.random()
    g.setAttribute('seed', new InstancedBufferAttribute(seed, 4))
    g.instanceCount = Math.round(FLAKES * many * (kind === 'snow' ? 1 : 0.16))
    const S = {
      snow: { size: 0.022, fall: 0.75, sway: 0.5, color: new Vector3(0.95, 0.98, 1.05), alpha: 0.85, glow: 0 },
      embers: { size: 0.028, fall: -0.1, sway: 0.9, color: new Vector3(1.6, 0.85, 0.3), alpha: 0.9, glow: 1 },
      dust: { size: 0.014, fall: 0.03, sway: 0.4, color: new Vector3(1.0, 0.92, 0.78), alpha: 0.35, glow: 0 },
    }[kind]
    this.mesh = new Mesh(
      g,
      new ShaderMaterial({
        glslVersion: GLSL3,
        transparent: true,
        depthWrite: false,
        uniforms: {
          ...shared,
          size: { value: S.size }, fall: { value: S.fall }, sway: { value: S.sway }, paint: { value: S.color }, alpha: { value: S.alpha }, glow: { value: S.glow },
        } as Record<string, IUniform>,
        vertexShader: `in vec4 seed; uniform float time; uniform float size; uniform float fall; uniform float sway; uniform float glow; uniform vec2 wind;
out vec2 vUv; out float vA;
void main() {
  const vec3 box = vec3(26.0, 13.0, 26.0);
  vec3 p = seed.xyz * box;
  float s = 0.6 + seed.w * 0.8;
  p.y -= time * fall * s;
  p.xz += wind * time * 0.55 * s + vec2(sin(time * 0.8 * s + seed.x * 40.0), cos(time * 0.7 * s + seed.z * 40.0)) * sway * 0.5;
  vec3 low = cameraPosition - box * vec3(0.5, 0.42, 0.5);
  p = low + mod(p - low, box);
  vec4 v = viewMatrix * vec4(p, 1.0);
  float far = -v.z;
  vA = smoothstep(0.25, 1.2, far) * (1.0 - smoothstep(8.0, 13.0, length(p - cameraPosition)));
  vA *= mix(1.0, 0.35 + 0.65 * sin(time * (1.0 + seed.w * 2.0) + seed.y * 50.0), glow);
  vUv = position.xy * 2.0;
  v.xy += position.xy * size * (0.7 + seed.w * 0.9);
  gl_Position = projectionMatrix * v;
}`,
        fragmentShader: `precision highp float; in vec2 vUv; in float vA; uniform vec3 paint; uniform float alpha; out vec4 c;
void main() { float r = length(vUv); float a = (1.0 - smoothstep(0.25, 1.0, r)) * vA * alpha; if (a < 0.01) discard; c = vec4(paint, a); }`,
      }),
    )
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 11
  }

  dispose() {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
  }
}
