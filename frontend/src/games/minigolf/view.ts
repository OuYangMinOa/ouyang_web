// 把一張地圖畫出來：場景、天空、影子、反射、後製。遊戲的規則和操作在 `game.ts`。
import {
  BackSide, BufferAttribute, BufferGeometry, Color, CubeCamera, DepthTexture, DoubleSide, GLSL3, Group, HalfFloatType, InstancedBufferAttribute, InstancedBufferGeometry, LinearMipmapLinearFilter, Mesh, MeshBasicMaterial,
  NearestFilter, OrthographicCamera, PerspectiveCamera, Scene, ShaderMaterial, SphereGeometry, Vector2, Vector3, Vector4, WebGLCubeRenderTarget, WebGLRenderer, WebGLRenderTarget,
  type IUniform, type Texture,
} from 'three'
import { loadSkin, loadWorld, type Light, type Mark, type World, type WorldHead } from './assets'
import { Air } from './fx'
import { hasIsles, Lagoon, Tears } from './isles'
import { makeLook, shared, type Extra, type Kind, type Shared } from './look'
import { moodOf, type Mood } from './moods'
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
/** 0 是白天；1 是晚上：有星星和月亮 */
uniform float night;
/** 極光多亮；veil 是切成幾片 */
uniform float veils;
uniform int veil;
/** 月亮多大（半徑幾弧度），0 沒有 */
uniform float moon;
/** 天上那個大東西在哪個方向。ORB 是哪一種：0 沒有、1 地球、2 黑洞；有的話就是在太空，沒有空氣，星星一直到腳底下。
    三種天空分開編譯，不然每張地圖一開始都要等地球和黑洞編完 */
uniform vec3 orbWay;
/** 立體雜訊疊幾層。寫死的話編譯器會每一層都展開，編譯要多花一倍以上的時間 */
uniform int octaves;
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

#if ORB > 0
float hash3(vec3 p) { p = fract(p * vec3(0.1031, 0.1130, 0.1377)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
float noise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec2 e = vec2(0.0, 1.0);
  return mix(mix(mix(hash3(i), hash3(i + e.yxx), f.x), mix(hash3(i + e.xyx), hash3(i + e.yyx), f.x), f.y),
             mix(mix(hash3(i + e.xxy), hash3(i + e.yxy), f.x), mix(hash3(i + e.xyy), hash3(i + e.yyy), f.x), f.y), f.z);
}
float fbm3(vec3 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < octaves; i++) { s += a * noise3(p); p = p * 2.03 + 7.1; a *= 0.5; }
  return s;
}

/** 太空裡的銀河：一條亮帶中間夾著暗的塵埃，加上一層更細的星星；黑洞那邊還有一點彩色的星雲 */
vec3 galaxy(vec3 d) {
  vec3 way = normalize(vec3(0.42, 0.55, -0.72));
  float off = dot(d, way);
  float wool = fbm3(d * 3.2 + 4.0);
  float band = exp(-pow((off + (wool - 0.5) * 0.35) * 3.1, 2.0));
  float dust = smoothstep(0.42, 0.66, fbm3(d * 5.5 + 11.0)) * exp(-off * off * 30.0);
  vec3 c = mix(vec3(0.16, 0.19, 0.30), vec3(0.34, 0.25, 0.20), smoothstep(0.35, 0.75, wool)) * band * (0.25 + wool) * (ORB == 2 ? 0.42 : 0.20) * (1.0 - 0.85 * dust);
#if ORB == 2
  float a = fbm3(d * 1.7 + 21.0), b = fbm3(d * 2.6 + 40.0 + a);
  c += vec3(0.30, 0.07, 0.36) * pow(smoothstep(0.42, 0.86, a), 1.5) * 0.40 + vec3(0.03, 0.17, 0.26) * pow(smoothstep(0.44, 0.84, b), 1.5) * 0.42;
#endif
  vec3 q = d * 290.0;
  vec3 cell = floor(q);
  float r = hash3(cell);
  c += step(0.978 - 0.03 * band, r) * (1.0 - smoothstep(0.0, 0.42, length(q - cell - 0.5))) * mix(vec3(0.7, 0.8, 1.1), vec3(1.1, 0.9, 0.75), fract(r * 77.0)) * (0.20 + 0.75 * fract(r * 311.0));
  return c;
}
#else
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
#endif

/** 星星、銀河 */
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
#if ORB > 0
  return c + galaxy(d);
#else
  return c * smoothstep(0.0, 0.2, d.y);
#endif
}

#if ORB == 1
/** 地球：陸地、海、雲、一圈薄薄的大氣。a 是蓋住後面多少（顏色已經乘過了） */
vec4 orb(inout vec3 d) {
  const float size = 0.165;
  if (dot(d, orbWay) < 0.9) return vec4(0.0);
  vec3 x = normalize(cross(vec3(0.0, 1.0, 0.0), orbWay)), y = cross(orbWay, x);
  vec2 q = vec2(dot(d, x), dot(d, y)) / size;
  float r = length(q);
  vec3 side = normalize(q.x * x + q.y * y + 1e-5);
  float day = smoothstep(-0.55, 0.9, dot(side, sunWay));
  vec3 air = vec3(0.22, 0.50, 1.0) * day;
  vec3 halo = air * (exp(min(1.0 - r, 0.0) * 34.0) * 0.9 + exp(min(1.0 - r, 0.0) * 9.0) * 0.10);
  if (r >= 1.0) return vec4(halo, 0.0);
  float z = sqrt(1.0 - r * r);
  vec3 n = q.x * x + q.y * y - z * orbWay;
  float lit = smoothstep(-0.12, 0.5, dot(n, sunWay));
  // 慢慢轉；地軸歪一點
  float a = 1.1 + time * 0.006;
  vec3 g = vec3(q.x, q.y * 0.92 - z * 0.39, z * 0.92 + q.y * 0.39);
  g = vec3(g.x * cos(a) + g.z * sin(a), g.y, g.z * cos(a) - g.x * sin(a));
  float high = fbm3(g * 1.9 + 3.1);
  float land = smoothstep(0.505, 0.535, high);
  float dry = smoothstep(0.38, 0.62, fbm3(g * 3.1 + 9.0) + 0.20 * (1.0 - abs(g.y) * 2.2));
  vec3 ground = mix(vec3(0.05, 0.16, 0.045), vec3(0.40, 0.29, 0.15), dry);
  ground = mix(ground, vec3(0.75, 0.80, 0.84), smoothstep(0.76, 0.88, abs(g.y) + 0.12 * (high - 0.5)));
  vec3 sea = mix(vec3(0.010, 0.045, 0.16), vec3(0.02, 0.16, 0.30), smoothstep(0.44, 0.52, high));
  vec3 c = mix(sea, ground, land);
  c += (1.0 - land) * vec3(1.0, 0.92, 0.75) * pow(max(dot(reflect(d, n), sunWay), 0.0), 26.0) * 0.55;
  vec3 w = g * vec3(2.3, 3.6, 2.3) + time * 0.002;
  float wool = smoothstep(0.47, 0.74, fbm3(w + 1.6 * fbm3(w * 0.7 + 5.0)));
  c = mix(c, vec3(0.92, 0.95, 1.0), wool * 0.92);
  c = c * lit * 1.55 + vec3(0.003, 0.005, 0.010);
  c += air * pow(1.0 - z, 2.4) * 0.95 + vec3(0.10, 0.22, 0.5) * lit * (1.0 - z) * 0.35;
  float solid = 1.0 - smoothstep(0.985, 1.0, r);
  return vec4(mix(halo, c, solid), solid);
}
#elif ORB == 2
/** 黑洞：光走過旁邊會被拉彎，盤子的背面也就看得到，像一圈拱在上面。d 出來的時候是光原本的方向 */
vec4 orb(inout vec3 d) {
  const float away = 24.0, inner = 2.7, outer = 10.5;
  float m = dot(d, orbWay);
  if (m < 0.80) return vec4(0.0);
  // 盤子歪一點，看得到一整圈
  vec3 x = normalize(cross(vec3(0.0, 1.0, 0.0), orbWay)), y = cross(orbWay, x);
  vec3 up = normalize(y * 0.972 - orbWay * 0.235 + x * 0.16);
  vec3 u = normalize(cross(up, orbWay)), v = cross(up, u);
  // 從離黑洞 13 倍遠的地方開始算，前面是直的
  vec3 p = -orbWay * away;
  float near = m * away, miss = sqrt(max(away * away - near * near, 0.0));
  if (miss > 13.0) return vec4(0.0);
  p += d * (near - sqrt(169.0 - miss * miss));
  vec3 old = d;
  vec3 turn = cross(p, d);
  float bend = dot(turn, turn);
  vec4 sum = vec4(0.0);
  float side = dot(p, up);
  p += d * hash(gl_FragCoord.xy * 0.71) * 0.05;
  for (int i = 0; i < 96; i++) {
    float r = length(p);
    if (r < 1.0) { sum.a = 1.0; break; }
    if (r > 13.6 && dot(p, d) > 0.0) break;
    float h = clamp(r * 0.13, 0.07, 0.75);
    d = normalize(d - 1.5 * bend * p / (r * r * r * r * r) * h);
    vec3 q = p + d * h;
    float now = dot(q, up);
    if (now * side < 0.0) {
      vec3 at = mix(p, q, side / (side - now));
      float ring = length(at);
      if (ring > inner && ring < outer) {
        float k = (ring - inner) / (outer - inner);
        // 越裡面轉越快：花紋順著轉的方向拉長
        float a = atan(dot(at, v), dot(at, u));
        float spin = time * 1.7 / pow(ring, 1.5) * 6.0;
        vec2 w = vec2(cos(a - spin), sin(a - spin)) * 2.2;
        float grain = 0.45 + 0.9 * noise(vec2(ring * 3.4, 3.0) + w) * noise(vec2(ring * 9.0, 1.0) + w * 1.6) * 1.9;
        // 朝我們轉過來的那一邊比較亮、比較白
        vec3 go = normalize(cross(up, at));
        float beam = pow(1.0 / (1.0 + 0.62 * dot(go, d) / sqrt(ring * 0.5)), 3.0);
        float heat = pow(1.0 - k, 2.1) * beam * grain;
        vec3 tone = mix(vec3(1.0, 0.24, 0.05), vec3(1.0, 0.66, 0.30), smoothstep(0.08, 0.55, heat));
        tone = mix(tone, vec3(1.0, 0.93, 0.82), smoothstep(0.5, 1.5, heat));
        float thick = smoothstep(0.0, 0.05, k) * (1.0 - smoothstep(0.35, 1.0, k)) * clamp(0.35 + grain * 0.55, 0.0, 0.96);
        sum.rgb += (1.0 - sum.a) * tone * heat * 2.1 * thick;
        sum.a += (1.0 - sum.a) * thick * 0.82;
      }
    }
    side = now;
    p = q;
    if (sum.a > 0.99) break;
  }
  // 圓錐邊緣慢慢變回直的，星星才不會斷一圈
  d = normalize(mix(d, old, smoothstep(9.0, 13.0, miss)));
  sum.rgb += vec3(1.0, 0.42, 0.14) * exp(-miss * 0.36) * 0.16 * (1.0 - sum.a);
  return sum;
}
#endif

void main() {
  vec3 d = normalize(vWay);
  float h = max(d.y, 0.0);
  float s = max(dot(d, sunWay), 0.0);
  vec3 c = mix(horizon, zenith, 1.0 - exp(-h * 3.4));
  c = mix(c, toward, pow(s, 5.0) * 0.55 * (1.0 - h * 0.7));
#if ORB > 0
  vec4 big = orb(d);
  s = max(dot(d, sunWay), 0.0);
  c += dark(d) * night;
  // 沒有空氣，太陽就是一個很亮的小圓盤
  c += sunColor * (smoothstep(0.99955, 0.9997, s) * 16.0 + pow(s, 700.0) * 1.1 + pow(s, 60.0) * 0.05);
  outColor = vec4(c * (1.0 - big.a) + big.rgb, 1.0);
#else
  if (night > 0.0) {
    vec3 glow = veils > 0.0 ? curtains(d) * veils : vec3(0.0);
    c += dark(d) * night * (1.0 - smoothstep(0.1, 1.2, glow.g)) + glow;
    if (moon > 0.0) {
      // 月亮：圓圓的一面，有幾塊暗的
      vec3 a = normalize(cross(sunWay, vec3(0.0, 1.0, 0.0)));
      vec2 q = vec2(dot(d, a), dot(d, cross(a, sunWay))) / moon;
      float disc = (1.0 - smoothstep(0.94, 1.03, length(q))) * step(0.0, dot(d, sunWay));
      float spots = smoothstep(0.42, 0.72, fbm(q * 1.5 + 4.0));
      c = mix(c, vec3(1.9, 1.95, 1.85) * (1.0 - 0.34 * spots) * (1.0 - 0.22 * dot(q, q)), disc);
      c += vec3(0.30, 0.42, 0.62) * (pow(s, 13.0 / moon) * 0.55 + pow(s, 26.0) * 0.12);
    }
  }
  if (cloud > 0.0 && d.y > 0.02) {
    vec2 q = d.xz / (d.y + 0.16) * 1.15 + time * 0.003;
    float n = fbm(q + fbm(q * 1.7) * 0.55);
    float m = smoothstep(1.02 - cloud, 1.24 - cloud * 0.72, n) * smoothstep(0.02, 0.2, d.y);
    float lit = smoothstep(0.25, 0.9, fbm(q + sunWay.xz * 0.16) * 0.7 + 0.35);
    vec3 cc = mix(mix(horizon, zenith, 0.35) * 0.92, toward * 1.06 + 0.12 * (1.0 - night), 1.0 - lit * 0.62);
    // 晚上的雲：靠近月亮的地方透光、鑲一圈銀邊
    cc += night * vec3(0.55, 0.62, 0.80) * pow(s, 9.0) * (0.10 + 0.75 * m * (1.0 - m) * 2.0);
    c = mix(c, cc, m * mix(0.92, 0.80, night));
  }
  if (night <= 0.0) c += sunColor * (pow(s, 900.0) * 9.0 + pow(s, 60.0) * 0.10);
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
#endif
}`

/** 天空的著色器是哪一種（`SKY` 的 ORB） */
const orbOf = (mood: Mood) => (mood.orb ? { earth: 1, hole: 2 }[mood.orb.kind] : 0)

/** 會擺動的機關：旗子、披風、魚 */
const LOOSE: Mark['kind'][] = ['flap', 'swim']

/** 只拿來編譯著色器、不會畫的面。three 會看有沒有這兩個屬性，少了就編成另一支 */
const BLANK = new BufferGeometry()
for (const k of ['position', 'normal']) BLANK.setAttribute(k, new BufferAttribute(new Float32Array(9), 3))

/** 背景編譯著色器最多等幾毫秒：等不到就直接畫 */
const PATIENCE = 6000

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
  /** 只拍天空的那一份反射：遠處的海用，一張地圖拍一次 */
  private heaven = new CubeCamera(1, 500, new WebGLCubeRenderTarget(64, { type: HalfFloatType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter }))
  private heavenOf: World | null = null
  private sunCamera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 80)
  private shadowTarget!: WebGLRenderTarget
  private air: Air | null = null
  /** 跳島才有的水：看得到底的潟湖、會亮的藍眼淚 */
  lagoon: Lagoon | null = null
  tears: Tears | null = null
  /** 現在的畫面多大（CSS 像素） */
  private box = { w: 1, h: 1, dpr: 1 }
  mood = moodOf('')
  private depthOnly = new MeshBasicMaterial({ colorWrite: false, side: DoubleSide })
  private sky: Mesh<SphereGeometry, ShaderMaterial>
  private still = new Group()
  /** 編譯好的著色器一種留一份，換地圖的時候才不會被收掉、又重編一次 */
  private kept = new Map<string, Mesh<BufferGeometry, ShaderMaterial>>()
  private frame = 0
  /** 第幾次換地圖：下載到一半又換別張，前一次的就不要了 */
  private turn = 0
  private gone = false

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
        defines: { ORB: 0 },
        uniforms: {
          sunWay: u.sunWay, sunColor: u.sunColor, time: u.time, zenith: { value: new Color() }, horizon: { value: new Color() }, toward: { value: new Color() }, cloud: { value: 0 },
          far: { value: null }, hasFar: { value: 0 }, night: { value: 0 }, veils: { value: 0 }, veil: { value: LEVELS[quality].veil }, moon: { value: 0 }, orbWay: { value: new Vector3(0, 1, 0) }, octaves: { value: 5 },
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
    if (this.lagoon) {
      this.scene.remove(this.lagoon.mesh)
      this.lagoon.dispose()
      this.lagoon = null
    }
    this.tears = null
    this.uniforms.sparkArea.value.w = 0
    this.world = this.heavenOf = null
  }

  /** 先在背景把這張地圖要用的著色器編譯好：等到要畫了才編，整個畫面會停住（跳島要三秒多）。`playing`：正在打別的洞 */
  async warm(name: WorldId, head: WorldHead, playing = false) {
    // Firefox 不能在背景編，球滾到一半會卡住：等換場景的時候再編
    const quiet = this.renderer.extensions.has('KHR_parallel_shader_compile')
    // 後半場是打到一半才下載好的，這時候可能已經離開了
    if (this.gone || (playing && !quiet)) return
    const isles: Extra[] = hasIsles(head.marks) ? ['ISLES'] : []
    const want: [Kind, Extra[]][] = [['mapped', isles], ['dotted', isles], ['mover', isles]]
    if (head.trees.length > 0) want.push(['tree', isles])
    if (head.holes.some((h) => h.crop)) want.push(['tree', ['CROP']])
    if (head.marks.some((m) => LOOSE.includes(m.kind))) want.push(['mover', [...isles, 'FLAP']])
    const batch = new Group()
    const add = (key: string, make: () => ShaderMaterial) => {
      const it = this.kept.get(key) ?? new Mesh(BLANK, make())
      this.kept.set(key, it)
      batch.add(it)
    }
    for (const [kind, extra] of want) add([kind, ...extra].join(), () => makeLook(this.uniforms, kind, {}, extra))
    const orb = orbOf(moodOf(name))
    add(`sky${orb}`, () => {
      const m = this.sky.material.clone()
      m.defines.ORB = orb
      return m
    })
    // 著色器跟著畫到哪裡走：要跟 `render` 畫場景的時候一樣
    this.renderer.setRenderTarget(this.post.scene)
    const done = quiet ? this.renderer.compileAsync(batch, this.camera, this.scene) : this.renderer.compile(batch, this.camera, this.scene)
    this.renderer.setRenderTarget(null)
    await Promise.race([done, new Promise((ok) => setTimeout(ok, PATIENCE))])
  }

  /** 換地圖。下載到一半又換了一次就放棄，回傳 false */
  async load(name: WorldId): Promise<boolean> {
    const turn = ++this.turn
    const world = await loadWorld(name)
    const [skin] = turn === this.turn ? await Promise.all([loadSkin(this.renderer, world.head.layers), this.warm(name, world.head)]) : [null]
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
    s.veils.value = mood.veils ?? 0
    s.moon.value = mood.moon ?? 0
    if (mood.orb) s.orbWay.value.set(...mood.orb.way).normalize()
    const orb = orbOf(mood)
    if (this.sky.material.defines.ORB !== orb) {
      this.sky.material.defines.ORB = orb
      this.sky.material.needsUpdate = true
    }
    this.post.grade(mood.grade)

    const { marks } = head
    const extra: Extra[] = hasIsles(marks) ? ['ISLES'] : []
    const look = makeLook(u, 'mapped', {}, extra)
    const dots = makeLook(u, 'dotted', {}, extra)
    for (const g of world.mapped) this.still.add(new Mesh(g, look))
    for (const g of world.dotted) this.still.add(new Mesh(g, dots))
    const plant = (more: Extra[]) => makeLook(u, 'tree', { lightUp: { value: new Vector3() }, lightDown: { value: new Vector3() }, lightSun: { value: 1 } }, more)
    const tree = plant(extra)
    const rice = head.holes.some((h) => h.crop) ? plant(['CROP']) : null
    for (const t of world.trees) {
      const cut = rice !== null && t.name.startsWith('crop')
      if (cut) t.geometry.setAttribute('cut', new InstancedBufferAttribute(new Float32Array(t.places), 1))
      const g = new InstancedBufferGeometry()
      g.index = t.geometry.index
      for (const [k, a] of Object.entries(t.geometry.attributes)) g.setAttribute(k, a)
      g.instanceCount = t.places
      const m = new Mesh(g, cut ? rice : tree)
      // 稻子很多，看不到那塊田的時候整批不用畫
      if (cut) g.boundingSphere = t.around
      else m.frustumCulled = false
      this.still.add(m)
    }
    for (const m of world.movers) {
      const light: Light = { up: [1, 1, 1], down: [0.5, 0.5, 0.5], sun: 1 }
      world.probe(new Vector3(...m.light), light)
      const own: Record<string, IUniform> = { lightUp: { value: new Vector3(...light.up) }, lightDown: { value: new Vector3(...light.down) }, lightSun: { value: light.sun } }
      const loose = marks.find((k) => LOOSE.includes(k.kind) && k.hole === m.hole && k.mover === m.index)
      if (loose) {
        // 旗子往旁邊擺；魚的頭朝 -z，尾巴左右擺
        const fish = loose.kind === 'swim'
        own.flap = { value: fish ? new Vector4(1, 0, 0, 0.055) : new Vector4(...(loose.face ?? [0, 0, 1]), loose.size ?? 0.1) }
        own.beat = { value: fish ? new Vector2(9, 3) : new Vector2(7, 5.5) }
      }
      const mesh = new Mesh(m.geometry, makeLook(u, 'mover', own, loose ? [...extra, 'FLAP'] : extra))
      mesh.matrixAutoUpdate = false
      mesh.userData = { hole: m.hole, index: m.index }
      mesh.layers.enable(1)
      this.movers.add(mesh)
    }
    for (const o of this.still.children) o.matrixAutoUpdate = false
    const pool = marks.find((m) => m.kind === 'lagoon')
    if (pool) {
      this.lagoon = new Lagoon(u, pool)
      this.scene.add(this.lagoon.mesh)
    }
    const cave = marks.find((m) => m.kind === 'tears')
    if (cave) this.tears = new Tears(u, cave, marks.find((m) => m.kind === 'glow'))
    if (mood.air !== 'none') {
      this.air = new Air(u, mood.air, LEVELS[this.quality].air)
      this.scene.add(this.air.mesh)
    }
    return true
  }

  /** 站在 `at` 拍一圈周圍當作反射（冰面、玻璃、球）；`size` 是周圍大概多大 */
  capture(at: Vector3, size = 14) {
    this.lookUp()
    const keep = this.uniforms.focus.value.w
    this.uniforms.focus.value.w = 0
    this.uniforms.around.value = null
    this.cube ??= new CubeCamera(0.1, 500, this.cubeTarget)
    this.cube.position.copy(at)
    this.movers.visible = false
    this.actors.visible = false
    if (this.air) this.air.mesh.visible = false
    if (this.lagoon) this.lagoon.mesh.visible = false
    this.cube.update(this.renderer, this.scene)
    this.movers.visible = this.actors.visible = true
    if (this.air) this.air.mesh.visible = true
    if (this.lagoon) this.lagoon.mesh.visible = true
    this.uniforms.around.value = this.cubeTarget.texture
    this.uniforms.aroundAt.value.set(at.x, at.y, at.z, size)
    this.uniforms.focus.value.w = keep
  }

  /** 有海的地圖：換地圖以後拍一次天空 */
  private lookUp() {
    if (!this.world || this.heavenOf === this.world) return
    this.heavenOf = this.world
    const { open, heaven } = this.uniforms
    open.value = this.mood.sea === undefined ? 0 : 1
    if (!open.value) return
    const shown = this.scene.children.filter((o) => o !== this.sky && o.visible)
    for (const o of shown) o.visible = false
    heaven.value = null
    this.heaven.update(this.renderer, this.scene)
    for (const o of shown) o.visible = true
    heaven.value = this.heaven.renderTarget.texture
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
    this.gone = true
    this.turn++
    this.air = null
    this.scene.traverse((o) => {
      if (!(o instanceof Mesh)) return
      o.geometry.dispose()
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose()
    })
    for (const m of this.kept.values()) m.material.dispose()
    for (const u of [this.uniforms.skin, this.uniforms.bump, this.uniforms.lightMap, this.uniforms.sunMap]) (u.value as Texture | null)?.dispose()
    this.cubeTarget.dispose()
    this.heaven.renderTarget.dispose()
    this.shadowTarget.dispose()
    this.post.dispose()
    this.renderer.dispose()
  }
}
