// 鏡頭和底片：亮的地方暈開來（泛光）、底片的曲線、暗角、顆粒。三個寫實場景共用，看起來才像同一台相機拍的。
import type { Kit, Shader, Target, Tex } from './gl'

/** 底片的曲線：線性的光 → 螢幕的顏色。三個顏色分開壓，很亮的橘色會先變黃再變白，跟相機拍火一樣（`scripts/calm/kit.py` 的 `film` 是同一條） */
export const FILM = `
vec3 film(vec3 x) {
  // 亮到爆的地方三個顏色會互相滲：火焰的中心才會泛白，不會停在黃色
  float m = max(x.r, max(x.g, x.b));
  x += vec3(.03, .10, .075) * max(0., m - 1.1);
  x = max(vec3(0), x - .004);
  return min(vec3(1), (x * (6.2 * x + .5)) / (x * (6.2 * x + 1.7) + .06) * 1.045);
}`

/** 沒有規律的雜點，拿來蓋掉深色漸層的一圈一圈 */
export const GRAIN = `
float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }`

const DOWN = `
in vec2 uv; out vec4 o;
uniform sampler2D from; uniform vec2 px; uniform float knee;
vec3 get(vec2 d) {
  vec3 c = min(textureLod(from, uv + d * px, 0.).rgb, vec3(60.));
  if (knee <= 0.) return c;
  // 第一次縮小時只留亮的，太亮的單點先壓下來，不然會一閃一閃
  float l = max(c.r, max(c.g, c.b));
  return c * max(0., l - knee) / max(l, 1e-4) / (1. + l * .05);
}
void main() {
  vec3 c = get(vec2(0)) * 4.;
  c += get(vec2(-1, -1)) + get(vec2(1, -1)) + get(vec2(-1, 1)) + get(vec2(1, 1));
  o = vec4(c / 8., 1);
}`

const UP = `
in vec2 uv; out vec4 o;
uniform sampler2D from; uniform vec2 px; uniform float keep;
void main() {
  vec3 c = vec3(0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    float w = float((2 - abs(x)) * (2 - abs(y)));
    c += w * textureLod(from, uv + vec2(x, y) * px, 0.).rgb;
  }
  o = vec4(c / 16. * keep, 1);
}`

const FINISH = `
in vec2 uv; out vec4 o;
uniform sampler2D from, soft;
uniform float bloom, vignette, noisy, time, aspect;
uniform vec3 gain;
${FILM}${GRAIN}
void main() {
  vec3 c = textureLod(from, uv, 0.).rgb + textureLod(soft, uv, 0.).rgb * bloom;
  vec2 d = (uv - .5) * vec2(min(aspect, 1.6), 1.);
  c *= gain * (1. - vignette * smoothstep(.15, 1.05, dot(d, d) * 1.6));
  c = film(c);
  float n = grain(gl_FragCoord.xy + fract(time * 7.13) * 311.) - .5;
  // 顆粒在中間調最明顯，全黑的地方只留一點點
  float l = dot(c, vec3(.3, .55, .15));
  c += n * (1.2 / 255. + noisy * (.25 + sqrt(clamp(l, 0., 1.))) * (1. - .6 * l));
  o = vec4(c, 1);
}`

export interface Look {
  bloom?: number
  knee?: number
  vignette?: number
  noise?: number
  gain?: readonly [number, number, number]
}

export class Post {
  private kit: Kit
  private down: Shader
  private up: Shader
  private finish: Shader
  private chain: Target[] = []

  constructor(kit: Kit) {
    this.kit = kit
    this.down = kit.shader('bloom-down', DOWN)
    this.up = kit.shader('bloom-up', UP)
    this.finish = kit.shader('finish', FINISH)
  }

  /** 畫面換大小時重開 */
  resize(width: number, height: number) {
    for (const t of this.chain) this.kit.drop(t)
    this.chain = []
    let w = width >> 1
    let h = height >> 1
    while (Math.min(w, h) > 6 && this.chain.length < 6) {
      this.chain.push(this.kit.target(w, h, 'light'))
      w >>= 1
      h >>= 1
    }
  }

  /** 線性的畫面 → 螢幕 */
  run(from: Tex, to: Target | null, time: number, look: Look = {}) {
    const { kit, chain, down, up, finish } = this
    const { bloom = 0.06, knee = 0.9, vignette = 0.35, noise = 0.016, gain = [1, 1, 1] } = look
    let last: Tex = from
    chain.forEach((t, i) => {
      kit.fill(down, t, { from: last, px: [1 / last.width, 1 / last.height], knee: i === 0 ? knee : 0 })
      last = t
    })
    for (let i = chain.length - 1; i > 0; i--) kit.fill(up, chain[i - 1], { from: chain[i], px: [1 / chain[i].width, 1 / chain[i].height], keep: 0.85 }, 'add')
    const size = to ?? { width: kit.gl.drawingBufferWidth, height: kit.gl.drawingBufferHeight }
    kit.fill(finish, to, { from, soft: chain[0], bloom, vignette, noisy: noise, time: time % 100, aspect: size.width / size.height, gain })
  }
}
