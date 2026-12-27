// 火焰：在顯示卡上即時算的 3D 燃燒模擬。
//
// 爐膛切成一公分左右的小格，每格記著風速、還沒燒完的木煤氣、溫度和碳粒。木柴表面冒出木煤氣，碰到空氣就燒、變熱、往上衝，
// 發亮的是燒到一半的碳粒——真的火就是這樣，所以火舌會自己繞過木柴、分岔、斷掉再接回來，永遠不會重複。
//
// 3D 的格子一層一層排在一張 2D 貼圖上（`GRID` 的 `spot`）：舊手機的瀏覽器不能畫到 3D 貼圖。
import { Pair, type Kit, type Shader, type Target } from '../kit/scene/gl'

/** 爐膛裡會有火的範圍（公尺）。x 往右、y 往上、z 往鏡頭；爐床正中央是原點 */
export const BOX = { lo: [-0.48, 0, -0.24], hi: [0.48, 0.96, 0.24] } as const
/** 最多同時幾根木柴（燒斷的一截也算一根） */
export const LOGS = 14

export type Detail = 'high' | 'medium' | 'low'
const CELLS: Record<Detail, { n: [number, number, number]; tiles: [number, number]; solve: number }> = {
  high: { n: [96, 96, 48], tiles: [8, 6], solve: 22 },
  medium: { n: [72, 72, 36], tiles: [6, 6], solve: 18 },
  low: { n: [56, 56, 28], tiles: [7, 4], solve: 14 },
}

/** 在一疊格子裡找位置、內插 */
export const GRID = `
uniform ivec3 N;
uniform ivec2 tiles;
ivec3 here() {
  ivec2 f = ivec2(gl_FragCoord.xy), t = f / N.xy;
  return ivec3(f - t * N.xy, t.y * tiles.x + t.x);
}
ivec2 spot(ivec3 p) { return ivec2(p.z % tiles.x, p.z / tiles.x) * N.xy + p.xy; }
vec4 at(sampler2D t, ivec3 p) { return texelFetch(t, spot(clamp(p, ivec3(0), N - 1)), 0); }
vec4 tri(sampler2D t, vec3 p) {
  p = clamp(p, vec3(.5), vec3(N) - .5);
  float z = p.z - .5, k = floor(z);
  int a = int(k), b = min(a + 1, N.z - 1);
  vec2 s = 1. / vec2(N.xy * tiles);
  vec2 ua = (vec2(a % tiles.x, a / tiles.x) * vec2(N.xy) + p.xy) * s;
  vec2 ub = (vec2(b % tiles.x, b / tiles.x) * vec2(N.xy) + p.xy) * s;
  return mix(textureLod(t, ua, 0.), textureLod(t, ub, 0.), z - k);
}`

const NOISE = `
float hash(vec3 p) { p = fract(p * vec3(.1031, .11369, .13787)); p += dot(p, p.yzx + 19.19); return fract((p.x + p.y) * p.z); }
float noise(vec3 p) {
  vec3 i = floor(p), f = p - i;
  f = f * f * (3. - 2. * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}`

// 離最近的木柴多遠、那根木柴冒多少木煤氣（靠近別根的地方互相烤，冒得比較多）
const SOLID = `
uniform vec4 logA[${LOGS}], logB[${LOGS}];
uniform int count;
uniform vec3 lo;
uniform float h, time;
out vec4 o;
void main() {
  ivec3 c = here();
  if (c.z >= N.z) { o = vec4(1, 0, 0, 0); return; }
  vec3 p = lo + (vec3(c) + .5) * h;
  float near = 9., next = 9., gas = 0.;
  vec3 away = vec3(0, 1, 0);
  for (int i = 0; i < count; i++) {
    vec3 a = logA[i].xyz, ab = logB[i].xyz - a, ap = p - a;
    float t = clamp(dot(ap, ab) / max(dot(ab, ab), 1e-6), 0., 1.);
    vec3 r = ap - ab * t;
    float l = length(r), d = l - logA[i].w;
    if (d < near) { next = near; near = d; gas = logB[i].w; away = r / max(l, 1e-4); }
    else next = min(next, d);
  }
  // 底面和兩根中間的縫最旺，正上方比較少
  float crowd = exp(-max(next, 0.) / .035);
  float under = .55 - .45 * away.y;
  o = vec4(near, gas * (under * .75 + crowd * .75), away.y, crowd);
}`

const ADVECT = `
uniform sampler2D V, Q;
uniform float k;
out vec4 o;
void main() {
  ivec3 c = here();
  vec3 x = vec3(c) + .5;
  vec3 v = tri(V, x - .5 * k * at(V, c).xyz).xyz;
  o = tri(Q, x - k * v);
}`

// MacCormack：往回走一步看差多少，補一半回來，火舌的邊緣才不會越算越糊
const SHARPEN = `
uniform sampler2D V, Q, F;
uniform float k, sharp;
out vec4 o;
void main() {
  ivec3 c = here();
  vec3 x = vec3(c) + .5;
  vec3 v = tri(V, x - .5 * k * at(V, c).xyz).xyz;
  vec4 f = at(F, c), back = tri(F, x + k * v);
  vec3 from = clamp(x - k * v, vec3(.5), vec3(N) - .5) - .5;
  ivec3 i = ivec3(floor(from));
  vec4 a = at(Q, i), b = at(Q, i + ivec3(1, 0, 0)), d = at(Q, i + ivec3(0, 1, 0)), e = at(Q, i + ivec3(1, 1, 0));
  vec4 g = at(Q, i + ivec3(0, 0, 1)), j = at(Q, i + ivec3(1, 0, 1)), m = at(Q, i + ivec3(0, 1, 1)), n = at(Q, i + ivec3(1, 1, 1));
  vec4 small = min(min(min(a, b), min(d, e)), min(min(g, j), min(m, n)));
  vec4 big = max(max(max(a, b), max(d, e)), max(max(g, j), max(m, n)));
  o = clamp(f + sharp * (at(Q, c) - back), small, big);
}`

// 燒：x 木煤氣、y 溫度、z 發亮的碳粒、w 煙
const BURN = `
uniform sampler2D Q, G;
uniform vec3 lo;
uniform float h, dt, time, embers, blow, give, rate, rich, heat, soot, fade;
uniform vec4 puff;
out vec4 o;
${NOISE}
void main() {
  ivec3 c = here();
  if (c.z >= N.z) { o = vec4(0); return; }
  vec3 p = lo + (vec3(c) + .5) * h;
  vec4 q = max(at(Q, c), 0.), g = at(G, c);

  // 木柴表面冒氣：一塊一塊的，慢慢換地方
  float skin = smoothstep(2.2 * h, .4 * h, g.x) * step(-1.2 * h, g.x);
  float patchy = noise(vec3(p.x * 17., p.y * 17. - time * .22, p.z * 17. + time * .16));
  patchy = smoothstep(.3, .72, patchy + .16 * noise(vec3(p * 46.) + time * 1.1));
  float gas = g.y * skin * patchy;
  // 炭火床：貼著爐床的小火苗
  float bed = smoothstep(.34, .1, length(p.xz * vec2(.9, 1.5))) * smoothstep(2.5 * h, .5 * h, p.y);
  bed *= smoothstep(.5, .85, noise(vec3(p.x * 13., time * .6, p.z * 13.)));
  gas += bed * embers * .5;
  q.x += gas * dt * give;
  q.y = max(q.y, min(gas * 1.6, .55));
  // 有人吹氣、丟東西進來：帶起來一團
  float near = exp(-dot(p - puff.xyz, p - puff.xyz) / .006) * puff.w;
  q.x += near * dt * 9.;
  q.y = max(q.y, near * .6);

  // 只有碰得到空氣的邊緣在燒，裡面是還沒燒的氣（透明的）：真的火是一片捲起來的薄火焰，不是實心的
  float air = smoothstep(rich, .12, q.x);
  float used = min(q.x, rate * (.12 + air) * (1. + blow * .6) * dt * smoothstep(.02, .2, q.y));
  q.x -= used;
  q.y += used * heat;
  // 碳粒要一點時間才長出來，所以貼著木柴的地方火是透明的
  q.z += used * soot * smoothstep(.25, .8, q.y);
  q.z -= min(q.z, dt * fade * (1. + 2.7 * smoothstep(.35, .0, q.x)) * (.35 + q.z));
  // 越熱散得越快
  q.y -= q.y * dt * (1.1 + 2.4 * q.y * q.y);
  q.w = q.w * (1. - dt * .8) + used * .25;
  q.x = min(q.x, 1.4);
  q.y = min(q.y, 1.6);
  // 木柴裡面沒有氣
  if (g.x < -h) q = vec4(0, q.y * .5, 0, 0);
  o = q;
}`

const FORCE = `
uniform sampler2D V, Q, G, W;
uniform vec3 lo;
uniform float h, dt, time, lift, curl, gust, blow;
uniform vec4 wind;
out vec4 o;
${NOISE}
void main() {
  ivec3 c = here();
  if (c.z >= N.z) { o = vec4(0); return; }
  vec3 p = lo + (vec3(c) + .5) * h;
  vec3 v = at(V, c).xyz;
  vec4 q = at(Q, c), g = at(G, c);
  v.y += dt * lift * q.y;
  // 補回格子太粗而磨掉的小漩渦
  vec3 w = at(W, c).xyz;
  vec3 up = vec3(at(W, c + ivec3(1, 0, 0)).w - at(W, c - ivec3(1, 0, 0)).w,
                 at(W, c + ivec3(0, 1, 0)).w - at(W, c - ivec3(0, 1, 0)).w,
                 at(W, c + ivec3(0, 0, 1)).w - at(W, c - ivec3(0, 0, 1)).w);
  v += dt * curl * h * cross(up / (length(up) + 1e-3), w);
  // 屋裡的氣流，煙囪有時候抽得強一點
  vec3 n = vec3(noise(vec3(p.xy * 5., time * .9)), 0., noise(vec3(p.zy * 5. + 9., time * .8))) - vec3(.5, 0., .5);
  v += dt * n * gust * (.3 + q.y);
  // 搧風：從前面往火堆裡吹
  vec3 to = p - wind.xyz;
  v += dt * wind.w * exp(-dot(to.xy, to.xy) / .02) * vec3(-sign(wind.x) * 2., 3., -9.);
  v *= 1. - dt * .35;
  // 木柴擋住
  if (g.x < 0.) v *= smoothstep(-h, 0., g.x) * .4;
  if (c.x == 0) v.x = max(v.x, 0.);
  if (c.x == N.x - 1) v.x = min(v.x, 0.);
  if (c.y == 0) v.y = max(v.y, 0.);
  if (c.z == 0) v.z = max(v.z, 0.);
  o = vec4(clamp(v, vec3(-6), vec3(6)), 0.);
}`

const CURL = `
uniform sampler2D V;
out vec4 o;
void main() {
  ivec3 c = here();
  vec3 a = at(V, c + ivec3(1, 0, 0)).xyz - at(V, c - ivec3(1, 0, 0)).xyz;
  vec3 b = at(V, c + ivec3(0, 1, 0)).xyz - at(V, c - ivec3(0, 1, 0)).xyz;
  vec3 d = at(V, c + ivec3(0, 0, 1)).xyz - at(V, c - ivec3(0, 0, 1)).xyz;
  vec3 w = vec3(b.z - d.y, d.x - a.z, a.y - b.x);
  o = vec4(w, length(w));
}`

// 燒起來的氣體會脹大，所以要扣掉
const DIVERGE = `
uniform sampler2D V, Q;
uniform float swell;
out vec4 o;
void main() {
  ivec3 c = here();
  float d = at(V, c + ivec3(1, 0, 0)).x - at(V, c - ivec3(1, 0, 0)).x
          + at(V, c + ivec3(0, 1, 0)).y - at(V, c - ivec3(0, 1, 0)).y
          + at(V, c + ivec3(0, 0, 1)).z - at(V, c - ivec3(0, 0, 1)).z;
  if (c.x == 0) d += at(V, c).x;
  if (c.x == N.x - 1) d -= at(V, c).x;
  if (c.y == 0) d += at(V, c).y;
  if (c.z == 0) d += at(V, c).z;
  vec4 q = at(Q, c);
  o = vec4(.5 * d - swell * q.y * smoothstep(.0, .3, q.x), 0, 0, 0);
}`

/** 壓力在邊界的樣子：牆是反射，前面和上面（煙囪）是通的 */
const EDGE = `
float side(sampler2D t, ivec3 p, float own) {
  if (p.y >= N.y || p.z >= N.z) return 0.;
  if (p.x < 0 || p.x >= N.x || p.y < 0 || p.z < 0) return own;
  return texelFetch(t, spot(p), 0).x;
}`

const SOLVE = `
uniform sampler2D P, O, D;
uniform float w;
out vec4 o;
${EDGE}
void main() {
  ivec3 c = here();
  if (c.z >= N.z) { o = vec4(0); return; }
  float own = at(P, c).x;
  float sum = side(P, c + ivec3(1, 0, 0), own) + side(P, c - ivec3(1, 0, 0), own)
            + side(P, c + ivec3(0, 1, 0), own) + side(P, c - ivec3(0, 1, 0), own)
            + side(P, c + ivec3(0, 0, 1), own) + side(P, c - ivec3(0, 0, 1), own);
  float old = at(O, c).x;
  o = vec4(w * ((sum - at(D, c).x) / 6. - old) + old, 0, 0, 0);
}`

const PROJECT = `
uniform sampler2D V, P, G;
uniform float h;
out vec4 o;
${EDGE}
void main() {
  ivec3 c = here();
  if (c.z >= N.z) { o = vec4(0); return; }
  float own = at(P, c).x;
  vec3 v = at(V, c).xyz - .5 * vec3(
    side(P, c + ivec3(1, 0, 0), own) - side(P, c - ivec3(1, 0, 0), own),
    side(P, c + ivec3(0, 1, 0), own) - side(P, c - ivec3(0, 1, 0), own),
    side(P, c + ivec3(0, 0, 1), own) - side(P, c - ivec3(0, 0, 1), own));
  float g = at(G, c).x;
  if (g < 0.) v *= smoothstep(-h, 0., g) * .4;
  o = vec4(v, 0);
}`

/** 碳粒和溫度 → 光：越熱越黃、越淡的地方越紅 */
export const GLOW = `
vec3 ember(float t) {
  // 黑體的顏色（線性），t = 0 約 1100 K，1 約 1900 K
  float r = clamp(t, 0., 1.3);
  return vec3(1., .085 + .165 * r, .003 + .024 * r * r) * (.03 + .5 * r * r + 1.2 * r * r * r * r);
}
/** 一格的光（rgb）和擋光的量（a） */
vec4 flame(vec4 q) {
  // 淡的地方更淡、濃的地方更濃，火舌之間才有暗的空隙
  float s = max(q.z - .035, 0.);
  s *= smoothstep(-.02, .75, s) * 1.35;
  float hot = clamp(q.y * .62 + q.z * .35, 0., 1.25);
  return vec4(ember(hot) * s, s);
}`

// 亮度縮成四分之一的格子，拿來照亮木柴和房間
const LIGHT = `
uniform sampler2D Q;
uniform ivec2 to;
uniform ivec3 M;
out vec4 o;
${GLOW}
void main() {
  ivec2 f = ivec2(gl_FragCoord.xy), t = f / M.xy;
  ivec3 c = ivec3(f - t * M.xy, t.y * to.x + t.x);
  if (c.z >= M.z) { o = vec4(0); return; }
  vec3 s = vec3(N) / vec3(M);
  vec3 sum = vec3(0);
  for (int i = 0; i < 8; i++) sum += flame(tri(Q, (vec3(c) + vec3(i & 1, (i >> 1) & 1, i >> 2) * .5 + .25) * s)).rgb;
  o = vec4(sum / 8., 1);
}`

export interface Wood {
  /** 兩端的位置、半徑（公尺） */
  a: readonly [number, number, number]
  b: readonly [number, number, number]
  r: number
  /** 冒多少木煤氣（0～1） */
  gas: number
}

export class Fire {
  readonly n: [number, number, number]
  readonly tiles: [number, number]
  /** 一格多大（公尺） */
  readonly h: number
  /** 縮小的亮度格子：排法跟大的不一樣 */
  readonly glow: Target
  readonly m: [number, number, number] = [16, 16, 8]
  readonly glowTiles: [number, number] = [4, 2]
  time = 0
  /** 炭火床多旺（0～1） */
  embers = 0
  /** 煙囪抽得多用力、有沒有在搧 */
  blow = 0
  puff: [number, number, number, number] = [0, 0, 0, 0]
  wind: [number, number, number, number] = [0, 0, 0, 0]

  /** 火的脾氣，調過的 */
  tune = { give: 14, rate: 7, rich: 0.9, heat: 2.2, soot: 6, fade: 4, lift: 17, curl: 1, gust: 4, swell: 0.02, crisp: 0.5, brisk: 0.3 }

  private kit: Kit
  private velocity: Pair
  private gas: Pair
  private spare: Target
  private spin: Target
  private solid: Target
  private diverge: Target
  private pressure: Target[]
  private solve: number
  private shaders: Record<'solid' | 'advect' | 'sharpen' | 'burn' | 'force' | 'curl' | 'diverge' | 'solve' | 'project' | 'light', Shader>
  /** 每根木柴的兩端，照明也用同一份 */
  readonly ends = { a: new Float32Array(LOGS * 4), b: new Float32Array(LOGS * 4), count: 0 }

  constructor(kit: Kit, detail: Detail) {
    this.kit = kit
    const { n, tiles, solve } = CELLS[detail]
    this.n = n
    this.tiles = tiles
    this.solve = solve
    this.h = (BOX.hi[0] - BOX.lo[0]) / n[0]
    const w = n[0] * tiles[0]
    const t = n[1] * tiles[1]
    this.velocity = new Pair(kit, w, t, 'half4')
    this.gas = new Pair(kit, w, t, 'half4')
    this.spare = kit.target(w, t, 'half4')
    this.spin = kit.target(w, t, 'half4', { linear: false })
    this.solid = kit.target(w, t, 'half4')
    this.diverge = kit.target(w, t, 'half1', { linear: false })
    this.pressure = [0, 1, 2].map(() => kit.target(w, t, 'half1', { linear: false }))
    this.glow = kit.target(this.m[0] * this.glowTiles[0], this.m[1] * this.glowTiles[1], 'half4')
    const make = (name: string, text: string) => kit.shader(`fire-${name}`, GRID + text)
    this.shaders = {
      solid: make('solid', SOLID),
      advect: make('advect', ADVECT),
      sharpen: make('sharpen', SHARPEN),
      burn: make('burn', BURN),
      force: make('force', FORCE),
      curl: make('curl', CURL),
      diverge: make('diverge', DIVERGE),
      solve: make('solve', SOLVE),
      project: make('project', PROJECT),
      light: make('light', LIGHT),
    }
  }

  /** 目前的木煤氣、溫度、碳粒，畫火焰時用 */
  get state() {
    return this.gas.from
  }

  setLogs(logs: readonly Wood[]) {
    const { a, b } = this.ends
    this.ends.count = Math.min(LOGS, logs.length)
    for (let i = 0; i < this.ends.count; i++) {
      const l = logs[i]
      a.set([...l.a, l.r], i * 4)
      b.set([...l.b, l.gas], i * 4)
    }
  }

  step(dt: number) {
    const { kit, shaders: s, h, tune } = this
    this.time += dt
    const grid = { N: this.n, tiles: this.tiles, h, lo: BOX.lo, dt, time: this.time, blow: this.blow }
    const k = dt / h
    kit.fill(s.solid, this.solid, { ...grid, logA: this.ends.a, logB: this.ends.b, count: this.ends.count })

    // 風帶著氣和它自己走
    for (const [q, sharp] of [[this.gas, tune.crisp], [this.velocity, tune.brisk]] as const) {
      kit.fill(s.advect, this.spare, { ...grid, V: this.velocity.from, Q: q.from, k })
      kit.fill(s.sharpen, q.to, { ...grid, V: this.velocity.from, Q: q.from, F: this.spare, k, sharp })
    }
    this.gas.swap()
    this.velocity.swap()

    kit.fill(s.burn, this.gas.to, { ...grid, Q: this.gas.from, G: this.solid, ...tune, embers: this.embers, puff: this.puff })
    this.gas.swap()
    kit.fill(s.curl, this.spin, { ...grid, V: this.velocity.from })
    kit.fill(s.force, this.velocity.to, { ...grid, V: this.velocity.from, Q: this.gas.from, G: this.solid, W: this.spin, ...tune, wind: this.wind })
    this.velocity.swap()

    // 氣體不會憑空變多：解壓力，把多出來的推開。從上一格的答案接著算，加上 Chebyshev 加速
    kit.fill(s.diverge, this.diverge, { ...grid, V: this.velocity.from, Q: this.gas.from, swell: tune.swell })
    let [old, now, next] = this.pressure
    const rho = 0.985
    let w = 1
    for (let i = 0; i < this.solve; i++) {
      w = i === 0 ? 1 : i === 1 ? 1 / (1 - (rho * rho) / 2) : 1 / (1 - (rho * rho * w) / 4)
      kit.fill(s.solve, next, { ...grid, P: now, O: i === 0 ? now : old, D: this.diverge, w })
      ;[old, now, next] = [now, next, old]
    }
    this.pressure = [old, now, next]
    kit.fill(s.project, this.velocity.to, { ...grid, V: this.velocity.from, P: now, G: this.solid })
    this.velocity.swap()
  }

  /** 把現在的火縮成一小份亮度，給 `glow` */
  light() {
    this.kit.fill(this.shaders.light, this.glow, { N: this.n, tiles: this.tiles, Q: this.gas.from, M: this.m, to: this.glowTiles })
  }
}
