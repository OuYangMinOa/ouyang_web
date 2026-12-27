// 壁爐的著色器：Blender 算好的底圖照火焰即時的亮度混光，木柴、火焰、火星即時畫，最後疊在一起。
// 座標是公尺，跟 `scripts/calm/fireplace.py` 同一組：爐床正中央的地板是原點，y 往上，z 往鏡頭。
import { BOX, GLOW, GRID, LOGS } from './fire'
import SCALE from './plates/plates.json'
import { GRAIN } from '../kit/scene/post'

/** 鏡頭的位置、底圖在 z = 0 的平面上拍到多寬、正中央的高度、長寬比（`fireplace.py` 的 EYE、COVER、AIM、RATIO） */
export const EYE = [0, 0.62, 3] as const
export const COVER = 2.6
export const AIM = 0.58
export const RATIO = 4 / 3
/** 火光分成五團，每一團一張底圖（`fireplace.py` 的 ZONES） */
export const ZONES = {
  at: [-0.22, 0.2, 0, 0, 0.22, 0, 0.22, 0.2, 0, -0.12, 0.5, -0.02, 0.12, 0.5, -0.02],
  size: [0.13, 0.11, 0.11, 0.12, 0.12, 0.11, 0.13, 0.11, 0.11, 0.11, 0.17, 0.08, 0.11, 0.17, 0.08],
}
/** 炭火那張圖的範圍：左、下、寬、高（`fireplace.py` 的 BED） */
const BED = [-0.52, -0.06, 1.04, 0.26]
/** 橫樑上的蠟燭，燭芯的位置（`fireplace.py` 的 CANDLES） */
export const CANDLES: readonly [number, number, number][] = [
  [-0.72, 1.055 + 0.115 + 0.012, 0.385],
  [-0.6, 1.055 + 0.075 + 0.012, 0.385],
  [-0.5, 1.055 + 0.135 + 0.012, 0.385],
]
/** 火焰一公尺多亮 */
export const FLAME = 6

const num = (v: number) => (Number.isInteger(v) ? `${v}.` : `${v}`)
const vec = (v: readonly number[]) => `vec${v.length}(${v.map(num).join(', ')})`

const NOISE = `
float hash(vec3 p) { p = fract(p * vec3(.1031, .11369, .13787)); p += dot(p, p.yzx + 19.19); return fract((p.x + p.y) * p.z); }
float noise(vec3 p) {
  vec3 i = floor(p), f = p - i;
  f = f * f * (3. - 2. * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}`

/** 畫面上的一點 → z = 0 的平面 → 底圖上的位置 */
const VIEW = `
const vec3 EYE = ${vec(EYE)}, LO = ${vec(BOX.lo)}, HI = ${vec(BOX.hi)};
const vec4 PLATE = ${vec([-COVER / 2, AIM - COVER / RATIO / 2, COVER, COVER / RATIO])};
/** 看哪裡：正中央、一半的寬和高（公尺） */
uniform vec4 view;
vec2 onPlate(vec2 P) { vec2 q = (P - PLATE.xy) / PLATE.zw; return vec2(q.x, 1. - q.y); }`

/** 頂點著色器用：世界座標 → 畫面 */
const PROJECT = `
vec4 project(vec3 p) {
  float d = EYE.z - p.z;
  vec2 q = (p.xy - EYE.xy) * EYE.z + (EYE.xy - view.xy) * d;
  return vec4(q / view.zw, (d - .3) / 4. * d * 2. - d, d);
}`

/** 五團火光現在多亮（zones 的前五格）、燭光（第六格） */
const LIGHTS = `
uniform sampler2D zones;
vec3 zone(int k) { return texelFetch(zones, ivec2(k, 0), 0).rgb; }`

/** 其他木柴擋掉多少光 */
const OPEN = `
uniform vec4 logA[${LOGS}], logB[${LOGS}];
uniform int count;
float open(vec3 p, vec3 n) {
  float s = 1.;
  for (int i = 0; i < count; i++) {
    vec3 a = logA[i].xyz, ab = logB[i].xyz - a;
    float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-6), 0., 1.);
    vec3 d = a + ab * t - p;
    float l = length(d), r = logA[i].w;
    s *= 1. - clamp(max(0., dot(n, d) / max(l, 1e-4)) * min(1., r * r / max(l * l, 1e-6)) * 1.15, 0., .94);
  }
  return s;
}`

/** 房間：每盞燈的底圖照現在的亮度加起來 */
const ROOM = `
uniform sampler2D fire, glow, lamp, moon, tint, coals;
uniform float lampOn, moonOn, embers, blow, time;
${NOISE}
vec3 room(vec2 P) {
  vec2 q = onPlate(P);
  vec3 a = texture(fire, q).rgb * ${num(SCALE.low)}, b = texture(glow, q).rgb;
  vec3 c = a.r * zone(0) + a.g * zone(1) + a.b * zone(2) + (b.r * zone(3) + b.g * zone(4)) * ${num(SCALE.high)};
  // 木柴的影子：看到的是爐床、背牆還是旁邊
  if (abs(P.x) < .56 && P.y > -.1 && P.y < .75) {
    vec3 rd = vec3(P, 0) - EYE;
    float t = (.035 - EYE.y) / rd.y, back = (-.262 - EYE.z) / rd.z;
    vec3 n = vec3(0, 0, 1), p = EYE + rd * back;
    if (rd.y < 0. && t < back) { p = EYE + rd * t; n = vec3(0, 1, 0); }
    if (p.z < .3) c *= mix(1., open(p + n * .002, n), n.y > .5 ? .92 : .6);
  }
  c += b.b * ${num(SCALE.candle)} * zone(5);
  c *= texture(tint, q).rgb;
  vec3 all = zone(0) + zone(1) + zone(2) + zone(3) + zone(4);
  c += texture(lamp, q).rgb * ${num(SCALE.lamp)} * (lampOn + all * vec3(.40, .62, 1.2) + .07) + texture(moon, q).rgb * ${num(SCALE.moon)} * moonOn;
  // 炭火：三組輪流忽明忽暗，風一吹就更亮
  vec2 e = (P - ${vec(BED.slice(0, 2))}) / ${vec(BED.slice(2))};
  if (e.x > 0. && e.x < 1. && e.y > 0. && e.y < 1.) {
    vec3 k = texture(coals, vec2(e.x, 1. - e.y)).rgb;
    vec3 breath = vec3(noise(vec3(P * 9., time * .35)), noise(vec3(P * 9. + 7., time * .3)), noise(vec3(P * 9. + 19., time * .4)));
    float middle = exp(-P.x * P.x * mix(14., 3., embers));
    vec3 heat = clamp(embers * (.5 + .75 * breath) * mix(middle, 1., embers * .6) + blow * .3 * breath, 0., 1.4);
    float edge = smoothstep(0., .06, min(min(e.x, 1. - e.x), min(e.y, 1. - e.y)));
    k = k * sqrt(k) * 1.15;
    heat *= .82;
    c += edge * ${num(SCALE.coal)} * (k.r * ember(heat.r) * heat.r + k.g * ember(heat.g) * heat.g + k.b * ember(heat.b) * heat.b) * .55;
  }
  return c;
}`

// ───────────── 火光的分配 ─────────────

/** 把縮小的火焰亮度分給五團；`keep` 讓它慢一點點變，不會閃 */
export const SHARE = `${GLOW}
uniform sampler2D G, old;
uniform ivec3 M;
uniform ivec2 tilesM;
uniform vec3 zoneAt[5], zoneSize[5], candle;
uniform float keep, cell, embers;
out vec4 o;
void main() {
  int k = int(gl_FragCoord.x);
  vec3 s = vec3(0), lo = ${vec(BOX.lo)}, hi = ${vec(BOX.hi)};
  if (k < 5) {
    for (int z = 0; z < M.z; z++) for (int y = 0; y < M.y; y++) for (int x = 0; x < M.x; x++) {
      vec3 e = texelFetch(G, ivec2(z % tilesM.x, z / tilesM.x) * M.xy + ivec2(x, y), 0).rgb;
      if (e.r < 1e-4) continue;
      vec3 p = lo + (vec3(x, y, z) + .5) / vec3(M) * (hi - lo);
      float sum = 1e-5, mine = 0.;
      for (int j = 0; j < 5; j++) {
        vec3 d = (p - zoneAt[j]) / (zoneSize[j] * 1.3);
        float w = exp(-dot(d, d));
        sum += w;
        if (j == k) mine = w;
      }
      s += e * mine / sum;
    }
    s *= cell;
    // 炭火床也是一盞燈：火焰小的時候爐膛還是紅紅的
    if (k < 3) s += ember(embers) * embers * (k == 1 ? .16 : .11);
  } else if (k == 5) s = candle;
  o = vec4(mix(s, texelFetch(old, ivec2(k, 0), 0).rgb, keep), 1);
}`

// ───────────── 底圖 ─────────────

/** 房間畫滿整張；alpha 放「看到的東西在 z 多少」，火焰要知道自己被什麼擋住 */
export const BASE = `
in vec2 uv; out vec4 o;
${GLOW}${VIEW}${LIGHTS}${OPEN}${ROOM}
void main() {
  vec2 P = view.xy + (uv * 2. - 1.) * view.zw;
  o = vec4(room(P), -.262);
}`

// ───────────── 木柴 ─────────────

export const LOG_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 pos;
layout(location = 1) in vec2 tex;
layout(location = 2) in vec4 nrm;
uniform vec3 lo, hi, a, b;
uniform float roll, slim, burn, seed, row, girth, size;
uniform vec2 part;
out vec3 P, N, T;
out vec2 st, skin;
out float cap;
${VIEW}${PROJECT}${NOISE}
void main() {
  vec3 p = mix(lo, hi, pos);
  float keep = part.y - part.x, u = p.x / size + .5;
  cap = step(.004, nrm.w);
  vec3 ex = normalize(b - a), up = abs(ex.y) < .95 ? vec3(0, 1, 0) : vec3(0, 0, 1);
  vec3 ez = normalize(cross(ex, up)), ey = cross(ez, ex);
  float c = cos(roll), s = sin(roll);
  vec3 ry = ey * c + ez * s, rz = ez * c - ey * s;
  // 燒過的地方凹凸不平，中間燒得比較細
  float eaten = smoothstep(.15, .8, burn);
  float bite = noise(vec3(p.yz * 30., p.x * 22. + seed)) - .5;
  vec2 q = p.yz * slim * (1. + eaten * (bite * .34 - .12 * sin(3.1416 * clamp(u, 0., 1.))));
  float x = p.x * keep;
  // 斷掉的那一頭參差不齊
  float broke = part.x > .01 ? 1. - smoothstep(0., .16, u) : part.y < .99 ? smoothstep(.84, 1., u) : 0.;
  x += broke * (noise(vec3(p.yz * 75., seed)) - .5) * .07;
  q *= 1. - broke * .25;
  P = (a + b) * .5 + ex * x + ry * q.x + rz * q.y;
  N = ex * nrm.x + ry * nrm.y + rz * nrm.z;
  T = cap > .5 ? ry : ex;
  st = cap > .5 ? tex : vec2(mix(part.x, part.y, tex.x), tex.y);
  skin = cap > .5 ? p.yz : vec2(x, (tex.y * 1792. - row) / 384. * girth);
  gl_Position = project(P);
}`

/** 從縮小的火焰亮度往外看幾個方向，知道這一點被照得多亮 */
const LIT = `
uniform sampler2D G;
uniform ivec3 M;
uniform ivec2 tilesM;
vec3 cell(vec3 p) {
  vec3 q = (p - LO) / (HI - LO) * vec3(M);
  vec3 far = max(vec3(0), max(-q, q - vec3(M)));
  q = clamp(q, vec3(.5), vec3(M) - .5);
  float z = q.z - .5, k = floor(z);
  int a = int(k), b = min(a + 1, M.z - 1);
  vec2 s = 1. / vec2(M.xy * tilesM);
  vec3 c = mix(textureLod(G, (vec2(a % tilesM.x, a / tilesM.x) * vec2(M.xy) + q.xy) * s, 0.).rgb,
               textureLod(G, (vec2(b % tilesM.x, b / tilesM.x) * vec2(M.xy) + q.xy) * s, 0.).rgb, z - k);
  return c * exp(-dot(far, far) * 1.5);
}
vec3 look(vec3 p, vec3 d) {
  return cell(p + d * .035) * .045 + cell(p + d * .09) * .065 + cell(p + d * .17) * .095 + cell(p + d * .29) * .14;
}
vec3 around(vec3 p, vec3 n) {
  vec3 u = normalize(abs(n.y) < .9 ? cross(n, vec3(0, 1, 0)) : cross(n, vec3(1, 0, 0))), v = cross(n, u);
  vec3 s = look(p, n) * .28;
  for (int i = 0; i < 5; i++) { float a = float(i) * 1.2566; s += look(p, normalize(n * .62 + (u * cos(a) + v * sin(a)) * .9)) * .144; }
  return s * ${num(FLAME)};
}
/** 離爐膛遠的東西（拿在手上的木柴、火鉗）用五團火光當燈 */
vec3 afar(vec3 p, vec3 n) {
  vec3 s = vec3(0);
  for (int k = 0; k < 5; k++) { vec3 d = zoneAt[k] - p; float l = dot(d, d) + .02; s += zone(k) * max(0., dot(n, d) / sqrt(l) * .8 + .2) / l; }
  return s * .17;
}`

export const LOG_FRAG = `
in vec3 P, N, T;
in vec2 st, skin;
in float cap;
out vec4 o;
uniform sampler2D wood, bump, charred;
uniform float burn, lit, embers, blow, time, seed, lampOn, moonOn;
uniform vec3 zoneAt[5];
${GLOW}${VIEW}${LIGHTS}${OPEN}${NOISE}${LIT}
void main() {
  vec3 n = normalize(N), t = normalize(T - n * dot(T, n)), b = cross(t, n);
  if (cap > .5) b = cross(n, t);
  vec3 fresh = texture(wood, st).rgb, h = texture(bump, st).xyz;
  vec3 c = texture(charred, (skin + .006 * vec2(noise(vec3(skin * 60., seed)), noise(vec3(skin * 60., seed + 9.)))) / vec2(.42, .30) + seed * .37).xyz;
  // 哪裡先焦：靠下面、靠近兩頭、一塊一塊的
  float spot = noise(vec3(skin * 13., seed)) * .6 + noise(vec3(skin * 37., seed + 3.)) * .4;
  float on = smoothstep(0., .03, burn);
  float x = burn * 1.9 - .1 + on * ((spot - .5) * .6 + (.5 - .5 * n.y) * .16 + (h.z - .5) * .2);
  float scorch = smoothstep(-.06, .14, x), coal = smoothstep(.06, .30, x), white = smoothstep(.62, 1.35, x + (c.z - .6) * .5);
  float deep = smoothstep(.25, .7, noise(vec3(skin * 7., seed + 5.)) + .25 * coal);
  c.z = mix(.85, c.z, .35 + .65 * deep);
  vec2 slope = mix(h.xy * 2. - 1., (h.xy * 2. - 1.) * .6 + (c.xy * 2. - 1.) * deep, coal);
  n = normalize(n * sqrt(max(.05, 1. - dot(slope, slope))) + t * slope.x + b * slope.y);
  vec3 skinned = fresh * mix(vec3(1), vec3(.20, .12, .08), scorch);
  vec3 body = mix(skinned, vec3(.022, .020, .019) + .03 * c.z * spot, coal);
  // 外面那層白灰：朝上的面積得比較多
  body = mix(body, vec3(.33, .31, .29) * (.7 + .5 * spot), white * (.35 + .4 * smoothstep(-.2, .8, n.y)));

  float clear = open(P + n * .004, n);
  float near = smoothstep(.40, .24, P.z);
  vec3 light = mix(afar(P, n), around(P + n * .008, n), near) * mix(1., clear, .8);
  // 底下的炭烤著它
  float under = max(0., .35 - .65 * n.y) * exp(-max(0., P.y - .09) * 9.) * near;
  light += ember(embers) * embers * under * .55;
  // 房間的燈照得到的只有前面
  float front = smoothstep(.16, .5, P.z);
  light += lampOn * vec3(1., .62, .33) * (.05 + .30 * max(0., dot(n, normalize(vec3(-.62, .45, .65))))) * mix(.12, 1., front);
  light += moonOn * vec3(.3, .5, 1.) * .010 * (.5 + .5 * n.y);
  vec3 col = body * light;
  // 焦炭有一點光澤
  vec3 v = normalize(EYE - P), r = reflect(-v, n);
  float f = .035 + .5 * pow(1. - max(0., dot(n, v)), 5.);
  col += f * look(P + n * .01, r) * ${num(FLAME)} * mix(.35, 1.1, coal * (1. - white)) * clear * near;

  // 裂縫裡的紅光：只有某幾塊在燒，慢慢換地方；朝下、靠近別根的地方最燙
  float gap = smoothstep(.62, .04, c.z), pulse = noise(vec3(skin * 9., time * .22 + seed)) * .65 + noise(vec3(skin * 26., time * .6 - seed)) * .35;
  float where = smoothstep(.40, .72, pulse + .22 * smoothstep(.45, 1.1, x) + .16 * (1. - clear) - .12 * n.y);
  float cool = mix(1., .30, smoothstep(-.3, .9, n.y));
  float hot = lit * smoothstep(.12, .55, x) * where * (.55 + .6 * pulse) * (gap * .95 + smoothstep(.5, 1.2, x) * .6 * (.4 + .6 * spot)) * mix(cool, 1., .35 + .3 * (1. - clear)) * (1. + blow * .9);
  hot = clamp(hot * (1. - .65 * white * (1. - gap)), 0., 1.25);
  col += ember(hot) * hot * 1.5;
  // 剛著火的邊緣有一圈細細的火線
  float rim = smoothstep(.0, .05, x) * smoothstep(.16, .08, x) * on * lit;
  col += vec3(1., .28, .04) * rim * smoothstep(.45, .7, pulse) * .5;
  o = vec4(col, P.z);
}`

// ───────────── 火鉗 ─────────────

export const IRON_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 pos;
layout(location = 1) in vec3 nrm;
uniform vec3 tip;
uniform mat3 turn;
out vec3 P, N;
out float along;
${VIEW}${PROJECT}
void main() {
  along = pos.z;
  P = tip + turn * pos;
  N = turn * nrm;
  gl_Position = project(P);
}`

export const IRON_FRAG = `
in vec3 P, N;
in float along;
out vec4 o;
uniform float hot, lampOn, moonOn, show;
uniform vec3 zoneAt[5];
${GLOW}${VIEW}${LIGHTS}${NOISE}${LIT}
void main() {
  vec3 n = normalize(N);
  n = normalize(n + .16 * (vec3(noise(P * 420.), noise(P * 420. + 9.), noise(P * 420. + 21.)) - .5));
  float near = smoothstep(.40, .24, P.z);
  vec3 v = normalize(EYE - P), r = reflect(-v, n);
  float f = .22 + .7 * pow(1. - max(0., dot(n, v)), 5.);
  vec3 light = mix(afar(P, n), around(P + n * .01, n), near), shine = mix(afar(P, r) * 1.6, look(P + n * .01, r) * ${num(FLAME)}, near);
  vec3 c = vec3(.03, .028, .027) * light + f * vec3(.55, .52, .5) * shine;
  c += lampOn * vec3(1., .62, .33) * (.012 * max(0., dot(n, normalize(vec3(-.62, .45, .65)))) + .25 * pow(max(0., dot(r, normalize(vec3(-.62, .45, .65)))), 24.)) + moonOn * vec3(.3, .5, 1.) * .004;
  float k = hot * smoothstep(.16, .0, along);
  c += ember(k) * k * 1.2;
  if (hash(vec3(gl_FragCoord.xy, 1.)) > show) discard;
  o = vec4(c, P.z);
}`

// ───────────── 火焰 ─────────────

/** 接得起來的亂流：兩個方向的偏移，只在開場算一次 */
export const SWIRL = `
in vec2 uv; out vec4 o;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float tile(vec2 p, float n) {
  vec2 i = floor(p), f = p - i;
  f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(hash(mod(i, n)), hash(mod(i + vec2(1, 0), n)), f.x), mix(hash(mod(i + vec2(0, 1), n)), hash(mod(i + 1., n)), f.x), f.y);
}
float cloud(vec2 p) { return tile(p * 8., 8.) * .5 + tile(p * 16. + 3., 16.) * .28 + tile(p * 32. + 7., 32.) * .15 + tile(p * 64. + 11., 64.) * .07; }
void main() { o = vec4(cloud(uv), cloud(uv.yx + .37), 0, 1); }`

/** 沿著視線穿過火焰，把光加起來；rgb 是光，a 是後面還透得過來多少 */
export const MARCH = `
in vec2 uv; out vec4 o;
uniform sampler2D Q, scene, swirl;
uniform float h, frame, time, fuzz, dense;
uniform int steps;
${GRID}${GLOW}${VIEW}${GRAIN}
void main() {
  vec2 P = view.xy + (uv * 2. - 1.) * view.zw;
  vec3 rd = vec3(P, 0) - EYE;
  vec3 a = (LO - EYE) / rd, b = (HI - EYE) / rd, mn = min(a, b), mx = max(a, b);
  float t0 = max(max(mn.x, mn.y), mn.z), t1 = min(min(mx.x, mx.y), mx.z);
  float z = textureLod(scene, uv, 0.).a;
  t1 = min(t1, (EYE.z - z) / -rd.z);
  o = vec4(0, 0, 0, 1);
  if (t1 <= t0) return;
  float ds = (t1 - t0) / float(steps), len = length(rd) * ds, j = .36 + .28 * grain(gl_FragCoord.xy + frame * 5.588);
  vec3 c = vec3(0);
  float T = 1.;
  for (int i = 0; i < steps; i++) {
    vec3 p = EYE + rd * (t0 + (float(i) + j) * ds);
    // 直的方向拉長，才是往上抽的火絲，不是一團雲
    vec2 w1 = textureLod(swirl, vec2(p.x * 2.6 + p.z * 1.7, p.y * .85 - time * .95), 0.).rg - .5;
    vec2 w2 = textureLod(swirl, vec2(p.x * 7.3 - p.z * 4.1 + .37, p.y * 1.7 - time * 2.1), 0.).rg - .5;
    float rise = smoothstep(.10, .34, p.y) * fuzz;
    p.xy += (w1 * vec2(.040, .030) + w2 * vec2(.018, .034)) * rise;
    p.z += (w1.y - w2.x) * .020 * rise;
    vec4 q = tri(Q, (p - LO) / h);
    if (q.z < .035) continue;
    vec4 e = flame(q) * dense;
    c += T * e.rgb * len * ${num(FLAME)};
    T *= exp(-e.a * len * 9.);
  }
  o = vec4(c, T);
}`

// ───────────── 疊起來 ─────────────

export const JOIN = `
in vec2 uv; out vec4 o;
uniform sampler2D scene, flames, mask, G;
uniform ivec3 M;
uniform ivec2 tilesM;
${GLOW}${VIEW}${LIGHTS}${OPEN}${ROOM}
void main() {
  vec2 P = view.xy + (uv * 2. - 1.) * view.zw;
  // 熱氣讓後面的牆微微晃動
  vec2 g = (P - LO.xy) / (HI.xy - LO.xy);
  vec2 shake = vec2(0);
  if (g.x > 0. && g.x < 1. && g.y > 0. && g.y < 1.) {
    float heat = 0.;
    for (int z = 2; z < 6; z++) heat += textureLod(G, (vec2(z % tilesM.x, z / tilesM.x) + vec2(g.x, clamp(g.y - .10, .04, .96))) / vec2(tilesM), 0.).r;
    vec3 w = vec3(P.x * 34., P.y * 22. - time * 3.4, time * .8);
    shake = (vec2(noise(w), noise(w + 31.)) - .5) * .0045 * smoothstep(.05, 1.6, heat) * smoothstep(0., .1, min(g.x, 1. - g.x));
  }
  vec4 s = textureLod(scene, uv + shake / view.zw * .5, 0.);
  vec4 f = textureLod(flames, uv, 0.);
  vec3 c = s.rgb * f.a + f.rgb;
  // 爐口的石頭和柴架前面的柱子擋在火的前面；拿在外面的木柴又擋在它們前面
  float m = texture(mask, onPlate(P)).r * smoothstep(.30, .26, s.a);
  if (m > .003) c = mix(c, room(P), m);
  o = vec4(c, 1);
}`

/** 火星：拖著一點點尾巴的小亮點 */
export const SPARK_VERT = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D data;
uniform vec2 px;
out vec2 q;
out vec4 heat;
out vec2 at;
${VIEW}${PROJECT}
void main() {
  vec4 a = texelFetch(data, ivec2(gl_InstanceID, 0), 0), b = texelFetch(data, ivec2(gl_InstanceID, 1), 0);
  vec4 p1 = project(a.xyz), p0 = project(a.xyz - b.xyz * .016);
  vec2 s1 = p1.xy / p1.w, s0 = p0.xy / p0.w, d = (s1 - s0) / px;
  float l = length(d), wide = max(b.w * 3. / view.z / px.x / p1.w, 1.1);
  vec2 dir = l > .5 ? d / l : vec2(1, 0), side = vec2(-dir.y, dir.x);
  vec2 k = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.;
  q = vec2(k.x * (l * .5 + wide) / wide, k.y);
  heat = vec4(a.w, l * .5 / wide, a.z, min(1., b.w * 3. / view.z / px.x / p1.w / 1.1));
  vec2 s = (s0 + s1) * .5 + (dir * k.x * (l * .5 + wide) + side * k.y * wide) * px;
  at = s;
  gl_Position = vec4(s, 0, 1);
}`

export const SPARK_FRAG = `
in vec2 q, at;
in vec4 heat;
out vec4 o;
uniform sampler2D mask;
${GLOW}${VIEW}
void main() {
  float d = length(vec2(max(0., abs(q.x) - heat.y), q.y));
  float k = smoothstep(1., .1, d) / (1. + heat.y * .7) * heat.w;
  float m = heat.z < .26 ? texture(mask, onPlate(view.xy + at * view.zw)).r : 0.;
  o = vec4(ember(heat.x) * heat.x * 9. * k * (1. - m), 0);
}`

/** 燭火 */
export const WICK_VERT = `#version 300 es
precision highp float;
uniform vec4 wick[3];
uniform float time;
out vec2 q;
out float power, sway;
${VIEW}${PROJECT}
void main() {
  vec4 w = wick[gl_InstanceID];
  q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.;
  power = w.w;
  float s = float(gl_InstanceID) * 17.;
  sway = sin(time * 2.1 + s) * .10 + sin(time * 5.3 + s * 2.) * .05;
  gl_Position = project(w.xyz + vec3(q * vec2(.05, .05) + vec2(0, .018), 0));
}`
export const WICK_FRAG = `
in vec2 q;
in float power, sway;
out vec4 o;
void main() {
  // 一公分為單位
  vec2 p = vec2(q.x * 5., (q.y * 5. + 1.8));
  p.x -= sway * max(0., p.y) * .32;
  float tall = 3.1 * (.75 + .25 * power), y = p.y / tall;
  float w = .62 * sqrt(max(0., y)) * pow(max(0., 1. - y), .62) * 1.55;
  float inside = smoothstep(w + .10, w - .22, abs(p.x)) * step(0., y) * step(y, 1.);
  vec3 c = mix(vec3(1., .42, .08), vec3(1., .72, .32), smoothstep(.1, .55, y)) * inside * mix(.6, 4.2, smoothstep(.05, .5, y)) * smoothstep(1.02, .7, y);
  c += vec3(.05, .16, .55) * inside * smoothstep(.32, .0, y) * .55;
  c *= 1. - .65 * smoothstep(.35, .0, length((p - vec2(0, .35)) / vec2(.5, 1.)));
  c += vec3(1., .45, .13) * .035 * exp(-dot(p - vec2(0, 1.6), p - vec2(0, 1.6)) * .22) * smoothstep(1., .6, length(q));
  o = vec4(c * power, 0);
}`
