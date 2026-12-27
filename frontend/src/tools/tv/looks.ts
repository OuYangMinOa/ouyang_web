// 老電視的著色器：訊號 → 映像管 → 照亮客廳。底圖是 Blender 一盞燈一張算好的，這裡照每盞燈現在多亮混起來。
// 座標是公尺，跟 `scripts/calm/tv.py` 同一組：櫃子的桌面、電視中央底下是原點，y 往上，z 往鏡頭。
import PLATES from './plates/plates.json'

/** 鏡頭、底圖拍到多寬、正中央的高度、長寬比、牆在哪裡（`tv.py` 開頭那一段） */
export const EYE = [0.05, 0.42, 3] as const
export const COVER = 1.62
export const AIM = 0.315
export const RATIO = 4 / 3
export const WALL = -0.34
/** 電視往左轉幾度 */
export const TURN = (-8 * Math.PI) / 180
export const GLASS = { x: -0.0655, y: 0.259, a: 0.1915, b: 0.145, z: 0.1915, bx: 0.0125, by: 0.0105 }
/** 轉盤的軸心（電視自己的座標） */
export const KNOBS = { channel: [0.212, 0.345], volume: [0.212, 0.265] } as const
export const SWITCH = [0.2475, 0.2045] as const
export const KNOB_STEPS = 48
/** 天線底座的上緣（電視自己的座標） */
export const AERIAL = [-0.05, 0.4885, 0.045] as const
/** 日曆的紙：中心、寬、高；時鐘：中心、半徑（牆面上） */
export const PAGE = [0.545, 0.605, 0.172, 0.226] as const
export const CLOCK = [0.79, 0.7, 0.098] as const
/** 檯燈和小鴨在哪裡 */
export const LAMP = [-0.585, 0.352, 0.2] as const
export const DUCK = [-0.335, 0, 0.395] as const
/** 街燈從哪裡照進來，天線的影子要用 */
export const STREET = [-5, 3.6, 3.6] as const
/** 畫面裡的白色有多亮 */
const WHITE = 1.15
/** `tv.py` 算電視的光時，螢幕設多亮 */
const POWER = 12
/** 訊號那張圖的大小 */
export const WAVE = [640, 480] as const

const num = (v: number) => (Number.isInteger(v) ? `${v}.` : `${v}`)
const vec = (v: readonly number[]) => `vec${v.length}(${v.map(num).join(', ')})`

const HASH = `
float hash(vec3 p) { p = fract(p * vec3(.1031, .11369, .13787)); p += dot(p, p.yzx + 19.19); return fract((p.x + p.y) * p.z); }`

/** 電視台送來的畫面 → 映像管上的樣子（線性的光）。`uv.y` 往上 */
export const SIGNAL = `
in vec2 uv; out vec4 o;
uniform sampler2D prog, prev;
uniform vec2 size;
uniform float time, snow, ghost, roll, tear, hum, mono, live, beam, spot, keep, soft;
${HASH}
vec3 get(vec2 c) { return (c.x < 0. || c.x > 1. || c.y < 0. || c.y > 1.) ? vec3(0) : textureLod(prog, vec2(c.x, 1. - c.y), 0.).rgb; }
const vec3 Y = vec3(.299, .587, .114);
void main() {
  vec3 old = textureLod(prev, uv, 0.).rgb * keep;
  // 開機、關機的時候電子束掃不滿整個螢幕
  vec2 g = (uv - .5) / max(size, vec2(.0015)) + .5;
  vec3 c = vec3(0);
  float in_ = step(0., g.x) * step(g.x, 1.) * step(0., g.y) * step(g.y, 1.);
  if (in_ > 0. && beam > 0.) {
    float line = floor(g.y * 480.), f = floor(time * 60.);
    // 水平同步不穩：每一條線左右錯開
    float x = g.x + (hash(vec3(line, f, 1.)) - .5) * .010 * snow * snow;
    x += tear * (.10 * sin(g.y * 7. + time * 5.) + .05 * sin(g.y * 31. - time * 17.) + .30 * smoothstep(.72, 1., g.y) * sin(time * 3.));
    // 垂直同步不穩：畫面往上捲，兩張中間夾一條黑
    float wide = .09 * smoothstep(0., .02, min(roll, 1. - roll));
    float y = fract(g.y - roll) * (1. + wide);
    float gap = step(1.0001, y);
    vec2 q = vec2(tear > 0. ? fract(x) : x, y);
    vec3 a = get(q);
    // 亮度清楚一點、邊緣有一圈亮邊；顏色糊糊的、往右偏一點點
    float w = 1. / 420.;
    vec3 l = get(q - vec2(w * 1.6, 0)), r = get(q + vec2(w * 1.6, 0));
    float luma = dot(a, Y) * 1.5 - dot(l + r, Y) * .25;
    luma = mix(luma, dot(l + r + a, Y) / 3., soft);
    vec3 tone = vec3(0);
    for (int i = -3; i <= 3; i++) tone += get(q + vec2(float(i) * w * 2.2 - w * 2.5, 0));
    tone = tone / 7.;
    tone -= dot(tone, Y);
    // 電波從大樓彈回來：右邊多一個淡淡的影子
    luma += ghost * (.55 * dot(get(q - vec2(.030, 0)), Y) - .25 * dot(get(q - vec2(.052, 0)), Y) - .12);
    // 雜訊：亮度是細細的橫紋，顏色是一塊一塊的
    float n = hash(vec3(floor(g.x * 330.), line, f)), n2 = hash(vec3(floor(g.x * 120. + 7.), line, f + 3.));
    float grit = n * .75 + n2 * .35;
    vec3 blot = vec3(hash(vec3(floor(g.x * 46.), floor(line / 3.), f)), hash(vec3(floor(g.x * 46.), floor(line / 3.), f + 9.)), hash(vec3(floor(g.x * 46.), floor(line / 3.), f + 17.))) - .5;
    float weak = live * (1. - smoothstep(.55, 1., snow));
    luma = mix(grit * .92, luma * (1. - gap), weak) + (grit - .55) * snow * .85 * weak;
    // 整條變粗的雜訊
    float band = smoothstep(.90, 1., hash(vec3(floor(g.y * 26. + time * 3.), f, 5.)));
    luma += band * snow * snow * (n - .35) * .8;
    tone = tone * weak * (1. - .75 * snow) * (1. - gap) + blot * snow * .16 * (1. - mono);
    tone *= 1. - mono;
    c = luma + tone;
    // 電源的哼聲：一條暗帶慢慢往上走
    c *= 1. - hum * smoothstep(.22, 0., abs(fract(g.y - time * .11) - .5));
    // 映像管自己的曲線；黑色不會是全黑
    c = pow(max(c * 1.02 + .012, 0.), vec3(2.35)) * beam;
    // 掃得越密越亮
    c *= min(14., 1. / max(size.x * size.y, .02));
  }
  // 關機以後中間留一個光點
  vec2 d = (uv - .5) * vec2(4. / 3., 1.);
  c += spot * vec3(.85, .95, 1.) * (9. * exp(-dot(d, d) * 9000.) + .5 * exp(-dot(d, d) * 500.));
  o = vec4(max(c, old), 1);
}`

/** 螢幕分成 3×2 格，每一格現在的平均顏色：拿來照亮房間 */
export const TILES = `
in vec2 uv; out vec4 o;
uniform sampler2D wave;
void main() {
  vec2 at = floor(gl_FragCoord.xy);
  vec3 c = vec3(0);
  float s = 0.;
  for (int j = 0; j < 6; j++) for (int i = 0; i < 9; i++) {
    vec2 p = (vec2(i, j) + .5) / vec2(9, 6);
    vec2 h = max(vec2(0), 1. - abs((clamp(p, vec2(1. / 6., .25), vec2(5. / 6., .75)) - vec2(1. / 6., .25)) / vec2(1. / 3., .5) - at));
    float w = h.x * h.y;
    c += w * textureLod(wave, p, 5.5).rgb;
    s += w;
  }
  o = vec4(c / s, 1);
}`

const VIEW = `
const vec3 EYE = ${vec(EYE)};
const vec4 PLATE = ${vec([EYE[0] - COVER / 2, AIM - COVER / RATIO / 2, COVER, COVER / RATIO])};
/** 看哪裡：正中央、一半的寬和高（公尺，z = 0 的平面） */
uniform vec4 view;
vec2 onPlate(vec2 P) { vec2 q = (P - PLATE.xy) / PLATE.zw; return vec2(q.x, 1. - q.y); }
/** 平面上的一點往裡看，到深度 z 是哪裡 */
vec3 deep(vec2 P, float z) { return EYE + (vec3(P, 0) - EYE) * ((EYE.z - z) / EYE.z); }`

/** 客廳 ⇄ 電視自己的座標 */
const LOCAL = `
const float CA = ${num(Math.cos(TURN))}, SA = ${num(Math.sin(TURN))};
vec3 local(vec3 p) { return vec3(p.x * CA - p.z * SA, p.y, p.x * SA + p.z * CA); }
const vec3 GC = ${vec([GLASS.x, GLASS.y, GLASS.z])};
const vec2 GH = ${vec([GLASS.a, GLASS.b])}, GB = ${vec([GLASS.bx, GLASS.by])};
/** 看過去打在玻璃的哪裡：左右、上下各 -1～1 */
vec2 onGlass(vec2 P) {
  vec3 e = local(EYE), d = local(normalize(vec3(P, 0) - EYE));
  float z = GC.z;
  vec2 g = vec2(0);
  for (int i = 0; i < 4; i++) {
    g = (e.xy + d.xy * ((z - e.z) / d.z) - GC.xy) / GH;
    z = GC.z - dot(GB, g * g);
  }
  return g;
}`

/** 映像管上的一點多亮。`g`：玻璃上的位置，`px`：畫面上的一點在玻璃上多大（公尺） */
const TUBE = `
uniform sampler2D wave;
float edge(vec2 g) {
  vec2 a = abs(g) / vec2(.985, .985);
  float r = pow(pow(a.x, 9.) + pow(a.y, 9.), 1. / 9.);
  return smoothstep(1., .965, r);
}
vec3 tube(vec2 g, float px) {
  vec2 t = g * .5 + .5;
  vec3 c = textureLod(wave, t, 0.).rgb;
  // 掃描線和螢光粉的紅綠藍直條：夠近才看得到，太遠就收掉，不然會有摩爾紋
  float lines = t.y * 240., k = smoothstep(.55, .22, px / (GH.y * 2. / 240.));
  float s = abs(fract(lines) - .5) * 2.;
  float bright = clamp(max(c.r, max(c.g, c.b)), 0., 1.);
  c *= mix(1., mix(1.28 - 1.0 * s * s, 1.12 - .42 * s * s, bright), k);
  float stripe = g.x * GH.x / .00105, j = smoothstep(.42, .20, px / .00105);
  vec3 rgb = .5 + .5 * cos(6.28318 * (vec3(stripe) - vec3(0, .333, .667)));
  c *= mix(vec3(1), .42 + 1.16 * rgb, j * .75);
  // 光在玻璃裡散開
  c += textureLod(wave, t, 3.2).rgb * .08 + textureLod(wave, t, 5.).rgb * .05;
  return c * edge(g) * (1. - .16 * dot(g, g)) * ${num(WHITE)};
}`

/** 整個客廳 */
export const ROOM = `
in vec2 uv; out vec4 o;
uniform sampler2D lamp, sky, street, screen0, screen1, tint, mask, wall, knobA, knobB, tiles, page;
uniform vec3 lampLight, skyLight, sunLight;
uniform vec2 shake, squash, turns, hands[3];
uniform vec4 rodA[2], rodB[2], shade[2];
uniform float px, spill;
${VIEW}${LOCAL}${TUBE}
const vec4 BOX[2] = vec4[2](${vec(PLATES.knobs.channel)}, ${vec(PLATES.knobs.volume)});
const vec3 WARM = vec3(1.587, .952, .460);

float capsule(vec2 p, vec2 a, vec2 b, out float t) {
  vec2 d = b - a;
  t = clamp(dot(p - a, d) / dot(d, d), 0., 1.);
  return length(p - a - d * t);
}
/** 管子上的一道亮光；管子細到剩一兩個像素（foot 是一個像素多寬）時把光抹開，才不會變成虛線 */
float gleam(float side, float at, float wide, float foot) {
  float w = wide * wide + foot * foot * .4;
  return wide / sqrt(w) * exp(-(side - at) * (side - at) / w);
}
/** 轉盤：48 個角度各一張，取相鄰的兩張混 */
vec4 knob(sampler2D tex, vec2 q, vec4 box, float turn) {
  vec2 p = (vec2(q.x, 1. - q.y) - box.xy) / box.zw;
  float r = length((p - .5) * 2.);
  if (r > 1.) return vec4(0);
  float f = fract(turn) * ${num(KNOB_STEPS)}, i = floor(f);
  vec2 s = 1. / vec2(textureSize(tex, 0));
  vec2 cell = vec2(1. / 8., 1. / ${num(KNOB_STEPS / 8)});
  p = clamp(vec2(p.x, 1. - p.y), .012, .988);
  float n = mod(i + 1., ${num(KNOB_STEPS)});
  vec3 a = textureLod(tex, (vec2(mod(i, 8.), floor(i / 8.)) + p) * cell, 0.).rgb;
  vec3 b = textureLod(tex, (vec2(mod(n, 8.), floor(n / 8.)) + p) * cell, 0.).rgb;
  return vec4(mix(a, b, f - i), smoothstep(1., .88, r));
}
void main() {
  vec2 P = view.xy + (uv * 2. - 1.) * view.zw;
  // 拍一下電視：電視和它上面的東西一起晃
  float body = textureLod(mask, onPlate(P), 2.5).r;
  P -= shake * smoothstep(.05, .7, body);
  // 捏一下小鴨
  vec2 duck = ${vec([0.05 + ((DUCK[0] - 0.05) * 3) / (3 - DUCK[2]), 0.42 + ((DUCK[1] - 0.42) * 3) / (3 - DUCK[2])])};
  vec2 dd = (P - duck - vec2(0, .055)) / vec2(.062, .078);
  float in_ = smoothstep(1., .55, length(dd));
  P -= vec2((P.x - duck.x) * -squash.x, (P.y - duck.y) * squash.x) * in_;
  vec2 q = onPlate(P);
  vec3 m = texture(mask, q).rgb, w = texture(wall, q).rgb;
  vec3 a = texture(lamp, q).rgb, b = texture(sky, q).rgb, c = texture(street, q).rgb;
  vec4 k = knob(knobA, q, BOX[0], turns.x) + knob(knobB, q, BOX[1], turns.y);
  a = mix(a, k.r * WARM, k.a), b = mix(b, k.ggg, k.a), c = mix(c, k.bbb, k.a);

  // 街燈把天線的影子照在牆上
  float t;
  if (w.r > .01) {
    vec2 W = deep(P, ${num(WALL)}).xy;
    float s = 1.;
    for (int i = 0; i < 2; i++) s *= 1. - .8 * smoothstep(.0105, .0005, capsule(W, shade[i].xy, shade[i].zw, t));
    c *= mix(1., s, w.r * (1. - m.r));
  }
  // 玻璃上映著的窗戶淡一點，才不會蓋住節目
  float glass = m.g * step(.5, m.r);
  b *= mix(vec3(1), vec3(.30, .33, .38), glass);
  vec3 l = a * lampLight + b * skyLight + c * sunLight;

  // 電視照出來的光
  vec3 t0 = texture(screen0, q).rgb, t1 = texture(screen1, q).rgb, s = vec3(0);
  for (int i = 0; i < 3; i++) s += texelFetch(tiles, ivec2(i, 0), 0).rgb * t0[i] + texelFetch(tiles, ivec2(i, 1), 0).rgb * t1[i];
  l += s * texture(tint, q).rgb * spill;

  // 日曆上的字、時鐘的指針：印在照好光的白紙上
  float paper = w.g * step(.5, w.r), dial = w.b * step(.5, w.r);
  if (paper > .01) {
    vec2 g = (deep(P, ${num(WALL + 0.021)}).xy - ${vec([PAGE[0], PAGE[1]])}) / ${vec([PAGE[2], PAGE[3]])} + .5;
    l *= mix(vec3(1), texture(page, vec2(g.x, 1. - g.y)).rgb, paper);
  }
  if (dial > .01) {
    vec2 g = deep(P, ${num(WALL + 0.026)}).xy - ${vec([CLOCK[0], CLOCK[1]])};
    float R = ${num(CLOCK[2])}, e = px * .6;
    vec3 ink = vec3(1);
    // 指針的影子往右下偏
    for (int i = 0; i < 3; i++) {
      vec2 h = hands[i];
      float len = i == 0 ? .52 : i == 1 ? .80 : .84, r = i == 0 ? .0026 : i == 1 ? .0019 : .0006;
      float d = capsule(g - vec2(.0035, -.0045), -h * R * .10, h * R * len, t);
      ink *= 1. - .42 * smoothstep(r + .0035, r - .001, d);
    }
    for (int i = 0; i < 3; i++) {
      vec2 h = hands[i];
      float len = i == 0 ? .52 : i == 1 ? .80 : .84, r = i == 0 ? .0026 : i == 1 ? .0019 : .0006;
      float d = capsule(g, -h * R * (i == 2 ? .2 : .1), h * R * len, t);
      ink = mix(ink, i == 2 ? vec3(.62, .05, .03) : vec3(.030, .024, .020), smoothstep(r + e, r - e, d));
    }
    ink = mix(ink, vec3(.10, .08, .06), smoothstep(.0042 + e, .0042 - e, length(g)));
    l *= mix(vec3(1), ink, dial);
  }

  // 映像管
  if (glass > .004) {
    vec2 g = onGlass(P);
    l += tube(g, px) * glass;
  }

  // 兔耳天線：一節一節的亮鉻管子
  for (int i = 0; i < 2; i++) {
    float e = px * .75;
    vec2 A = rodA[i].xy, B = rodB[i].xy, d = B - A;
    float near = capsule(P, A, B, t);
    float r = t < .26 ? .0034 : t < .48 ? .0028 : t < .68 ? .0023 : t < .86 ? .0018 : .0013;
    float ball = length(P - B);
    r = max(r, px * .5);
    float cover = max(smoothstep(r + e, r - e, near), smoothstep(.0036 + e, .0036 - e, ball));
    if (cover > 0.) {
      float side = dot(P - A, normalize(vec2(d.y, -d.x))) / r;
      if (ball < .0036) side = (P.x - B.x) / .0036;
      side = clamp(side, -1., 1.);
      // 每一節接頭有一圈暗線
      float ring = smoothstep(.0, .004, min(min(abs(t - .26), abs(t - .48)), min(abs(t - .68), abs(t - .86))) - .0015);
      float z = sqrt(1. - side * side);
      float foot = px / r;
      vec3 h = lampLight * vec3(1., .6, .29) * (.05 + 1.5 * gleam(side, -.62, .16, foot) + .12 * z)
             + skyLight * (.16 * z + .9 * gleam(side, -.30, .26, foot))
             + sunLight * (.06 * z + 1.7 * gleam(side, -.60, .14, foot));
      l = mix(l, h * (.55 + .45 * ring), cover);
    }
  }
  // 手機直的全螢幕：底圖不夠高，上下淡掉
  vec2 out_ = smoothstep(vec2(0), vec2(.05), min(q, 1. - q) + .05);
  o = vec4(l * out_.x * out_.y, 1);
}`

/** 光的比例：`tv.py` 裡螢幕亮度 12 時照出來的光。比實際亮一些，關燈以後房間才看得出跟著畫面在變 */
export const CAST = (PLATES.tile / POWER) * WHITE * 5
