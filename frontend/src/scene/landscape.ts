// 首頁風景的山、霧、城市燈光和芒草，用 WebGL2 直接畫（不用 three.js）。同一片地形有五種畫法（Medium），看風格選。
// 天空、太陽、月亮、星星和名字是後面的 DOM（Vista.tsx），這張畫布在山以上的地方是透明的，名字才會站在山的後面。
//
// 一次畫三樣：
// 1. 一個蓋滿畫布的四邊形：著色器照稜線一層一層疊山，用起伏圖打光，再加霧，最前面是頁面底色的山坡
// 2. 城市的燈：一盞一個點
// 3. 芒草：一根一條細長的三角形帶，在頂點著色器裡隨風擺
import { BANDS, LIGHTS, RELIEF_RANGE, TOWER_AT, type Frame } from './frame'
import type { Mood, Rgb } from './mood'
import reliefUrl from './relief.webp'

/** 畫法：wash 水墨渲染、crayon 蠟筆排線加筆的輪廓、cutout 平塗的剪紙（白邊黑框）、cobalt 青花（勾線、分水）、
 *  silk 絹本淡彩（一層一層的剪影，往下化進光裡） */
export type Medium = 'wash' | 'crayon' | 'cutout' | 'cobalt' | 'silk'
const MEDIUM_IDS: Record<Medium, number> = { wash: 0, crayon: 1, cutout: 2, cobalt: 3, silk: 4 }

export type View = {
  frame: Frame
  mood: Mood
  /** 光從哪裡來（畫面上的 px），夜裡是月亮 */
  source: { x: number; y: number }
  /** 山被照得多亮：白天 1、月光弱一點 */
  power: number
  /** 頁面的底色：最前面的山坡和芒草 */
  paper: Rgb
  /** 芒花的顏色 */
  plume: Rgb
  /** 霧有多濃，1 是平常 */
  fog: number
  medium: Medium
  /** 輪廓線的顏色（水墨用不到） */
  outline: Rgb
}

/** 最前面的山坡：中間低、兩邊高一點，好讓中間看得到城市。JS 和著色器用同一條式子 */
const HILL = /* glsl */ `
float hill(float x) {
  float t = x / size.x;
  float rise = 0.052 + 0.05 * pow(abs(t - 0.56) * 2.0, 2.0) + 0.008 * sin(t * 9.0 + 0.6) + 0.004 * sin(t * 23.0);
  return size.y * (1.0 - rise);
}`

const QUAD_VERTEX = /* glsl */ `#version 300 es
in vec2 corner;
uniform vec2 size;
out vec2 px;
void main() {
  px = corner * size;
  gl_Position = vec4(corner.x * 2.0 - 1.0, 1.0 - corner.y * 2.0, 0.0, 1.0);
}`

const QUAD_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
#define BANDS ${BANDS.length}
in vec2 px;
out vec4 color;
uniform vec2 size;
uniform float dpr;
uniform float time;
/** 方位範圍的左緣、每 px 走多少、地平線、每單位高度幾 px */
uniform vec4 view;
uniform vec2 ranges[BANDS];
uniform sampler2D ridges;
uniform sampler2D relief;
uniform sampler2D noise;
uniform vec3 haze;
uniform vec3 rock;
uniform vec3 light;
uniform vec3 mist;
uniform vec3 low;
uniform vec3 paper;
/** 光源的位置（px）和強度 */
uniform vec3 source;
uniform float city;
uniform float fog;
/** 畫法，見 MEDIUM_IDS */
uniform int medium;
uniform vec3 outline;
/** 台北 101：在哪裡、底、頂 */
uniform vec3 tower;
${HILL}

float ridge(int i, float u) {
  float v = texture(ridges, vec2(u * (1023.0 / 1024.0) + 0.5 / 1024.0, (float(i) + 0.5) / float(BANDS))).r;
  return ranges[i].x + (ranges[i].y - ranges[i].x) * v;
}

/** 起伏圖三張上下疊：0 左右的坡度、1 前後的坡度、2 水面 */
float terrain(float part, float u, float v) {
  return texture(relief, vec2(u, (part + clamp(v, 0.004, 0.996)) / 3.0)).r;
}

/** 台北 101 的輪廓：一節一節往外張的塔身，上面一根塔尖 */
float skyscraper(float u, float r) {
  float t = (r - tower.y) / (tower.z - tower.y);
  if (t < 0.0 || t > 1.0) return 0.0;
  float body = t < 0.22 ? mix(1.0, 0.78, t / 0.22) : 0.72 + 0.26 * fract((t - 0.22) / 0.075);
  float half_ = t < 0.82 ? body : t < 0.88 ? 0.42 : 0.12;
  float wide = max(2.2, view.w * 0.055) * half_;
  float away = abs(u - tower.x) / view.y;
  return 1.0 - smoothstep(wide - 0.5, wide + 0.5, away);
}

void main() {
  float u = view.x + px.x * view.y;
  float r = (view.z - px.y) / view.w;
  float soft = 0.75 / (view.w * dpr);

  // 兩層慢慢飄的霧，一層往左、一層往右
  float driftA = texture(noise, vec2(px.x * 0.00055 + time * 0.0016, px.y * 0.0022)).r;
  float driftB = texture(noise, vec2(px.x * 0.0013 - time * 0.0023, px.y * 0.0052 + 0.37)).r;
  float drift = driftA * 0.62 + driftB * 0.38;

  float v = (${RELIEF_RANGE.top.toFixed(2)} - r) / ${(RELIEF_RANGE.top - RELIEF_RANGE.bottom).toFixed(2)};
  float across = terrain(0.0, u, v) * 2.0 - 1.0;
  float along = terrain(1.0, u, v) * 2.0 - 1.0;
  float water = terrain(2.0, u, v);

  // 光從太陽那一邊斜斜打過來；正午太陽在正前方，還是從側邊給一點光，山才有立體感
  vec2 toward = (source.xy - px) / size.x;
  vec3 beam = normalize(vec3(toward.x * 2.6 + 0.3 * tanh(toward.x * 5.0), 0.55 + max(0.0, toward.y), 0.5));
  vec3 normal = normalize(vec3(-across * 1.5, 0.62, along * 1.1));
  float lit = max(0.0, dot(normal, beam));

  float near = length((source.xy - px) * vec2(1.0, 1.25)) / size.x;
  float halo = exp(-near * 4.6) * source.z;

  vec3 sum = vec3(0.0);
  float alpha = 0.0;
  for (int i = BANDS - 1; i >= 0; i--) {
    float depth = ridge(i, u) - r;
    float cover = smoothstep(-soft, soft, depth);
    if (cover <= 0.0) continue;
    float away = float(i) / float(BANDS - 1);

    vec3 ink = mix(rock, haze, pow(away, 0.7));
    if (medium == 1) {
      // 蠟筆：一筆一筆斜斜地塗，迎光面的筆觸稀、背光面密
      float stroke = sin((px.x * 0.75 + px.y * 1.25) * 0.85 + driftB * 9.0 + float(i) * 1.7);
      float wax = texture(noise, px * 0.031 + float(i) * 0.21).r;
      ink *= 0.94 + 0.2 * smoothstep(-0.3, 0.8, stroke + (lit - 0.55) * 3.2) + (wax - 0.5) * 0.22;
    } else if (medium == 3) {
      // 青花：料水分成四階，一階一階平塗
      float shade = floor(clamp(lit * 1.12, 0.0, 0.999) * 4.0) / 3.0;
      ink *= mix(0.74, 1.24, shade);
    } else if (medium == 0) {
      // 水墨：起伏只給一點明暗，像墨裡的皴；越遠越淡
      ink *= 1.0 + (lit - 0.62) * mix(0.95, 0.5, away);
      ink += light * pow(lit, 2.4) * 0.13 * source.z;
      // 山頭的墨最重，往下化開
      ink *= mix(0.84, 1.0, smoothstep(0.0, 0.7, depth));
      // 逆光時稜線上一條細細的亮邊
      ink += light * exp(-depth * view.w * 0.36) * halo * 0.6;
    } else if (medium == 4) {
      // 絹本：山的皺褶只在稜線附近若有似無，往下一路化開；稜線鑲一道霞光
      ink *= 1.0 + (lit - 0.6) * 0.5 * exp(-depth * 1.5);
      ink += light * exp(-depth * view.w * 0.22) * (0.1 + halo) * source.z * 0.45;
    }

    // 山腳的霧：離稜線越下面越濃，遠的山更早沒入霧裡
    float pool = 1.0 - exp(-pow(max(0.0, depth) * mix(0.5, 1.25, away), 1.5));
    if (medium == 4) pool = 1.0 - exp(-pow(max(0.0, depth) * mix(0.8, 2.1, away), 1.25));
    float veil = clamp(pool * (0.52 + drift * 0.72) * fog, 0.0, 0.95);
    vec3 cloud = mix(mist, light, halo * 0.5);
    ink = mix(ink, cloud, veil);

    // 水面映著天空，太陽底下一條閃動的光
    float streak = exp(-abs(px.x - source.x) / (18.0 + max(0.0, px.y - view.z) * 0.5)) * source.z;
    float ripple = 0.55 + 0.45 * sin(px.y * 2.1 + driftB * 26.0 + time * 1.4);
    vec3 sea = mix(low, haze, 0.25) + light * streak * ripple * 0.7;
    ink = mix(ink, sea, water * 0.72);

    if (medium > 0 && medium < 4) {
      // 輪廓：離稜線幾 px，陡的地方要換算成垂直於線的距離，粗細才會一致
      float slope = (ridge(i, u + view.y) - ridge(i, u)) * view.w;
      float inside = max(0.0, depth) * view.w / sqrt(1.0 + slope * slope);
      if (medium == 2) {
        ink = mix(outline, ink, smoothstep(6.2, 7.2, inside));
        ink = mix(vec3(1.0), ink, smoothstep(3.4, 4.4, inside));
      } else {
        float width = medium == 1 ? 1.7 + driftB * 1.6 : 1.1;
        ink = mix(outline, ink, max(smoothstep(width - 0.6, width + 0.6, inside), away * 0.45));
      }
    }

    sum = mix(sum, ink, cover);
    alpha = mix(alpha, 1.0, cover);
  }

  // 101 站在盆地裡，和後面的山同一層霧
  float building = skyscraper(u, r);
  vec3 facade = mix(mix(rock, haze, 0.38), light, 0.16 * source.z);
  facade = mix(facade, vec3(1.0, 0.82, 0.55), city * 0.34);
  sum = mix(sum, facade, building * 0.92);
  alpha = max(alpha, building);

  // 夜裡城市把盆地上方的霧照亮
  float basin = exp(-pow((u - 0.6) / 0.26, 2.0) - pow((r + 3.0) / 0.8, 2.0));
  sum += vec3(1.0, 0.62, 0.3) * basin * city * (0.2 + drift * 0.24) * alpha;

  // 從山頭漫出來的薄霧，蓋住名字的腳
  float crest = -9.0;
  for (int i = 3; i < BANDS; i++) crest = max(crest, ridge(i, u));
  float over = r - crest;
  float wisp = smoothstep(0.42, 0.74, drift) * exp(-abs(over) * 1.5) * step(0.0, over) * 0.5 * fog * float(medium != 2);
  sum += mix(mist, light, halo * 0.5) * wisp * (1.0 - alpha);
  alpha += wisp * (1.0 - alpha);

  // 最前面的山坡是頁面的底色；上緣前面一小段先起霧，交界才不會像貼上去的
  float ground = hill(px.x);
  float approach = smoothstep(ground - size.y * 0.13, ground, px.y);
  sum = mix(sum, paper * alpha, approach * approach * (medium == 4 ? 0.94 : 0.6));
  float slope = smoothstep(-0.75 / dpr, 0.75 / dpr, px.y - ground);
  sum = mix(sum, paper, slope);
  alpha = mix(alpha, 1.0, slope);

  // 一點點雜訊，漸層才不會一條一條的
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  color = vec4(sum + grain * (1.6 / 255.0) * alpha * (1.0 - slope), alpha);
}`

const LIGHT_VERTEX = /* glsl */ `#version 300 es
in vec4 lamp; // x、高度、顏色、相位
uniform vec2 size;
uniform float dpr;
uniform float time;
uniform vec4 view;
uniform float city;
out vec3 tint;
out float glow;
${HILL}
void main() {
  float x = (lamp.x - view.x) / view.y;
  float y = view.z - lamp.y * view.w;
  // 越靠近山坡越淡，燈才不會壓在芒草上
  float fade = 1.0 - smoothstep(hill(x) - size.y * 0.05, hill(x), y);
  float twinkle = 0.78 + 0.22 * sin(time * (0.7 + lamp.w * 2.6) + lamp.w * 40.0);
  int kind = int(lamp.z + 0.5);
  tint = kind == 0 ? vec3(1.0, 0.66, 0.3) : kind == 1 ? vec3(1.0, 0.86, 0.62) : kind == 2 ? vec3(0.78, 0.9, 1.0) : vec3(1.0, 0.36, 0.28);
  // 少數幾盞特別亮
  float strong = pow(lamp.w, 7.0);
  glow = city * fade * twinkle * (0.5 + 0.8 * strong);
  gl_PointSize = dpr * (1.7 + 2.6 * strong) * (0.8 + view.w / 130.0);
  gl_Position = vec4(x / size.x * 2.0 - 1.0, 1.0 - y / size.y * 2.0, 0.0, 1.0);
}`

const LIGHT_FRAGMENT = /* glsl */ `#version 300 es
precision mediump float;
in vec3 tint;
in float glow;
out vec4 color;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = (1.0 - smoothstep(0.35, 1.0, d)) * glow;
  color = vec4(tint * a, 0.0);
}`

const GRASS_VERTEX = /* glsl */ `#version 300 es
in vec4 blade; // 根的位置、長度、向哪邊彎、相位
in vec3 part;  // 沿著莖 0～1、左右 -1～1、0 莖葉 1 芒花
uniform vec2 size;
uniform float time;
uniform float wind;
/** 游標的 x（px）和揮過去的速度 */
uniform vec2 sweep;
out float isPlume;
out float edge;
${HILL}
void main() {
  float x = blade.x * size.x;
  float tall = blade.y * clamp(size.y * 0.17, 58.0, 112.0);
  float t = part.x;
  float gust = sin(time * 0.55 - blade.x * 7.0) * 0.5 + 0.5;
  float sway = wind * (0.07 * sin(time * 1.25 + blade.w * 6.28) + 0.17 * gust);
  float near = exp(-pow((x - sweep.x) / 130.0, 2.0));
  float bend = blade.z * 0.34 + sway + near * sweep.y;
  // 莖是一段弧：越上面彎得越多，彎了也會矮一點
  float curl = bend * t * t;
  vec2 at = vec2(x + tall * curl, hill(x) + 3.0 - tall * t * (1.0 - 0.32 * curl * curl));
  vec2 along = normalize(vec2(2.0 * bend * t, -1.0));
  vec2 out_ = vec2(-along.y, along.x);
  float thin = clamp(size.y / 620.0, 0.72, 1.1);
  float half_ = part.z > 0.5
    ? thin * (0.5 + 3.4 * sin(clamp((t - 0.62) / 0.38, 0.0, 1.0) * 3.0) * blade.y)
    : thin * mix(1.55, 0.3, t);
  at += out_ * half_ * part.y;
  isPlume = part.z;
  edge = part.y;
  gl_Position = vec4(at.x / size.x * 2.0 - 1.0, 1.0 - at.y / size.y * 2.0, 0.0, 1.0);
}`

const GRASS_FRAGMENT = /* glsl */ `#version 300 es
precision mediump float;
in float isPlume;
in float edge;
out vec4 color;
uniform vec3 paper;
uniform vec3 plume;
void main() {
  // 芒花的邊是毛的，往外變淡
  float a = isPlume > 0.5 ? 0.92 * (1.0 - smoothstep(0.25, 1.0, abs(edge)) * 0.8) : 1.0;
  vec3 c = isPlume > 0.5 ? plume : paper;
  color = vec4(c * a, a);
}`

export function compile(gl: WebGL2RenderingContext, vertex: string, fragment: string) {
  const program = gl.createProgram()
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)
    if (!shader) throw new Error('建立不了著色器')
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const logs = (gl.getAttachedShaders(program) ?? []).map((s) => gl.getShaderInfoLog(s)).join('\n')
    throw new Error(`風景的著色器編不過：${gl.getProgramInfoLog(program)}\n${logs}`)
  }
  const uniforms = new Map<string, WebGLUniformLocation>()
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number
  for (let i = 0; i < count; i++) {
    const name = gl.getActiveUniform(program, i)?.name.replace('[0]', '')
    const at = name && gl.getUniformLocation(program, name)
    if (at) uniforms.set(name, at)
  }
  return { program, uniforms }
}
export type Program = ReturnType<typeof compile>

/** 固定種子的亂數：每次來看到的草都長在同一個地方 */
function random(seed: number) {
  let s = seed
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

/** 稜線照畫法修一下：剪紙要圓滑、少一點細節，絹本柔一點，蠟筆手會抖 */
function ridgePixels(medium: Medium) {
  const width = BANDS[0].values.length
  const pixels = new Uint8Array(BANDS.length * width)
  const next = random(23)
  BANDS.forEach((band, row) => {
    const reach = medium === 'cutout' ? 13 : medium === 'silk' ? 4 : medium === 'crayon' ? 3 : 0
    let shake = 0
    for (let i = 0; i < width; i++) {
      let sum = 0
      let weight = 0
      for (let k = -reach; k <= reach; k++) {
        const w = 1 - Math.abs(k) / (reach + 1)
        sum += band.values[Math.min(width - 1, Math.max(0, i + k))] * w
        weight += w
      }
      if (medium === 'crayon') shake = shake * 0.8 + (next() - 0.5) * 5
      pixels[row * width + i] = Math.max(0, Math.min(255, Math.round(sum / weight + shake)))
    }
  })
  return pixels
}

export const NOISE = 256
/** 上下左右接得起來的雲霧紋理：四層越來越細的平滑雜訊疊起來 */
export function noiseTexture() {
  const out = new Float32Array(NOISE * NOISE)
  const next = random(7)
  let weight = 0.5
  for (let cells = 4; cells <= 32; cells *= 2) {
    const grid = Float32Array.from({ length: cells * cells }, next)
    for (let y = 0; y < NOISE; y++) {
      const gy = (y / NOISE) * cells
      const y0 = Math.floor(gy)
      const ty = gy - y0
      const sy = ty * ty * (3 - 2 * ty)
      for (let x = 0; x < NOISE; x++) {
        const gx = (x / NOISE) * cells
        const x0 = Math.floor(gx)
        const tx = gx - x0
        const sx = tx * tx * (3 - 2 * tx)
        const at = (i: number, j: number) => grid[((y0 + j) % cells) * cells + ((x0 + i) % cells)]
        const top = at(0, 0) + (at(1, 0) - at(0, 0)) * sx
        const bottom = at(0, 1) + (at(1, 1) - at(0, 1)) * sx
        out[y * NOISE + x] += (top + (bottom - top) * sy) * weight
      }
    }
    weight /= 2
  }
  return Uint8Array.from(out, (v) => Math.max(0, Math.min(255, Math.round(((v / 0.9375 - 0.5) * 1.55 + 0.5) * 255))))
}

/** 一根草分幾段；段數夠多彎起來才圓 */
const SEGMENTS = 7

/** 草的頂點：每根一條三角形帶，用重複的頂點接成一整條，一次畫完 */
function grassVertices(width: number) {
  const next = random(41)
  const count = Math.round(Math.min(420, 90 + width * 0.22))
  const data: number[] = []
  const strip = (blade: number[], from: number, to: number, plume: 0 | 1) => {
    for (let s = 0; s <= SEGMENTS; s++) {
      const t = from + ((to - from) * s) / SEGMENTS
      const left = [...blade, t, -1, plume]
      const right = [...blade, t, 1, plume]
      if (s === 0) data.push(...left)
      data.push(...left, ...right)
      if (s === SEGMENTS) data.push(...right)
    }
  }
  for (let i = 0; i < count; i++) {
    // 長在一叢一叢裡，兩邊多、中間少，中間留給城市
    const clump = Math.floor(next() * 26) / 26
    let x = clump + (next() + next() - 1) * 0.045
    if (Math.abs(x - 0.52) < 0.24 && next() < 0.62) x = next() < 0.5 ? next() * 0.24 : 0.78 + next() * 0.22
    const tall = 0.32 + next() ** 1.7 * 0.85
    const blade = [x, tall, next() * 1.5 - 0.35, next()]
    strip(blade, 0, 1, 0)
    if (tall > 0.56 && next() < 0.62) strip(blade, 0.6, 1.04, 1)
  }
  return new Float32Array(data)
}

function lampVertices() {
  const words = new DataView(LIGHTS.buffer, LIGHTS.byteOffset, LIGHTS.byteLength)
  const count = LIGHTS.byteLength / 4
  const out = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) {
    const word = words.getUint32(i * 4, true)
    out[i * 4] = (word >>> 20) / 4095
    out[i * 4 + 1] =
      RELIEF_RANGE.top - (((word >>> 8) & 4095) / 4095) * (RELIEF_RANGE.top - RELIEF_RANGE.bottom)
    out[i * 4 + 2] = (word >>> 6) & 3
    out[i * 4 + 3] = (word & 63) / 63
  }
  return out
}

export class Landscape {
  private readonly gl: WebGL2RenderingContext
  private readonly quad: Program
  private readonly lamp: Program
  private readonly grass: Program
  private readonly quadArray: WebGLVertexArrayObject
  private readonly lampArray: WebGLVertexArrayObject
  private readonly grassArray: WebGLVertexArrayObject
  private readonly grassBuffer: WebGLBuffer
  private readonly lampCount: number
  private grassCount = 0
  private grassWidth = 0
  private dpr = 1
  private medium: Medium | null = null

  private constructor(gl: WebGL2RenderingContext, relief: ImageBitmap) {
    this.gl = gl
    this.quad = compile(gl, QUAD_VERTEX, QUAD_FRAGMENT)
    this.lamp = compile(gl, LIGHT_VERTEX, LIGHT_FRAGMENT)
    this.grass = compile(gl, GRASS_VERTEX, GRASS_FRAGMENT)

    this.quadArray = gl.createVertexArray()
    this.attributes(this.quadArray, this.quad, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), [['corner', 2]])
    const lamps = lampVertices()
    this.lampCount = lamps.length / 4
    this.lampArray = gl.createVertexArray()
    this.attributes(this.lampArray, this.lamp, lamps, [['lamp', 4]])
    this.grassArray = gl.createVertexArray()
    this.grassBuffer = this.attributes(this.grassArray, this.grass, new Float32Array(0), [
      ['blade', 4],
      ['part', 3],
    ])
    gl.bindVertexArray(null)

    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    // 稜線的內容看畫法，第一次畫的時候才放（useMedium）
    this.texture(0, gl.CLAMP_TO_EDGE, () => {})
    this.texture(1, gl.CLAMP_TO_EDGE, () =>
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, relief),
    )
    this.texture(2, gl.REPEAT, () =>
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, NOISE, NOISE, 0, gl.RED, gl.UNSIGNED_BYTE, noiseTexture()),
    )

    gl.useProgram(this.quad.program)
    gl.uniform1i(this.at(this.quad, 'ridges'), 0)
    gl.uniform1i(this.at(this.quad, 'relief'), 1)
    gl.uniform1i(this.at(this.quad, 'noise'), 2)
    gl.uniform2fv(this.at(this.quad, 'ranges'), BANDS.flatMap((band) => [band.min, band.max]))
    gl.uniform3f(this.at(this.quad, 'tower'), TOWER_AT.x, TOWER_AT.base, TOWER_AT.top)
    gl.enable(gl.BLEND)
  }

  /** 瀏覽器沒有 WebGL2 就回傳 null，由呼叫的人決定怎麼辦（Vista.tsx 只留天空和名字） */
  static async create(canvas: HTMLCanvasElement): Promise<Landscape | null> {
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true })
    if (!gl) return null
    const response = await fetch(reliefUrl)
    const relief = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none' })
    try {
      return new Landscape(gl, relief)
    } finally {
      relief.close()
    }
  }

  private at(program: Program, name: string) {
    return program.uniforms.get(name) ?? null
  }

  private attributes(
    array: WebGLVertexArrayObject,
    program: Program,
    data: Float32Array<ArrayBuffer>,
    layout: [name: string, size: number][],
  ) {
    const gl = this.gl
    const buffer = gl.createBuffer()
    gl.bindVertexArray(array)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
    const stride = layout.reduce((sum, [, size]) => sum + size, 0) * 4
    let offset = 0
    for (const [name, size] of layout) {
      const location = gl.getAttribLocation(program.program, name)
      gl.enableVertexAttribArray(location)
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, offset)
      offset += size * 4
    }
    return buffer
  }

  private texture(unit: number, wrap: number, upload: () => void) {
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    upload()
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  }

  resize(width: number, height: number, dpr: number) {
    const gl = this.gl
    const canvas = gl.canvas as HTMLCanvasElement
    this.dpr = dpr
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    gl.viewport(0, 0, canvas.width, canvas.height)
    if (this.grassWidth !== width) {
      this.grassWidth = width
      const vertices = grassVertices(width)
      this.grassCount = vertices.length / 7
      gl.bindBuffer(gl.ARRAY_BUFFER, this.grassBuffer)
      gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW)
    }
  }

  private useMedium(medium: Medium) {
    if (this.medium === medium) return
    this.medium = medium
    const gl = this.gl
    const width = BANDS[0].values.length
    gl.activeTexture(gl.TEXTURE0)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, width, BANDS.length, 0, gl.RED, gl.UNSIGNED_BYTE, ridgePixels(medium))
  }

  /** time 是秒；sweep 是游標在哪裡（px）和把草撥開的力道 */
  render(view: View, time: number, sweep: { x: number; push: number }) {
    const gl = this.gl
    if (gl.isContextLost()) return
    this.useMedium(view.medium)
    const { frame, mood } = view
    const window_ = [frame.from, frame.span / frame.width, frame.horizon, frame.scale] as const
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

    const common = (program: Program) => {
      gl.useProgram(program.program)
      gl.uniform2f(this.at(program, 'size'), frame.width, frame.height)
      gl.uniform1f(this.at(program, 'dpr'), this.dpr)
      gl.uniform1f(this.at(program, 'time'), time)
    }

    common(this.quad)
    const color = (program: Program, name: string, c: Rgb) => gl.uniform3f(this.at(program, name), c[0], c[1], c[2])
    color(this.quad, 'haze', mood.haze)
    color(this.quad, 'rock', mood.rock)
    color(this.quad, 'light', mood.light)
    color(this.quad, 'mist', mood.mist)
    color(this.quad, 'low', mood.low)
    color(this.quad, 'paper', view.paper)
    gl.uniform4f(this.at(this.quad, 'view'), ...window_)
    gl.uniform3f(this.at(this.quad, 'source'), view.source.x, view.source.y, view.power)
    gl.uniform1f(this.at(this.quad, 'city'), mood.city)
    gl.uniform1f(this.at(this.quad, 'fog'), view.fog)
    gl.uniform1i(this.at(this.quad, 'medium'), MEDIUM_IDS[view.medium])
    color(this.quad, 'outline', view.outline)
    gl.bindVertexArray(this.quadArray)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

    if (mood.city > 0.01) {
      common(this.lamp)
      gl.uniform4f(this.at(this.lamp, 'view'), ...window_)
      gl.uniform1f(this.at(this.lamp, 'city'), mood.city)
      gl.bindVertexArray(this.lampArray)
      gl.drawArrays(gl.POINTS, 0, this.lampCount)
    }

    common(this.grass)
    color(this.grass, 'paper', view.paper)
    color(this.grass, 'plume', view.plume)
    gl.uniform1f(this.at(this.grass, 'wind'), 1)
    gl.uniform2f(this.at(this.grass, 'sweep'), sweep.x, sweep.push)
    gl.bindVertexArray(this.grassArray)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, this.grassCount)
    gl.bindVertexArray(null)
  }

  dispose() {
    // 畫布跟著元件一起被移除，直接放掉整個 context，貼圖和緩衝區一起回收
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
