// 暮山紫的天空：白天的薄雲、日落的落霞、夜裡的銀河。疊在天空的漸層上面、太陽和名字後面（Afterglow.tsx）。
// 用 WebGL2 畫，著色器的工具和雲霧的紋理跟山共用（landscape.ts）
import { compile, NOISE, noiseTexture, type Program } from './landscape'
import type { Mood, Rgb } from './mood'

export type CloudView = {
  /** 天空的寬和高（px），底邊是地平線 */
  frame: { width: number; height: number }
  mood: Mood
  /** 太陽在畫面上的位置（px） */
  sun: { x: number; y: number }
  /** 雲被照得多紅：正午 0、日落 1 */
  blush: number
  /** 一天過了多久（0～1）。拉時間軸的時候雲跟著跑，像縮時攝影 */
  day: number
}

const VERTEX = /* glsl */ `#version 300 es
in vec2 corner;
uniform vec2 size;
out vec2 px;
void main() {
  px = corner * size;
  gl_Position = vec4(corner.x * 2.0 - 1.0, 1.0 - corner.y * 2.0, 0.0, 1.0);
}`

const FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
in vec2 px;
out vec4 color;
uniform vec2 size;
uniform float time;
uniform float drift;
uniform vec2 sun;
uniform float blush;
uniform float stars;
uniform vec3 top;
uniform vec3 mid;
uniform vec3 low;
uniform vec3 haze;
uniform vec3 light;
uniform sampler2D noise;

float grain(vec2 p) {
  return texture(noise, p).r;
}

/** 三個 0～1 的亂數，連在一起的格子之間看不出規律 */
vec3 scatter(vec2 cell) {
  vec3 q = fract(cell.xyx * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.xxy + q.yzz) * q.zyx);
}

/** 雲是一整片平的天幕，越靠近地平線離得越遠、擠得越扁 */
vec2 deck(vec2 at) {
  float up = (size.y - at.y) / size.y;
  float far = 1.0 / (max(up, 0.0) + 0.2);
  return vec2((at.x / size.y - size.x / size.y * 0.5) * far, far * 1.6);
}

/** 天幕上某一點的雲有多厚：長長的一條一條，邊緣拉出細絲 */
float cloud(vec2 p) {
  p.x += drift;
  p += (vec2(grain(p * 0.09), grain(p * 0.09 + 0.43)) - 0.5) * vec2(1.6, 0.5);
  return grain(p * vec2(0.045, 0.2)) * 0.56 + grain(p * vec2(0.13, 0.5) + 0.37) * 0.28 + grain(p * vec2(0.37, 1.3) + 0.71) * 0.16;
}

void main() {
  float up = (size.y - px.y) / size.y;
  vec2 p = deck(px);
  vec2 toward = deck(vec2(sun.x, min(sun.y, size.y))) - p;
  vec2 lean = toward / (length(toward) + 0.4);

  float d = cloud(p);
  // 往太陽那邊挪一點再看一次：那邊比較薄，這一點就是迎光的邊
  float edge = d - cloud(p + lean * vec2(0.5, 0.3));
  float cover = mix(0.5, 0.44, blush);
  float body = smoothstep(cover, cover + 0.2, d);
  body *= smoothstep(0.0, 0.1, up) * (1.0 - smoothstep(0.62, 1.05, up) * 0.55);

  // 離太陽近的雲是金的，遠一點是薔薇，再遠是紫的
  float near = exp(-length((px - sun) / size.x * vec2(1.0, 1.7)) * 2.4);
  vec3 rose = mix(low, haze, 0.35);
  vec3 lit = mix(rose, light, clamp(near * 1.5, 0.0, 1.0));
  vec3 shade = mix(mix(top, mid, 0.45), haze, 0.4);
  float glow = clamp(0.32 + edge * 5.5 + (1.0 - body) * 0.3 * blush, 0.0, 1.0);
  vec3 c = mix(shade, lit, glow * mix(0.75, 1.0, near));
  c += light * pow(near, 3.0) * glow * blush * 0.35;
  float a = body * mix(0.5, 0.88, blush) * (1.0 - stars * 0.62);

  // 銀河：斜斜一條，中間有暗的裂縫，兩邊撒滿細星
  if (stars > 0.01) {
    vec2 q = (px - size * vec2(0.6, 0.4)) / size.y;
    q = mat2(0.86, -0.51, 0.51, 0.86) * q;
    float wave = (grain(q * 0.22 + 0.13) - 0.5) * 0.3;
    float band = exp(-pow((q.y + wave) / 0.24, 2.0));
    float dust = grain(q * vec2(0.36, 0.7)) * 0.6 + grain(q * vec2(1.1, 1.9) + 0.21) * 0.4;
    float rift = smoothstep(0.42, 0.72, grain(q * vec2(0.5, 1.6) + 0.55)) * exp(-pow((q.y + wave * 1.4) / 0.11, 2.0));
    float river = band * (0.18 + dust * dust * 1.5) * (1.0 - rift * 0.75);
    vec3 milk = mix(mix(haze, light, 0.35), vec3(1.0, 0.86, 0.94), dust * band);
    float veil = clamp(river * 0.62, 0.0, 1.0) * stars * smoothstep(0.0, 0.35, up);
    // 細星：每 4px 一格，一格最多一顆，靠近銀河的格子比較常有；大部分很暗，少數幾顆亮
    vec2 cell = floor(px / 4.0);
    vec3 dice = scatter(cell);
    float chance = 0.003 + 0.085 * band * (1.0 - rift * 0.6);
    float bright = clamp((dice.z - 1.0 + chance) / chance, 0.0, 1.0);
    vec2 off = px - (cell + 0.25 + 0.5 * dice.xy) * 4.0;
    float speck = step(1.0 - chance, dice.z) * exp(-dot(off, off) / mix(0.22, 0.85, pow(bright, 5.0))) * (0.22 + 0.78 * pow(bright, 3.0));
    speck *= (0.78 + 0.22 * sin(time * (0.8 + dice.x * 1.7) + dice.y * 40.0)) * stars * smoothstep(0.05, 0.4, up);
    vec3 sky = milk * veil + vec3(1.0, 0.95, 1.0) * speck;
    float skyAlpha = clamp(veil + speck, 0.0, 1.0);
    color = vec4(c * a + sky * (1.0 - a), a + skyAlpha * (1.0 - a));
    return;
  }
  color = vec4(c * a, a);
}`

export class CloudPainter {
  private readonly gl: WebGL2RenderingContext
  private readonly program: Program

  private constructor(gl: WebGL2RenderingContext) {
    this.gl = gl
    this.program = compile(gl, VERTEX, FRAGMENT)
    gl.useProgram(this.program.program)

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW)
    const corner = gl.getAttribLocation(this.program.program, 'corner')
    gl.enableVertexAttribArray(corner)
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0)

    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, NOISE, NOISE, 0, gl.RED, gl.UNSIGNED_BYTE, noiseTexture())
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  }

  /** 沒有 WebGL2 就回傳 null，畫面上只少了雲和銀河 */
  static create(canvas: HTMLCanvasElement): CloudPainter | null {
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false })
    return gl && new CloudPainter(gl)
  }

  resize(width: number, height: number, dpr: number) {
    const { gl } = this
    gl.canvas.width = Math.round(width * dpr)
    gl.canvas.height = Math.round(height * dpr)
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height)
  }

  /** time 是秒 */
  render({ frame, mood, sun, blush, day }: CloudView, time: number) {
    const { gl } = this
    if (gl.isContextLost()) return
    const at = (name: string) => this.program.uniforms.get(name) ?? null
    const paint = (name: string, c: Rgb) => gl.uniform3f(at(name), c[0], c[1], c[2])
    gl.uniform2f(at('size'), frame.width, frame.height)
    gl.uniform1f(at('time'), time)
    gl.uniform1f(at('drift'), time * 0.006 + day * 26)
    gl.uniform2f(at('sun'), sun.x, sun.y)
    gl.uniform1f(at('blush'), blush)
    gl.uniform1f(at('stars'), mood.stars)
    paint('top', mood.top)
    paint('mid', mood.mid)
    paint('low', mood.low)
    paint('haze', mood.haze)
    paint('light', mood.light)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  dispose() {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
