/** 拼圖桌面的著色器，用法見 `painter.ts`。座標的單位是片，`uSize` 是一片真正的長寬（面積是 1）。 */

const HEAD = `#version 300 es
precision highp float;
precision highp int;
`

/** 每片的資料放在一張貼圖裡，一片兩格；順序跟 `painter.ts` 的 X、Y、DEPTH… 一樣 */
const PIECE = `${HEAD}
layout(location = 0) in vec2 aHome;
layout(location = 1) in vec4 aDir;
layout(location = 2) in uint aPiece;
layout(location = 3) in uvec2 aKind;
uniform highp sampler2D uPieces;
uniform vec4 uView;
uniform vec2 uSize;
uniform int uCols;

struct Piece { vec2 at; float depth; float scale; int edges; float lift; float flash; float ring; };

Piece piece() {
  int i = int(aPiece);
  ivec2 cell = ivec2((i & 63) * 2, i >> 6);
  vec4 a = texelFetch(uPieces, cell, 0);
  vec4 b = texelFetch(uPieces, cell + ivec2(1, 0), 0);
  return Piece(a.xy, a.z, a.w, int(b.x), b.y, b.z, b.w);
}

/** home 是在整張圖裡的位置，shift 是再挪多少（真正的長度） */
vec4 place(Piece p, vec2 home, vec2 shift, float behind) {
  vec2 middle = vec2(int(aPiece) % uCols, int(aPiece) / uCols) + .5;
  vec2 at = middle + (home - middle) * p.scale + p.at + shift / uSize;
  return vec4(at * uView.xy + uView.zw, p.depth + behind, 1.);
}
`

/** 鋪滿畫面的一個大三角形 */
const COVER = `${HEAD}
out vec2 vClip;
void main() {
  vClip = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
  gl_Position = vec4(vClip, 0., 1.);
}`

// ---- 桌墊和底板 ----

export const TABLE = [
  COVER,
  `${HEAD}
in vec2 vClip;
out vec4 oColor;
/** 畫面中間在哪、半個畫面多大 */
uniform vec4 uLens;
uniform vec4 uTable;
uniform vec4 uBoard;
/** 一個像素多寬、縫線圓角這些裝飾的尺寸 */
uniform float uPixel;
uniform float uTrim;
uniform vec3 uMat;
uniform vec3 uTray;
uniform vec3 uStitch;
uniform vec3 uShade;
uniform vec3 uPaper;
uniform vec3 uFrame;
uniform float uDark;
uniform float uGhost;
uniform float uFramed;
uniform vec3 uGrainAt;
uniform sampler2D uGrain;
uniform sampler2D uPicture;

/** 到圓角長方形的距離，裡面是負的 */
float box(vec2 p, vec4 r, float corner) {
  vec2 d = abs(p - (r.xy + r.zw) * .5) - (r.zw - r.xy) * .5 + corner;
  return length(max(d, 0.)) + min(max(d.x, d.y), 0.) - corner;
}
float cover(float d) { return clamp(.5 - d / uPixel, 0., 1.); }
vec4 grow(vec4 r, float by) { return r + vec4(-by, -by, by, by); }

void main() {
  vec2 at = uLens.xy + vClip * vec2(1., -1.) * uLens.zw;
  float corner = uTrim * 1.2;
  float edge = box(at, uTable, corner);

  // 桌墊：光從左上方來，布面有一點顆粒
  vec2 q = (at - uTable.xy) / (uTable.zw - uTable.xy);
  float grain = mix(texture(uGrain, at * uGrainAt.x).r, texture(uGrain, at * uGrainAt.y).r, uGrainAt.z) - .5;
  vec3 c = uMat * (1.035 - .075 * (q.x * .4 + q.y * .6)) + grain * .055;
  c = mix(c, c * 1.12 + .03, cover(-edge - uPixel * 1.5) * .7);

  // 縫線：沿著邊走多遠決定是線還是空隙
  vec2 half_ = (uTable.zw - uTable.xy) * .5 - corner;
  vec2 m = at - (uTable.xy + uTable.zw) * .5;
  vec2 o = abs(m) - half_;
  float along = o.x > 0. && o.y > 0. ? atan(o.y, o.x) * corner * .6 : (o.x > o.y ? m.y : m.x);
  float period = uTrim * .62;
  float dash = abs(mod(along, period) - period * .5) - period * .27;
  float seam = abs(edge + uTrim * .62);
  float stitch = max(dash, seam - uTrim * .05);
  float fine = clamp(uTrim * .1 / uPixel, 0., 1.);
  c = mix(c, c * .86, cover(max(dash, seam - uTrim * .09) - uPixel) * .5 * fine);
  c = mix(c, uStitch, cover(stitch) * .8 * fine);

  // 底板：凹下去的，左上角的邊緣有影子、右下角透一點光
  vec4 tray = grow(uBoard, uTrim * .1);
  float rim = uTrim * .14;
  float hole = box(at, tray, rim);
  c += (1. - uFramed) * .12 * cover(box(at - uTrim * .05, tray, rim)) * (1. - cover(hole));
  vec3 floor_ = uTray + grain * .02;
  vec2 cell = (at - uBoard.xy) / (uBoard.zw - uBoard.xy);
  vec3 ghost = texture(uPicture, cell).rgb;
  float inside = cover(box(at, uBoard, 0.));
  floor_ = mix(floor_, mix(floor_, ghost, .34), uGhost * inside);
  float under = clamp(1. + box(at - uTrim * vec2(.16, .24), tray, rim) / (uTrim * .62), 0., 1.);
  floor_ = mix(floor_, uShade, under * under * uDark * .85);
  c = mix(c, floor_, cover(hole));

  // 拼完：卡紙和畫框從底板往外長出來
  if (uFramed > 0.) {
    float span = min(uBoard.z - uBoard.x, uBoard.w - uBoard.y);
    float card = span * .075 * uFramed;
    float wood = span * .042 * uFramed;
    float outer = box(at, grow(uBoard, card + wood), wood * .12);
    float shadow = box(at - span * vec2(.012, .028) * uFramed, grow(uBoard, card + wood), wood);
    c = mix(c, uShade, pow(clamp(1. - shadow / (span * .07), 0., 1.), 2.) * uDark * uFramed);
    vec2 s = at - (uBoard.xy + uBoard.zw) * .5;
    vec2 t = abs(s) - (uBoard.zw - uBoard.xy) * .5;
    float side = t.x > t.y ? (s.x < 0. ? .03 : -.05) : (s.y < 0. ? .09 : -.1);
    float inner = box(at, grow(uBoard, card), 0.);
    float curve = sin(clamp(inner / wood, 0., 1.) * 3.1416);
    vec3 frame = uFrame * (.86 + curve * .22) + side + grain * .05;
    c = mix(c, frame, cover(outer));
    vec3 paper = uPaper + grain * .025;
    float lip = clamp(1. + box(at - span * vec2(.006, .012) * uFramed, grow(uBoard, card), 0.) / (span * .02), 0., 1.);
    paper = mix(paper, uShade, lip * lip * uDark * .7);
    // 卡紙開口的斜切邊
    float cut = box(at, uBoard, 0.) / (span * .006);
    paper = mix(paper, paper * (side > 0. ? .8 : 1.1) + .05, cover((cut - 1.) * uPixel) * step(0., cut));
    c = mix(c, paper, cover(inner));
    c = mix(c, floor_, inside * (1. - uFramed));
  }

  // 桌墊外面是網頁的底色，只留桌墊的影子
  float a = cover(edge);
  float below = pow(clamp(1. - box(at - uTrim * vec2(.12, .5), uTable, corner) / (uTrim * 2.2), 0., 1.), 2.) * uDark * .62;
  oColor = vec4(c, 1.) * a + vec4(uShade, 1.) * below * (1. - a);
}`,
] as const

// ---- 拼片 ----

export const BODY = [
  `${PIECE}
uniform vec2 uGrid;
uniform float uBevel;
uniform float uSeam;
/** 拿起來時往哪裡浮多少 */
uniform vec2 uRise;
out vec2 vHome;
out float vLight;
out float vRim;
out float vEdge;
out float vFlash;
void main() {
  Piece p = piece();
  float k = float(aKind.x);
  float shown = (p.edges & int(aKind.y) & 15) != 0 ? uSeam : 1.;
  // 內圈往裡縮，中間就是斜邊
  vHome = aHome + aDir.zw * 2. * k * uBevel / uSize;
  gl_Position = place(p, vHome, uRise * p.lift, 0.);
  vLight = dot(aDir.xy, vec2(-.53, -.85)) * shown;
  vRim = shown;
  vEdge = 1. - k;
  vFlash = p.flash;
}`,
  `${HEAD}
in vec2 vHome;
in float vLight;
in float vRim;
in float vEdge;
in float vFlash;
out vec4 oColor;
uniform vec2 uGrid;
uniform sampler2D uPicture;
/** 完成時掃過去的一道光：位置（-1 以外）、強度 */
uniform vec2 uSweep;
uniform vec3 uGlow;
void main() {
  vec3 c = texture(uPicture, vHome / uGrid, -.5).rgb;
  float bend = vEdge * vEdge * (3. - 2. * vEdge);
  float lit = vLight * bend;
  c = mix(c, vec3(1.), max(lit, 0.) * .62);
  c *= 1. + min(lit, 0.) * .56;
  // 最外面一圈壓深一點，白色疊在白色上也看得出輪廓
  c *= 1. - smoothstep(.55, 1., vEdge) * .26 * vRim;
  vec2 q = vHome / uGrid;
  float band = (q.x * .8 + q.y * .45) - uSweep.x;
  float shine = exp(-band * band * 90.) * uSweep.y;
  c = mix(c, vec3(1.), shine * (.38 + .5 * vEdge));
  c = mix(c, uGlow, vFlash * (.3 + .55 * vEdge));
  oColor = vec4(c, 1.);
}`,
] as const

// ---- 影子和外框：外圈往外張開的一圈，接在一起的邊不張開 ----

export const HALO = [
  `${PIECE}
/** 往外張開多寬：平放的時候、拿起來再加多少 */
uniform vec2 uWide;
/** 挪多少：平放的時候、拿起來再加多少 */
uniform vec4 uShift;
uniform float uBehind;
/** 影子的顏色和濃度；拿起來時淡掉多少 */
uniform vec4 uTint;
uniform float uLiftFade;
/** 改用拿著的人的顏色（0 或 1）、改成只畫高度（0 或 1） */
uniform vec2 uUse;
/** 1 是往外淡掉，0 是實心的一圈 */
uniform float uSoft;
out vec4 vColor;
out float vFade;
void main() {
  Piece p = piece();
  float k = float(aKind.x);
  float open = (p.edges & int(aKind.y) & 15) != 0 ? 0. : 1.;
  // 凹進去的急彎張開太多會自己疊在一起，影子會多出一條一條的線
  float room = aKind.y >= 240u ? 9. : float(aKind.y >> 4) / 128.;
  float span = min(uWide.x + uWide.y * p.lift, mix(9., room, uSoft));
  vec2 wide = aDir.xy * k * open * span;
  gl_Position = place(p, aHome, wide + uShift.xy + uShift.zw * p.lift, uBehind);
  float a = uTint.a * (1. - uLiftFade * p.lift);
  vec3 holder = vec3(floor(p.ring / 65536.), mod(floor(p.ring / 256.), 256.), mod(p.ring, 256.)) / 255.;
  vec4 plain = vec4(uTint.rgb, 1.) * a;
  vColor = mix(mix(plain, vec4(holder, 1.) * uTint.a * step(0., p.ring), uUse.x), vec4(p.lift), uUse.y);
  vFade = 1. - k;
}`,
  `${HEAD}
in vec4 vColor;
in float vFade;
out vec4 oColor;
uniform float uSoft;
void main() { oColor = vColor * mix(1., vFade * vFade, uSoft); }`,
] as const

// ---- 拿在手上的影子：先畫小張的輪廓，糊開，再疊回來 ----

export const BLUR = [
  COVER,
  `${HEAD}
in vec2 vClip;
out vec4 oColor;
uniform sampler2D uFrom;
/** 用到貼圖的多大一塊 */
uniform vec2 uPart;
uniform vec2 uStep;
uniform vec2 uLimit;
vec4 tap(vec2 at) { return texture(uFrom, clamp(at, vec2(0.), uLimit)); }
void main() {
  vec2 at = (vClip * .5 + .5) * uPart;
  oColor = tap(at) * .19648255
    + (tap(at + uStep * 1.41176471) + tap(at - uStep * 1.41176471)) * .29690696
    + (tap(at + uStep * 3.29411765) + tap(at - uStep * 3.29411765)) * .09447040
    + (tap(at + uStep * 5.17647059) + tap(at - uStep * 5.17647059)) * .01038136;
}`,
] as const

export const CAST = [
  COVER,
  `${HEAD}
in vec2 vClip;
out vec4 oColor;
uniform sampler2D uFrom;
uniform vec2 uPart;
uniform vec2 uLimit;
uniform vec4 uTint;
void main() {
  float a = texture(uFrom, clamp((vClip * .5 + .5) * uPart, vec2(0.), uLimit)).r * uTint.a;
  oColor = vec4(uTint.rgb, 1.) * a;
}`,
] as const
