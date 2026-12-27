// 煎培根的著色器。底圖（桌子、爐子、鍋子）是 Blender 一盞燈一盞燈算好的（`scripts/calm/bacon.py`），
// 這裡把它們加起來，再用同一顆鏡頭、同一份光畫會動的東西：培根、油、泡泡、火焰、筷子、蒸氣。
import { INNER, LONG, NU, NV, PAPER, PLATE, THICK, WIDE } from './cook'
import PLATES from './plates/plates.json'

// ───────────── 跟 bacon.py 一樣的數字 ─────────────
const PITCH = (46 * Math.PI) / 180
export const FAR = 1.5
export const COVER = 0.84
export const RATIO = 4 / 3
export const SPAN = [COVER, COVER / RATIO] as const
export const EYE = [0, FAR * Math.sin(PITCH), -0.012 + FAR * Math.cos(PITCH)] as const
export const UP = [0, Math.cos(PITCH), -Math.sin(PITCH)] as const
export const AHEAD = [0, -Math.sin(PITCH), -Math.cos(PITCH)] as const
export const KNOB = PLATES.knob as [number, number, number, number]
export const SUN = PLATES.sun as [number, number, number]
export { PLATES }

/** 高度圖蓋住的範圍：鍋子、盤子（中心 x、z、半徑） */
export const AREAS = { pan: [0, 0, 0.142], plate: [PLATE[0], PLATE[1], 0.125] } as const
/** 最多幾片：高度圖和位置貼圖的列數 */
export const MANY = 12

export const num = (v: number) => (Number.isInteger(v) ? v.toFixed(1) : String(+v.toFixed(6)))
export const vec = (v: readonly number[]) => `vec${v.length}(${v.map(num).join(', ')})`

const VIEW = `
uniform vec4 view;
const vec3 EYE = ${vec(EYE)}, UP = ${vec(UP)}, AHEAD = ${vec(AHEAD)}, SUN = ${vec(SUN)};
const float FAR = ${num(FAR)};
const float PI = 3.14159265;
vec4 project(vec3 p) {
  vec3 d = p - EYE;
  float z = dot(d, AHEAD);
  return vec4((FAR * d.x - view.x * z) / view.z, (FAR * dot(d, UP) - view.y * z) / view.w, (3.3 * z - 3.64) / 1.9, z);
}
/** 畫面上的一點往外看的方向（還沒縮成一） */
vec3 way(vec2 P) { return AHEAD * FAR + vec3(P.x, 0, 0) + UP * P.y; }
/** 看到的那一點，高度是 y */
vec3 drop(vec2 P, float y) { vec3 d = way(P); return EYE + d * ((y - EYE.y) / d.y); }
vec2 onPlate(vec2 P) { vec2 q = P / ${vec(SPAN)} + .5; return vec2(q.x, 1. - q.y); }
`

/** 房間的光：平均照在一個面上的亮度（九個係數），還有往某個方向看到什麼（越粗糙越糊） */
const LIGHT = `
uniform vec3 sh[9];
uniform sampler2D env;
uniform vec3 sunLight;
vec3 glowOn(vec3 n) {
  return max(vec3(0), sh[0] * .282095 + sh[1] * (.488603 * n.y) + sh[2] * (.488603 * n.z) + sh[3] * (.488603 * n.x)
    + sh[4] * (1.092548 * n.x * n.y) + sh[5] * (1.092548 * n.y * n.z) + sh[6] * (.315392 * (3. * n.z * n.z - 1.))
    + sh[7] * (1.092548 * n.x * n.z) + sh[8] * (.546274 * (n.x * n.x - n.y * n.y))) / PI;
}
vec3 envLevel(vec2 q, float k) {
  // 每一級糊一倍、小一半，排在同一張圖裡
  float s = exp2(-k), x = k < .5 ? 0. : 256. / 384., y = k < .5 ? 0. : 1. - exp2(1. - k);
  vec2 size = k < .5 ? vec2(256. / 384., 1.) : vec2(256. * s / 384., s);
  vec2 inset = vec2(.5) / (256. * s);
  return textureLod(env, vec2(x, y) + clamp(q, inset, 1. - inset) * size, 0.).rgb;
}
vec3 look(vec3 d, float lod) {
  float below = smoothstep(.02, -.25, d.y);
  d.y = max(d.y, .0);
  d /= abs(d.x) + abs(d.y) + abs(d.z) + 1e-5;
  vec2 q = vec2(d.x + d.z, d.x - d.z) * .5 + .5;
  lod = clamp(lod, 0., 5.);
  float k = floor(lod);
  return mix(envLevel(q, k), envLevel(q, min(k + 1., 5.)), lod - k) * (1. - .85 * below);
}
float lodOf(float rough) { return clamp(log2(rough * rough * 115. + 1e-3), 0., 5.); }
/** 太陽的反光（GGX） */
float shine(vec3 n, vec3 v, float rough) {
  vec3 h = normalize(v + SUN);
  float a = rough * rough, d = dot(n, h);
  float k = d * d * (a * a - 1.) + 1.;
  float f = .04 + .96 * pow(1. - max(dot(v, h), 0.), 5.);
  return d <= 0. ? 0. : a * a / (PI * k * k) * f * .25 / max(.18, dot(n, v)) * smoothstep(0., .12, dot(n, SUN));
}
`

/** 鍋子裡面那一點有多高 */
const WALL = `
float wall(float r) {
${INNER.slice(1)
  .map(([r1, y1], i) => {
    const [r0, y0] = INNER[i]
    return `  if (r < ${num(r1)}) return ${num(y0)} + (r - ${num(r0)}) * ${num((y1 - y0) / (r1 - r0))};`
  })
  .join('\n')}
  return 0.;
}`

const RAMP = `
vec3 hex(int c) { vec3 s = vec3(c >> 16 & 255, c >> 8 & 255, c & 255) / 255.; return pow(s, vec3(2.2)); }
`

/** 筷子擋住的陽光：兩根細長的棍子 */
const STICKS = `
uniform vec4 stickA[2], stickB[2];
float sticks(vec3 p) {
  float s = 1.;
  for (int i = 0; i < 2; i++) {
    if (stickA[i].w <= 0.) continue;
    // 往太陽走的線，離筷子最近的時候有多近
    vec3 a = stickA[i].xyz - p, d = stickB[i].xyz - stickA[i].xyz;
    float dd = dot(d, d), ds = dot(d, SUN), as = dot(a, SUN), ad = dot(a, d);
    float k = clamp((as * ds - ad) / max(dd - ds * ds, 1e-6), 0., 1.);
    vec3 c = a + d * k;
    float t = dot(c, SUN);
    if (t < 0.) continue;
    float far = length(c - SUN * t);
    s *= 1. - stickA[i].w * .85 * smoothstep(.0052 + t * .012, .0022 - t * .012, far);
  }
  return s;
}
`

// ───────────── 房間的反射：一級一級糊掉 ─────────────

export const ENV = `
in vec2 uv; out vec4 o;
uniform sampler2D sky, lamp, sun;
uniform vec3 skyLight, lampLight, sunLight;
void main() { o = vec4(texture(sky, uv).rgb * skyLight + texture(lamp, uv).rgb * lampLight + texture(sun, uv).rgb * sunLight, 1); }`

export const SOFTEN = `
in vec2 uv; out vec4 o;
uniform sampler2D from; uniform float level;
void main() {
  // 從上一級取 13 點
  float s = exp2(1. - level), x = level < 1.5 ? 0. : 256. / 384., y = level < 1.5 ? 0. : 1. - exp2(2. - level);
  vec2 size = level < 1.5 ? vec2(256. / 384., 1.) : vec2(256. * s / 384., s);
  vec2 px = vec2(1) / (256. * s);
  vec3 c = vec3(0); float n = 0.;
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    float w = exp(-float(i * i + j * j) * .32);
    vec2 q = clamp(uv + vec2(i, j) * px * 1.25, px * .5, 1. - px * .5);
    c += textureLod(from, vec2(x, y) + q * size, 0.).rgb * w; n += w;
  }
  o = vec4(c / n, 1);
}`

// ───────────── 培根 ─────────────

const SHEET = `
layout(location = 0) in vec3 at;
uniform highp sampler2D nodes, cooked, crisp;
uniform int slot; uniform float flip, seed;
vec4 bend(float f) { float a = 1. - f, b = f * f, c = b * f; return vec4(a * a * a, 3. * c - 6. * b + 4., -3. * c + 3. * b + 3. * f + 1., c) / 6.; }
vec4 slope(float f) { float a = 1. - f; return vec4(-a * a, 3. * f * f - 4. * f, -3. * f * f + 2. * f + 1., f * f) * .5; }
void sheet(vec2 st, out vec3 p, out vec3 du, out vec3 dv, out vec4 c) {
  vec2 g = st * ${vec([NU - 1, NV - 1])};
  ivec2 i = ivec2(min(g, ${vec([NU - 1.001, NV - 1.001])}));
  vec2 f = g - vec2(i);
  vec4 x = bend(f.x), y = bend(f.y), dx = slope(f.x), dy = slope(f.y);
  p = du = dv = vec3(0); c = vec4(0);
  for (int b = 0; b < 4; b++) for (int a = 0; a < 4; a++) {
    ivec2 k = i + ivec2(a - 1, b - 1);
    // 邊緣外面的點用對稱的補，邊才不會縮進去
    ivec2 e = clamp(k, ivec2(0), ivec2(${NU - 1}, ${NV - 1}));
    ivec2 m = 2 * e - k;
    vec3 q = texelFetch(nodes, ivec2(e.x, e.y + slot * ${NV}), 0).xyz;
    if (e != k) q = 2. * q - texelFetch(nodes, ivec2(m.x, m.y + slot * ${NV}), 0).xyz;
    p += q * x[a] * y[b]; du += q * dx[a] * y[b]; dv += q * x[a] * dy[b];
    c += texelFetch(cooked, ivec2(e.x, e.y + slot * ${NV}), 0) * x[a] * y[b];
  }
  // 煎過以後的皺摺：格子之間的小起伏
  float h = smoothstep(.12, .95, max(c.x, c.y));
  if (h > 0.) {
    vec2 q = st * vec2(6.6, 1.27) * .62 + seed, z = vec2(.016, 0);
    float w0 = textureLod(crisp, q, 4.2).r, w1 = textureLod(crisp, q + z.xy, 4.2).r, w2 = textureLod(crisp, q + z.yx, 4.2).r;
    vec3 n = normalize(cross(dv, du));
    float k = .0065 * h;
    p += n * (w0 - .5) * k;
    du += n * (w1 - w0) / z.x * (6.6 * .62 / ${num(NU - 1)}) * k;
    dv += n * (w2 - w0) / z.x * (1.27 * .62 / ${num(NV - 1)}) * k;
  }
}
`

/** 從正上方看培根有多高（給影子和油用） */
export const HEIGHT_VERT = `#version 300 es
precision highp float; precision highp int;
${SHEET}
uniform vec3 area; uniform float base;
out float high; out float greasy;
void main() {
  vec3 p, du, dv; vec4 c;
  sheet(at.xy, p, du, dv, c);
  high = p.y - base + ${num(THICK / 2)};
  greasy = c.z;
  gl_Position = vec4((p.x - area.x) / area.z, (p.z - area.y) / area.z, -clamp(p.y * 3., -1., 1.), 1);
}`

export const HEIGHT_FRAG = `
in float high; in float greasy; out vec4 o;
void main() { o = vec4(max(high, 0.0001), 1, greasy, 1); }`

/** 從高度圖算影子：紅、綠是鍋底（盤底）的陽光和天光，藍、白是培根上面的 */
export const SHADE = `
in vec2 uv; out vec4 o;
uniform sampler2D pile; uniform vec3 area; uniform float base;
const vec3 SUN = ${vec(SUN)};
${WALL}
float H(vec2 q) { vec4 h = textureLod(pile, (q - area.xy) / (2. * area.z) + .5, 0.); return h.g > .5 ? h.r : -.02; }
void main() {
  vec2 q = area.xy + (uv * 2. - 1.) * area.z;
  vec4 h = textureLod(pile, uv, 0.);
  bool pan = base > -.05;
  float low = pan ? wall(min(length(q), .1318)) : 0., top = h.g > .5 ? h.r : low;
  vec2 L = normalize(SUN.xz);
  float rise = SUN.y / length(SUN.xz);
  float a = 1., b = 1.;
  for (int i = 1; i <= 14; i++) {
    float t = float(i * i) * .00026 + .0004;
    vec2 p = q + L * t;
    float k = H(p), soft = .0005 + t * .05;
    a = min(a, clamp((low + rise * t - k) / soft + .5, 0., 1.));
    if (pan) { float r = length(p); if (r > .1) k = max(k, r < .134 ? wall(min(r, .1318)) : r < .1355 ? .0465 : -1.); }
    b = min(b, clamp((top + .0006 + rise * t - k) / soft + .5, 0., 1.));
  }
  // 天光：八個方向，看被旁邊的東西擋掉多少
  float s = 0., u = 0.;
  for (int i = 0; i < 8; i++) {
    float w = (float(i) + .5) * .785398;
    vec2 d = vec2(cos(w), sin(w));
    float m = 0., n = 0.;
    for (int j = 0; j < 4; j++) {
      float t = j == 0 ? .0018 : j == 1 ? .0048 : j == 2 ? .011 : .024;
      float k = H(q + d * t);
      m = max(m, (k - low) / t); n = max(n, (k - top) / t);
    }
    s += m / sqrt(1. + m * m); u += n / sqrt(1. + n * n);
  }
  o = vec4(a, 1. - s / 8., b, 1. - u / 8.);
}`

/** 陽光和天光各剩多少 */
const SHADED = `
uniform sampler2D pile, shade; uniform vec3 area;
vec4 shadeAt(vec2 xz) {
  vec2 q = (xz - area.xy) / (2. * area.z) + .5;
  return any(greaterThan(abs(q - .5), vec2(.498))) ? vec4(1) : textureLod(shade, q, 0.);
}
`

export const STRIP_VERT = `#version 300 es
precision highp float; precision highp int;
${VIEW}${SHEET}
out vec3 P, N, T, B; out vec2 st; out vec4 state; out float side, rim;
void main() {
  vec3 p, du, dv; vec4 c;
  sheet(at.xy, p, du, dv, c);
  vec3 n = normalize(cross(dv, du));
  vec3 t = normalize(du), b = normalize(dv);
  // 邊緣是圓的：上下兩面在那裡收在一起
  float ex = min(at.x, 1. - at.x) * ${num(LONG)}, ey = min(at.y, 1. - at.y) * ${num(WIDE)};
  float e = min(ex, ey), k = 1. - clamp(e / .0013, 0., 1.);
  vec3 away = ey < ex ? b * (at.y < .5 ? -1. : 1.) : t * (at.x < .5 ? -1. : 1.);
  float thick = ${num(THICK / 2)} * mix(1., .72, smoothstep(.2, 1.1, max(c.x, c.y)));
  p += n * at.z * thick * sqrt(max(0., 1. - k * k));
  N = normalize(n * at.z * sqrt(max(.02, 1. - k * k)) + away * k);
  P = p; T = t; B = b; st = at.xy; state = c; side = at.z; rim = k;
  gl_Position = project(p);
}`

export const STRIP_FRAG = `
in vec3 P, N, T, B; in vec2 st; in vec4 state; in float side, rim; out vec4 o;
uniform sampler2D raw, data, crisp;
uniform float row, flip, seed, time, hot, base;
${VIEW}${LIGHT}${SHADED}${STICKS}${RAMP}
vec2 rand2(vec2 p) { vec3 q = fract(p.xyx * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
/** 一層小泡泡：回傳哪一邊凸（法線的斜度）、是不是泡泡、離中心多遠 */
vec4 froth(vec2 p, float t, float crowd) {
  vec2 c = floor(p), f = p - c;
  vec4 r = vec4(0);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(i, j), h = rand2(c + g);
    float a = h.x * 9. + t * (.35 + .9 * h.y), life = fract(a);
    if (fract(h.y * 17. + floor(a) * .618) > crowd) continue;
    float size = (.16 + .34 * fract(h.x * 31.)) * smoothstep(0., .3, life);
    vec2 d = f - g - .5 - (h - .5) * .6;
    float k = length(d) / size;
    if (k < 1.) r = vec4(d / size, 1., k);
  }
  return r;
}
vec3 stages(float t, vec3 a, vec3 b, vec3 c, vec3 d) {
  return t < .34 ? a : t < .70 ? mix(a, b, smoothstep(.34, .70, t)) : t < 1.12 ? mix(b, c, smoothstep(.70, 1.12, t)) : mix(c, d, smoothstep(1.12, 1.75, t));
}
void main() {
  vec3 V = normalize(EYE - P), n = normalize(N);
  if (dot(n, V) < 0.) n = normalize(n - V * dot(n, V) * 1.02);
  float own = side > 0. ? state.x : state.y, other = side > 0. ? state.y : state.x, wet = state.z;
  vec2 t = vec2(flip > .5 ? 1. - st.x : st.x, (row + clamp(st.y, .006, .994)) / 5.);
  vec3 photo = texture(raw, t).rgb;
  vec2 d = texture(data, t).rg;
  float fat = d.r, fine = d.g * 2.;
  vec2 g = st * vec2(6.6, 1.27) + seed + (side > 0. ? 0. : .37);
  float lump = texture(crisp, g).r;
  float patchy = textureLod(crisp, g * .19 + .31, 2.).r - .5, mid = textureLod(crisp, g * .47 + .7, 2.).r - .5;

  // 上色不均勻：凸的、邊邊、油花交界先焦
  float ready = smoothstep(.02, .5, own);
  float edge = smoothstep(.0045, .0, min(min(st.y, 1. - st.y) * ${num(WIDE)}, min(st.x, 1. - st.x) * ${num(LONG)}));
  float tone = own + ready * (patchy * .85 + mid * .75 + (lump - .5) * .30 + edge * .22 - .07) + smoothstep(1.1, 2., other) * (.35 + edge * .9 + patchy);
  vec3 lean = stages(tone, hex(0xAC6353), hex(0x893C2A), hex(0x5C2618), hex(0x140A07));
  vec3 rind = stages(tone, hex(0xDCC1A6), hex(0xD19E70), hex(0xAC6430), hex(0x1C0E07));
  // 肥肉煮了先變透明，看得到底下的黑鍋
  float clear = smoothstep(.05, .32, own) * (1. - smoothstep(.55, .95, own));
  rind *= mix(vec3(1), vec3(.80, .74, .66), clear);
  vec3 done = mix(lean, rind, smoothstep(.25, .75, fat)) * mix(1., clamp(fine, .5, 1.4), .55);
  // 邊邊一圈先脆掉、變深
  float crust = smoothstep(.0032, .0, min(min(st.y, 1. - st.y) * ${num(WIDE)}, min(st.x, 1. - st.x) * ${num(LONG)}) - .0016 * lump) * smoothstep(.42, .95, own + patchy * .5);
  done = mix(done, hex(0x74301A) * (.6 + .8 * lump), crust * .75);
  // 肉凹下去的地方卡著焦掉的油渣
  done *= mix(1., .55 + .9 * smoothstep(.22, .55, lump), smoothstep(.45, 1., tone) * .75);
  vec3 grey = mix(photo, photo * vec3(.78, .74, .70) + vec3(.085, .066, .055), smoothstep(.0, .17, own));
  vec3 color = mix(grey, done, smoothstep(.10, .40, tone));

  // 疙瘩的起伏
  float amp = mix(.0003, .00095, smoothstep(.15, .9, own));
  vec2 z = vec2(1. / 384., 0);
  float h0 = lump + (fine - 1.) * .10;
  float hx = texture(crisp, g + z.xy).r - lump, hy = texture(crisp, g + z.yx).r - lump;
  n = normalize(n - (T * hx * 6.6 / ${num(LONG)} + B * hy * 1.27 / ${num(WIDE)}) / z.x * amp * (1. - rim));

  // 影子：這一點有多高，就取鍋底或最上面那一層的
  vec4 k = shadeAt(P.xz);
  vec4 pileAt = textureLod(pile, (P.xz - area.xy) / (2. * area.z) + .5, 0.);
  float up = pileAt.g > .5 ? smoothstep(-.0045, -.0012, P.y - base - pileAt.r) : 1.;
  float sunny = mix(k.r * .25, k.b, up) * sticks(P + n * .001), ao = mix(k.g * .45, k.a, up);
  ao *= mix(.55, 1., smoothstep(-.6, .4, n.y));

  // 不亮的部分：肥肉透光，光會從背面透過來
  float thin = mix(.10, .55, fat) * (1. - .75 * smoothstep(.6, 1.2, own));
  float NL = dot(n, SUN), wrap = .18 + .35 * thin;
  vec3 light = glowOn(n) * ao + sunLight / PI * sunny * max(0., (NL + wrap) / (1. + wrap)) ;
  vec3 through = glowOn(-n) * ao * .5 + sunLight / PI * sunny * max(0., -NL + .25) * .8;
  vec3 c = color * light + pow(color, vec3(1.45)) * through * thin;

  // 表面的油
  float oily = smoothstep(.03, .25, max(own, other)) * (1. - .45 * smoothstep(.9, 1.6, own));
  float rough = mix(.40, .17, oily) + .16 * smoothstep(.6, 1.1, own) + .06 * (1. - lump);
  vec3 R = reflect(-V, n);
  float f = .04 + (max(1. - rough, .04) - .04) * pow(1. - max(dot(n, V), 0.), 5.);
  float hole = clamp(ao * 1.15 - .1, 0., 1.);
  c += look(R, lodOf(rough)) * f * hole * mix(.6, .72, oily) + sunLight * shine(n, V, rough) * sunny;
  // 油薄薄一層蓋在上面，很亮很小的光點
  if (oily > .05) {
    vec3 m = normalize(n + (T * (textureLod(crisp, g * 2.3 + time * .02, 1.).r - .5) + B * (textureLod(crisp, g * 2.3 + .5 - time * .017, 1.).r - .5)) * .5 * oily);
    c += look(reflect(-V, m), .6) * .028 * oily * hole + sunLight * shine(m, V, .10) * sunny * .22 * oily;
  }
  // 底下煎出來的油從邊邊冒上來，在表面一直冒細泡
  float fizz = smoothstep(.12, .45, hot) * smoothstep(.05, .28, max(own, other)) * smoothstep(.0, .35, wet) * smoothstep(1.35, 1., own);
  if (fizz > .02 && FROTH > 0) {
    vec2 mm = st * ${vec([LONG * 1000, WIDE * 1000])};
    float pool = textureLod(crisp, g * .31 + vec2(time * .004, .2), 3.).r + .35 * edge;
    float crowd = fizz * smoothstep(.46, .70, pool) * .8;
    vec4 a = froth(mm / 1.25 + seed * 9., time, crowd), b = froth(mm / 2.3 + seed * 5. + 7., time * .8, crowd * .55);
    vec4 z = b.z > .5 ? b : a;
    if (z.z > .5) {
      vec3 m = normalize(n * sqrt(max(.05, 1. - z.w * z.w)) + T * z.x + B * z.y);
      float ring = smoothstep(.55, 1., z.w);
      c = mix(c, c * .82 + light * vec3(.30, .25, .20) * (.35 + ring), .75);
      c += look(reflect(-V, m), .4) * (.035 + .10 * ring * ring) * hole + sunLight * shine(m, V, .14) * sunny * .8;
    }
  }
  o = vec4(max(c, 0.), 1);
}`

// ───────────── 底圖：桌子、爐子、鍋子和裡面的油 ─────────────

const S = PLATES.scale
export const BASE = `
in vec2 uv; out vec4 o;
uniform sampler2D sun, sky, lamp, flame, mask, knob, crisp, pileB, shadeB;
uniform vec3 skyW, lampW, flameW;
uniform float oil, crumbs, hot, time, turn, greasy;
${VIEW}${LIGHT}${SHADED}${STICKS}${WALL}
const vec4 KNOB = ${vec(KNOB)};
const vec3 TINT[3] = vec3[3](${PLATES.knobTint.map((t) => vec(t)).join(', ')});
vec3 dial(vec2 q) {
  float f = fract(turn) * 48., i = floor(f), n = mod(i + 1., 48.);
  vec2 cell = vec2(1. / 8., 1. / 6.);
  q = clamp(q, .012, .988);
  return mix(textureLod(knob, (vec2(mod(i, 8.), floor(i / 8.)) + q) * cell, 0.).rgb, textureLod(knob, (vec2(mod(n, 8.), floor(n / 8.)) + q) * cell, 0.).rgb, f - i);
}
/** 油面的斜度：幾道不同方向的小波加起來，再扭一下，看不出規律 */
vec2 swell(vec2 p, float busy) {
  p += (vec2(textureLod(crisp, p * 1.7, 5.).r, textureLod(crisp, p * 1.7 + .5, 5.).r) - .5) * .05;
  const vec4 W[7] = vec4[7](vec4(.80, .60, 118., 1.1), vec4(-.42, .91, 155., -1.4), vec4(.97, -.24, 214., 1.9), vec4(.31, .95, 287., 2.6), vec4(-.88, .47, 365., -3.3), vec4(.62, -.78, 498., 4.7), vec4(-.12, -.99, 640., 6.1));
  vec2 s = vec2(0);
  for (int i = 0; i < 7; i++) s += W[i].xy * cos(dot(W[i].xy, p) * W[i].z + time * W[i].w * (1. + busy) + float(i) * 2.3) * (i < 3 ? .011 : .007 * busy);
  return s;
}
void main() {
  vec2 P = view.xy + (uv * 2. - 1.) * view.zw, q = onPlate(P);
  vec3 a = texture(sun, q).rgb * ${num(S.sun)}, b = texture(sky, q).rgb * ${num(S.sky)}, c = texture(lamp, q).rgb * ${num(S.lamp)}, d = texture(flame, q).rgb * ${num(S.flame)};
  vec3 m = texture(mask, q).rgb;
  // 旋鈕
  vec2 k = (vec2(q.x, 1. - q.y) - KNOB.xy) / KNOB.zw;
  if (all(greaterThan(k, vec2(0))) && all(lessThan(k, vec2(1)))) {
    vec3 g = dial(vec2(k.x, 1. - k.y));
    float e = smoothstep(1., .9, length(k * 2. - 1.));
    a = mix(a, g.r * TINT[0] * ${num(S.sun)}, e); b = mix(b, g.g * TINT[1] * ${num(S.sky)}, e); c = mix(c, g.b * TINT[2] * ${num(S.lamp)}, e);
  }
  vec3 add = vec3(0);
  if (m.r > .01) {
    // 看到的是鍋子裡面的哪一點：鍋底是平的，鍋壁往上翹，來回修幾次
    vec3 X = drop(P, 0.);
    float r = length(X.xz), y = 0.;
    for (int i = 0; i < 5; i++) { y = mix(y, r > .1318 ? .0465 : wall(r), .7); X = drop(P, y); r = length(X.xz); }
    vec4 h = shadeAt(X.xz);
    float lit = h.r * sticks(X);
    vec2 u = (X.xz - area.xy) / (2. * area.z) + .5;
    float near = textureLod(pile, u, 4.6).g, close = textureLod(pile, u, 3.).g;
    // 油：從培根旁邊慢慢漫開，鍋底不是真的平，會積成一灘一灘
    float lay = textureLod(crisp, X.xz * 2.3 + .2, 5.).r;
    float film = smoothstep(.02, .30, oil * 1.65 + near * .75 * smoothstep(.0, .3, oil) - lay * .62 - .30 * smoothstep(.05, .1, r) * (1. - oil)) * smoothstep(.1098, .1035, r);
    vec3 dry = a * lit * sunLight / ${vec(PLATES.sunLight)} + b * skyW * h.g + c * lampW * h.g;
    // 油蓋住的地方：鐵的反光不見了，剩深色的底和油面的倒影
    vec3 soak = mix(vec3(1), vec3(.40, .34, .27), film);
    // 渣渣：培根旁邊最多
    float speck = textureLod(crisp, X.xz * 13., 1.).r, dust = textureLod(crisp, X.xz * 5.3 + .4, 3.).r;
    float bit = smoothstep(.80 - .26 * crumbs, .86 - .26 * crumbs, speck * .75 + dust * .40) * smoothstep(.02, .3, near + crumbs * .5) * film;
    vec3 wetLook = dry * soak;
    // 焦香的褐色油底
    wetLook += film * vec3(.020, .0085, .0022) * smoothstep(.15, .9, crumbs + oil * .4) * (glowOn(vec3(0, 1, 0)) * h.g + sunLight / PI * lit * SUN.y) * (1. + near);
    wetLook = mix(wetLook, vec3(.050, .020, .008) * (glowOn(vec3(0, 1, 0)) * h.g + sunLight / PI * lit * SUN.y), bit * .8);
    vec3 v = -normalize(way(P));
    // 油面的起伏：滾動、培根旁邊的弧面
    float busy = (.2 + 1.9 * near) * hot + .08;
    vec2 climb = vec2(textureLod(pile, u + vec2(.006, 0), 2.6).g - textureLod(pile, u - vec2(.006, 0), 2.6).g, textureLod(pile, u + vec2(0, .006), 2.6).g - textureLod(pile, u - vec2(0, .006), 2.6).g);
    vec3 n = normalize(vec3(0, 1, 0) - vec3(climb.x, 0, climb.y) * .55 + vec3(1, 0, 0) * swell(X.xz, busy).x + vec3(0, 0, 1) * swell(X.xz, busy).y);
    vec3 R = reflect(-v, n);
    float f = .035 + .965 * pow(1. - max(dot(n, v), 0.), 5.);
    vec3 top = look(R, .7) * f * mix(.35, 1., h.g) * 1.25 + sunLight * shine(n, v, .09) * lit;
    vec3 inside = mix(dry, wetLook + top, film);
    // 鍋壁上濺到的油：一點一點的
    float fleck = smoothstep(.58, .72, textureLod(crisp, vec2(atan(X.z, X.x) * .125, y * 1.3) * 11., 1.6).r) * smoothstep(.109, .114, r) * smoothstep(.044, .02, y) * oil;
    inside *= 1. - .35 * fleck;
    inside += look(reflect(-v, normalize(vec3(-X.x, .07, -X.z))), 5.) * .03 * fleck;
    add = inside;
  }
  // 盤子、紙巾：培根的影子、滲出來的油
  float shadeP = 1., aoP = 1.; vec3 stain = vec3(1);
  if (m.g > .01) {
    vec3 X = drop(P, ${num(PAPER)});
    vec2 u = (X.xz - ${vec(PLATE)}) / ${num(AREAS.plate[2] * 2)} + .5;
    if (all(greaterThan(u, vec2(0))) && all(lessThan(u, vec2(1)))) {
      vec4 h = textureLod(shadeB, u, 0.);
      shadeP = h.r; aoP = h.g;
      float soak = smoothstep(.12, .75, textureLod(pileB, u, 4.2).g + .35 * (textureLod(crisp, u * 3., 3.).r - .5)) * greasy;
      stain = mix(vec3(1), vec3(.80, .66, .44), soak * .8);
    }
  }
  // 火光：不鏽鋼盤上的倒影是一條一條的，跟著火苗抖
  vec3 F = drop(P, -.033);
  float ray = atan(F.z, F.x) * 36. / (2. * PI), tongue = floor(ray), part = abs(fract(ray) - .5) * 2.;
  float dance = .75 + .35 * sin(time * (13. + fract(tongue * .618) * 8.) + tongue * 2.4) * sin(time * 5.3 + tongue);
  d *= mix(1., .20 + 1.5 * pow(1. - part, 2.) * dance, smoothstep(.13, .118, length(F.xz)));
  float st = m.r < .5 ? sticks(drop(P, m.g > .5 ? ${num(PAPER)} : m.b > .5 ? .04 : ${num(-0.098)})) : 1.;
  vec3 rest = (a * shadeP * st * sunLight / ${vec(PLATES.sunLight)} + b * skyW * aoP + c * lampW * aoP) * stain + d * flameW;
  o = vec4(mix(rest, add + d * flameW, m.r), 1);
}`

// ───────────── 只寫深度的鍋子：擋住後面的培根和火焰 ─────────────

export const PROXY_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 at;
${VIEW}
void main() { gl_Position = project(at); }`
export const PROXY_FRAG = `out vec4 o; void main() { o = vec4(0); }`

// ───────────── 瓦斯火 ─────────────

export const FLAME_VERT = `#version 300 es
precision highp float; precision highp int;
${VIEW}
uniform float time, gas;
out vec2 q; out float fade;
float rnd(float n) { return fract(sin(n * 91.7) * 43758.5); }
void main() {
  // 一圈三十六個火孔，每個是一條往外彎、最後往上翹的帶子
  float id = float(gl_InstanceID), s = float(gl_VertexID / 2) / 11., e = gl_VertexID % 2 == 0 ? -1. : 1.;
  float a = (id + .5) / 36. * 6.283185 + .012 * sin(time * 9. + id * 2.7);
  float dance = .93 + .07 * sin(time * (17. + rnd(id) * 9.) + id * 7.) * sin(time * 7.3 + id * 3.1);
  float reach = (.030 + .076 * gas) * dance * (.94 + .12 * rnd(id + 4.));
  reach *= 1. - .22 * smoothstep(.93, .98, dot(vec2(cos(a), sin(a)), vec2(${num(Math.cos((152 * Math.PI) / 180))}, ${num(Math.sin((152 * Math.PI) / 180))})));
  float r = .035 + reach * s;
  // 碰到鍋底就貼著往外，超過鍋邊再往上捲
  float y = -.0235 + .0165 * smoothstep(0., .5, s) * (.35 + .65 * min(1., gas * 2.2)) + max(0., r - .1175) * 1.5;
  float w = (.0024 + .0022 * sin(min(1., s * 1.15) * 3.14159)) * (1. - s * s * .75) * (.8 + .3 * gas);
  vec3 out_ = vec3(cos(a), 0, sin(a)), side = vec3(-sin(a), 0, cos(a));
  vec3 p = out_ * r + vec3(0, y, 0) + side * e * w * 1.6 + vec3(0, e * w * .55, 0);
  q = vec2(e, s); fade = dance;
  gl_Position = project(p);
}`
export const FLAME_FRAG = `
in vec2 q; in float fade; out vec4 o;
uniform float gas, bright;
void main() {
  float s = q.y, x = abs(q.x);
  // 裡面短短一截是亮的藍白色；外面藍紫，看得到的是從鍋邊竄出來的那一段
  float tip = smoothstep(1., .82, s);
  float core = smoothstep(.62, .0, x) * smoothstep(.46, .16, s) * smoothstep(0., .05, s);
  float skin = smoothstep(1., .78, x) * smoothstep(.35, .80, x) * tip * smoothstep(.02, .2, s);
  float body = smoothstep(1., .2, x) * tip;
  vec3 c = vec3(.16, .50, 1.) * core * 2.4 + vec3(.05, .19, .95) * skin * 1.1 + vec3(.04, .13, .75) * body * .55;
  o = vec4(c * smoothstep(0., .12, gas) * fade * bright, 0);
}`

// ───────────── 油泡 ─────────────

export const BUBBLE_VERT = `#version 300 es
precision highp float; precision highp int;
uniform highp sampler2D dots;
${VIEW}
out vec2 q; flat out vec4 it; out vec3 C;
void main() {
  vec4 a = texelFetch(dots, ivec2(gl_InstanceID % 128, gl_InstanceID / 128 * 2), 0);
  it = texelFetch(dots, ivec2(gl_InstanceID % 128, gl_InstanceID / 128 * 2 + 1), 0);
  q = vec2(gl_VertexID % 2, gl_VertexID / 2) * 2. - 1.;
  q *= 1.08;
  C = a.xyz;
  vec3 p = a.xyz + (vec3(q.x, 0, 0) + UP * q.y) * a.w;
  gl_Position = a.w <= 0. ? vec4(2, 2, 2, 1) : project(p);
  gl_Position.z -= .0004;
}`
export const BUBBLE_FRAG = `
in vec2 q; flat in vec4 it; in vec3 C; out vec4 o;
${VIEW}${LIGHT}
void main() {
  float r2 = dot(q, q);
  if (r2 > 1.) discard;
  // 半顆球：從前面看到的那一點的法線
  float z = sqrt(1. - r2);
  vec3 n = vec3(q.x, 0, 0) + UP * q.y - AHEAD * z;
  if (n.y < -.02) discard;
  vec3 V = -AHEAD;
  float rim = 1. - z, f = .06 + .94 * pow(rim, 4.);
  vec3 back = normalize(vec3(-q.x, 0, 0) * .8 - UP * q.y * .8 - AHEAD * z);
  vec3 c = look(reflect(-V, n), .3) * f * 1.5 + look(reflect(-V, back), 1.2) * .10 + sunLight * (shine(n, V, .16) * 1.6 + shine(back, V, .2) * .5) * it.y;
  // 薄膜邊緣把後面壓暗、帶一點油的黃
  float edge = smoothstep(.40, 1., r2);
  c += vec3(.20, .135, .075) * (glowOn(vec3(0, 1, 0)) + sunLight * .12 * it.y) * (.18 + .85 * edge) * it.z;
  float a = (.12 + .5 * edge) * it.x;
  o = vec4(c * it.x, a);
}`

// ───────────── 筷子 ─────────────

export const STICK_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 at;
${VIEW}
uniform vec4 stickA[2], stickB[2];
out vec3 P, N; out float along;
void main() {
  vec3 a = stickA[gl_InstanceID].xyz, d = stickB[gl_InstanceID].xyz - a;
  vec3 z = normalize(d), x = normalize(cross(z, vec3(0, 1, 0))), y = cross(x, z);
  float r = mix(.0018, .0041, smoothstep(0., .30, at.z * length(d)));
  N = x * at.x + y * at.y;
  P = a + d * at.z + N * r;
  if (at.z <= 0.) N = normalize(N - z);
  along = at.z * length(d);
  gl_Position = project(P);
}`
export const STICK_FRAG = `
in vec3 P, N; in float along; out vec4 o;
uniform sampler2D crisp; uniform float show;
${VIEW}${LIGHT}
void main() {
  vec3 n = normalize(N), V = normalize(EYE - P);
  float grain = texture(crisp, vec2(along * 2.4, atan(n.x, n.y) * .5)).r + texture(crisp, vec2(along * .7, atan(n.x, n.y) * 1.3)).r;
  vec3 color = mix(vec3(.44, .235, .092), vec3(.62, .37, .16), smoothstep(.7, 1.3, grain));
  // 夾東西的那一頭吸了油，深一點
  color *= mix(vec3(.46, .36, .28), vec3(1), smoothstep(.01, .10, along));
  float rough = mix(.24, .42, smoothstep(.01, .15, along));
  vec3 c = color * (glowOn(n) + sunLight / PI * max(0., dot(n, SUN)));
  float f = .04 + (max(1. - rough, .04) - .04) * pow(1. - max(dot(n, V), 0.), 5.);
  c += look(reflect(-V, n), lodOf(rough)) * f + sunLight * shine(n, V, rough);
  o = vec4(c * show, show);
}`

// ───────────── 蒸氣 ─────────────

/** 蒸氣的濃度跟著一片會轉的風飄；`from` 是上一格 */
export const STEAM = `
in vec2 uv; out vec4 o;
uniform sampler2D from, crisp; uniform float dt, time; uniform vec4 zone;
uniform vec4 pots[24]; uniform int count;
/** 幾道會轉的小漩渦（流函數的旋度，不會憑空變多變少） */
vec2 whirl(vec2 p, float t) {
  p += .018 * sin(p.yx * vec2(19., 23.) + t * vec2(.5, .37));
  const vec3 K[7] = vec3[7](vec3(27., 14., .8), vec3(-21., 36., 1.1), vec3(58., 29., -1.6), vec3(-47., 66., 2.1), vec3(104., -51., 2.9), vec3(71., 121., -3.6), vec3(-163., 88., 4.7));
  vec2 v = vec2(0);
  for (int i = 0; i < 7; i++) v += vec2(K[i].y, -K[i].x) / length(K[i].xy) * cos(dot(K[i].xy, p) - t * K[i].z + float(i) * 1.7) * (i < 2 ? .050 : i < 4 ? .040 : .030);
  return v;
}
void main() {
  vec2 p = zone.xy + uv * zone.zw;
  // 越高晃得越厲害
  vec2 v = vec2(0, .13 + .07 * smoothstep(-.05, .2, p.y)) + whirl(p - vec2(0, time * .10), time) * smoothstep(-.12, .12, p.y);
  float d = textureLod(from, (p - v * dt - zone.xy) / zone.zw, 0.).r;
  d *= exp(-dt * (.7 + 1.6 * smoothstep(.04, .32, p.y)));
  for (int i = 0; i < count; i++) {
    vec2 g = (p - pots[i].xy) / vec2(.011, .006);
    float s = exp(-dot(g, g)), beat = .5 + .5 * sin(time * (1.7 + fract(float(i) * .618) * 2.3) + float(i) * 2.4);
    d += s * pots[i].z * dt * (.25 + 2.2 * beat * beat);
  }
  // 邊界收掉，看不出是一個框
  vec2 rim = min(uv, 1. - uv);
  o = vec4(d * smoothstep(0., .06, min(rim.x, rim.y)), 0, 0, 1);
}`

/** 最後疊起來：畫面、蒸氣 */
export const JOIN = `
in vec2 uv; out vec4 o;
uniform sampler2D scene, steam; uniform vec4 zone; uniform float smoke;
${VIEW}${LIGHT}
void main() {
  vec2 P = view.xy + (uv * 2. - 1.) * view.zw;
  // 熱氣讓鍋子後面的東西微微晃動
  vec2 u = (P - zone.xy) / zone.zw;
  float d = 0.;
  vec2 bend = vec2(0);
  if (all(greaterThan(u, vec2(.01))) && all(lessThan(u, vec2(.99)))) {
    d = textureLod(steam, u, 0.).r;
    bend = vec2(textureLod(steam, u + vec2(.01, 0), 0.).r - d, textureLod(steam, u + vec2(0, .01), 0.).r - d) * .0035;
  }
  vec3 c = textureLod(scene, uv + bend, 0.).rgb;
  float a = 1. - exp(-d * .36);
  // 逆光的蒸氣特別亮
  vec3 lit = glowOn(vec3(0, 1, 0)) * 1.5 + sunLight * .16;
  c = mix(c, lit * mix(1., .35, smoke), a * .58);
  o = vec4(c, 1);
}`

// ───────────── 濺起來的油 ─────────────

export const SPLASH_VERT = `#version 300 es
precision highp float; precision highp int;
uniform highp sampler2D drops;
${VIEW}
uniform vec2 px;
out vec2 q; out float heat;
void main() {
  vec4 a = texelFetch(drops, ivec2(gl_InstanceID, 0), 0), v = texelFetch(drops, ivec2(gl_InstanceID, 1), 0);
  vec4 m = project(a.xyz), n = project(a.xyz + v.xyz * .012);
  vec2 d = (n.xy / n.w - m.xy / m.w) / px;
  float l = length(d);
  d = l > 1e-3 ? d / l : vec2(0, 1);
  q = vec2(gl_VertexID % 2, gl_VertexID / 2) * 2. - 1.;
  float r = v.w;
  vec2 at = d * q.y * (r + l * .5) + vec2(-d.y, d.x) * q.x * r;
  heat = a.w;
  gl_Position = a.w <= 0. ? vec4(2, 2, 2, 1) : vec4(m.xy / m.w + at * px, 0, 1);
}`
export const SPLASH_FRAG = `
in vec2 q; in float heat; out vec4 o;
${VIEW}${LIGHT}
void main() {
  float s = smoothstep(1., .2, dot(q, q));
  vec3 c = (look(normalize(vec3(-.3, .8, -.5)), 1.) * .30 + sunLight * .20) * vec3(1., .86, .62);
  o = vec4(c * s * heat, 0);
}`

