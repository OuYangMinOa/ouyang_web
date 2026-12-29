// 場景的著色器：材質貼圖 × 頂點的顏色 × 烘好的光，加上即時的太陽（法線的細節、球和機關的影子）、反射、霧。
//
// 光在 Blender 就算好了（`scripts/golf/bake.py`），分成兩份：環境（天空、燈、反彈）和太陽照不照得到。
import { Color, GLSL3, Matrix4, ShaderMaterial, Vector2, Vector3, Vector4, type CubeTexture, type DataArrayTexture, type IUniform, type Texture } from 'three'

/** 全部的材質共用同一份數值 */
export interface Shared {
  [name: string]: IUniform
  skin: IUniform<DataArrayTexture | null>
  /** 第幾種材質放在貼圖疊的第幾張 */
  slot: IUniform<number[]>
  /** 蓋在地上的草、沙是什麼顏色 */
  cover: IUniform<Color>
  bump: IUniform<DataArrayTexture | null>
  lightMap: IUniform<Texture | null>
  sunMap: IUniform<Texture | null>
  range: IUniform<number>
  sunWay: IUniform<Vector3>
  sunColor: IUniform<Color>
  /** 這一洞周圍的樣子（反射用），和拍的時候站在哪裡、周圍大概多大 */
  around: IUniform<CubeTexture | Texture | null>
  aroundAt: IUniform<Vector4>
  /** 只有天空的反射，和這張地圖用不用得到（有海的才用） */
  heaven: IUniform<CubeTexture | Texture | null>
  open: IUniform<number>
  fogNear: IUniform<Color>
  fogSun: IUniform<Color>
  /** 濃度、從哪個高度開始變薄、變薄多快 */
  fog: IUniform<Vector3>
  time: IUniform<number>
  shadowMap: IUniform<Texture | null>
  shadowMatrix: IUniform<Matrix4>
  /** 鏡頭跟著的球：擋在中間的東西會溶出一個窗。w 是窗在球的高度有多寬，0 是不開 */
  focus: IUniform<Vector4>
  /** 球後面、鏡頭那一側的牆離球幾公尺；沒有是 99 */
  wall: IUniform<number>
  /** 窗的形狀（都是 0～1）：往上要不要變寬（球真的被擋住才要）、多高 */
  pane: IUniform<Vector2>
  wind: IUniform<Vector2>
  /** 每一顆球的位置（w 是半徑，0 是沒有）和顏色：貼地的陰影、冰上的倒影 */
  balls: IUniform<Vector4[]>
  ballTint: IUniform<Vector3[]>
  /** 看得到底的潟湖：中心（y 是水面多高），w 是 1 才有；朝哪個方向（x、z）、半長、半寬 */
  lagoon: IUniform<Vector4>
  lagoonWay: IUniform<Vector4>
  /** 會分開的海：從哪裡開始（y 是海面多高）、多長；往前的方向（x、z）、開始分開幾秒了、開始合起來幾秒了（還沒是負的） */
  tideAt: IUniform<Vector4[]>
  tideWay: IUniform<Vector4[]>
  /** 自己會亮的小東西（藍眼淚、引線的火花）：位置、多亮；什麼顏色；離 `sparkArea` 的中心多近才照得到 */
  sparks: IUniform<Vector4[]>
  sparkColor: IUniform<Vector3>
  sparkArea: IUniform<Vector4>
  /** 水面上往外擴的光圈：中心的 x、z、半徑、多亮 */
  rings: IUniform<Vector4[]>
}

/** 同時最多幾個會亮的小東西、幾個光圈 */
export const SPARKS = 14
export const RINGS = 4

export const shared = (): Shared => ({
  skin: { value: null },
  bump: { value: null },
  slot: { value: new Array<number>(21).fill(0) },
  cover: { value: new Color(1, 1, 1) },
  lightMap: { value: null },
  sunMap: { value: null },
  range: { value: 4 },
  sunWay: { value: new Vector3(0, 1, 0) },
  sunColor: { value: new Color(1, 1, 1) },
  around: { value: null },
  aroundAt: { value: new Vector4(0, 0, 0, 0) },
  heaven: { value: null },
  open: { value: 0 },
  fogNear: { value: new Color(0.6, 0.72, 0.9) },
  fogSun: { value: new Color(1, 0.86, 0.68) },
  fog: { value: new Vector3(0.006, 0, 0.05) },
  time: { value: 0 },
  shadowMap: { value: null },
  shadowMatrix: { value: new Matrix4() },
  focus: { value: new Vector4(0, 0, 0, 0) },
  wall: { value: 99 },
  pane: { value: new Vector2(1, 1) },
  wind: { value: new Vector2(0.6, 0.3) },
  balls: { value: Array.from({ length: 8 }, () => new Vector4()) },
  ballTint: { value: Array.from({ length: 8 }, () => new Vector3()) },
  lagoon: { value: new Vector4() },
  lagoonWay: { value: new Vector4(0, 1, 1, 1) },
  tideAt: { value: Array.from({ length: 2 }, () => new Vector4()) },
  tideWay: { value: Array.from({ length: 2 }, () => new Vector4(0, 1, -1, -1)) },
  sparks: { value: Array.from({ length: SPARKS }, () => new Vector4()) },
  sparkColor: { value: new Vector3() },
  sparkArea: { value: new Vector4() },
  rings: { value: Array.from({ length: RINGS }, () => new Vector4()) },
})

const VERTEX = /* glsl */ `
in vec4 tint;
in vec4 kind;
#ifdef MAPPED
in vec2 lm;
out vec2 vLm;
#endif
#ifdef DOTTED
in vec4 glow;
out vec4 vGlow;
#endif
#ifdef SHADED
in float sky;
out float vSky;
#endif
#ifdef TREE
in vec4 spot;
in vec2 turn;
in vec4 low;
in vec4 top;
out vec4 vGlow;
uniform vec2 wind;
#endif
#ifdef CROP
in float cut;
uniform vec4 balls[8];
#endif
#ifdef FLAP
/** 哪個方向擺、多大；多快、從頭到尾差幾個弧度 */
uniform vec4 flap;
uniform vec2 beat;
#endif
uniform float time;
#if defined(ISLES) && defined(DOTTED)
uniform vec4 tideAt[2];
uniform vec4 tideWay[2];
/** 分開的海：原本的位置（x、z）、沿著路走多遠、從牆腳到頂幾成高 */
out vec4 vTide;
/** 開了多少、是不是面對路的那一面 */
out vec2 vOpen;

/** 海分開的樣子：離中線 \`u\` 的水面會到哪裡（往外多遠、多高）。前面三成是立起來的牆，後面慢慢斜回海面 */
vec2 heap(float u, float open, float ends) {
  float s = clamp(u / 5.2, 0.0, 1.0), high = 1.22 * ends;
  vec2 to;
  if (s < 0.30) {
    float t = s / 0.30;
    to = vec2(2.10 + 0.62 * sin(3.14159265 * t) * (1.0 - 0.35 * t) + 0.12 * t, -0.50 + (high + 0.50) * pow(t, 0.85));
  } else {
    float q = (s - 0.30) / 0.70;
    to = vec2(2.22 + 2.98 * (0.10 * sqrt(q) + 0.90 * q), high * (1.0 - q * q * (3.0 - 2.0 * q)) + 0.10 * ends * sin(3.14159265 * clamp(q * 4.0, 0.0, 1.0)));
  }
  return vec2(mix(u, to.x, open), to.y * (to.y < 0.0 ? clamp(open * 5.0, 0.0, 1.0) : open));
}

/** 沿著路走 \`v\`、離中線 \`u\` 的那一點現在在哪裡 */
vec3 tide(int i, float side, float u, float v, out float open) {
  float size = tideAt[i].w;
  float ends = smoothstep(0.0, 2.4, v) * smoothstep(0.0, 2.4, size - v);
  open = smoothstep(0.0, 0.55, tideWay[i].z - v / 26.0) * (1.0 - smoothstep(0.0, 1.1, tideWay[i].w));
  vec2 at = heap(u, open, ends);
  // 牆面自己也在晃
  at += open * ends * smoothstep(-0.4, 0.8, at.y) * vec2(0.06, 0.05) * sin(time * vec2(2.3, 3.1) + v * vec2(1.7, 2.6) + side);
  vec2 way = tideWay[i].xy;
  return tideAt[i].xyz + vec3(way.x, 0.0, way.y) * v + vec3(-way.y, 0.0, way.x) * side * at.x + vec3(0.0, at.y, 0.0);
}
#endif
out vec3 vPos;
out vec3 vNormal;
out vec2 vUv;
out vec3 vTint;
out float vMix;
out float vFlow;
flat out ivec2 vLayer;

void main() {
  vec3 p = position;
  vec3 n = normal;
#ifdef TREE
  vec3 local = p;
#ifdef CROP
  // 割過的只剩短短的稻稈
  float gone = cut > 0.0 ? clamp((time - cut) * 6.0, 0.0, 1.0) : 0.0;
  p.y *= mix(1.0, 0.17, gone);
#endif
  p = p * spot.w;
  p = vec3(p.x * turn.x + p.z * turn.y, p.y, -p.x * turn.y + p.z * turn.x) + spot.xyz;
  n = vec3(n.x * turn.x + n.z * turn.y, n.y, -n.x * turn.y + n.z * turn.x);
  float w = kind.w / 255.0;
  float gust = sin(time * 0.9 + spot.x * 0.35 + spot.z * 0.21) * 0.6 + sin(time * 2.3 + spot.x + local.y * 1.7) * 0.25;
  p.xz += wind * gust * w * 0.10 * spot.w;
  p.y += sin(time * 1.7 + local.x * 3.0 + local.z * 2.0 + spot.z) * w * 0.02;
#ifdef CROP
  // 球擠過去的時候往兩邊倒
  for (int i = 0; i < 8; i++) {
    vec2 off = p.xz - balls[i].xz;
    float push = balls[i].w <= 0.0 ? 0.0 : 1.0 - smoothstep(0.10, 0.55, length(off));
    p.xz += normalize(off + 1e-4) * push * 0.20 * clamp(local.y, 0.0, 1.0);
  }
#endif
  vGlow = mix(low, top, clamp(local.y / 6.0, 0.0, 1.0));
#else
#ifdef CLOTH
  float far = kind.w / 255.0;
  float beat = time * 5.2 - far * 6.5;
  p.z += (sin(beat) * 0.075 + sin(beat * 1.7 + 1.3) * 0.03) * far;
  p.y += sin(beat * 0.8 + 0.6) * 0.02 * far - far * far * 0.05;
  n = normalize(n + vec3(cos(beat) * 0.75 * far * sign(n.z), 0.0, 0.0));
#endif
#ifdef FLAP
  // 旗子、披風、魚尾巴：離固定的那一頭越遠擺得越大
  float loose = kind.w / 255.0;
  float roll = time * beat.x - loose * beat.y;
  p += flap.xyz * (sin(roll) + 0.35 * sin(roll * 1.7 + 1.0)) * loose * flap.w;
  n = normalize(n + vec3(flap.z, 0.0, -flap.x) * cos(roll) * loose * flap.w * beat.y * 0.8 * sign(dot(n, flap.xyz) + 1e-4));
#endif
  vec4 at = modelMatrix * vec4(p, 1.0);
  p = at.xyz;
  n = mat3(modelMatrix) * n;
#endif
#if defined(ISLES) && defined(DOTTED)
  vTide = vec4(0.0);
  vOpen = vec2(0.0);
  if (kind.x > 15.5 && kind.x < 16.5 && kind.y > 1.5 && kind.y < 5.5) {
    // 第二層材質借來當記號：2、3 是第一段的左邊、右邊，4、5 是第二段的
    int code = int(kind.y + 0.5) - 2;
    int i = code / 2;
    float side = code % 2 == 0 ? -1.0 : 1.0;
    vec2 way = tideWay[i].xy, off = p.xz - tideAt[i].xz;
    float v = dot(off, way), u = abs(dot(off, vec2(-way.y, way.x)));
    vTide = vec4(p.xz, v, 0.0);
    vec3 at0 = tide(i, side, u, v, vOpen.x);
    vOpen.y = 1.0 - smoothstep(1.50, 1.85, u);
    if (vOpen.x > 0.0) {
      float spare;
      vec3 a = tide(i, side, u + 0.05, v, spare) - at0, b = tide(i, side, u, v + 0.05, spare) - at0;
      n = cross(a, b) * side;
      n = dot(n, n) > 1e-12 ? normalize(n) : vec3(0.0, 1.0, 0.0);
      p = at0;
      vTide.w = clamp((p.y - tideAt[i].y + 0.50) / 1.72, 0.0, 1.0);
    }
  }
#endif
#ifdef MAPPED
  vLm = lm;
#endif
#ifdef DOTTED
  vGlow = glow;
#endif
#ifdef SHADED
  vSky = sky;
#endif
  vPos = p;
  vNormal = n;
  vUv = uv;
  vTint = tint.rgb * tint.rgb * 3.0;
  vMix = kind.z / 255.0;
  vFlow = kind.w / 255.0;
  vLayer = ivec2(kind.xy + 0.5);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`

/** 霧、太陽的影子、亮面：球的材質（`balls.ts`）也用這幾個 */
export const COMMON = /* glsl */ `
uniform vec3 sunWay;
uniform vec3 sunColor;
uniform vec3 fogNear;
uniform vec3 fogSun;
uniform vec3 fog;
uniform highp sampler2D shadowMap;
uniform mat4 shadowMatrix;
uniform samplerCube around;
uniform vec4 aroundAt;
uniform samplerCube heaven;
uniform float open;
uniform vec4 lagoon;
uniform vec4 lagoonWay;

/** 這一點到鏡頭的路上有幾公尺是潟湖的水 */
float soak(vec3 p) {
  if (lagoon.w <= 0.0 || p.y > lagoon.y + 0.02) return 0.0;
  vec2 d = p.xz - lagoon.xz;
  vec2 q = vec2(dot(d, lagoonWay.xy) / lagoonWay.z, dot(d, vec2(-lagoonWay.y, lagoonWay.x)) / lagoonWay.w);
  if (dot(q, q) > 1.15) return 0.0;
  float far = distance(p, cameraPosition);
  return cameraPosition.y <= lagoon.y ? far : far * (lagoon.y - p.y) / max(cameraPosition.y - p.y, 1e-3);
}

vec3 haze(vec3 color, vec3 p) {
  vec3 way = p - cameraPosition;
  float far = length(way);
  way /= max(far, 1e-3);
  float wet = soak(p);
  // 水裡：紅色先不見，遠的地方是一片藍綠色
  if (wet > 0.0) color = mix(vec3(0.010, 0.115, 0.150), color * exp(-wet * vec3(0.20, 0.045, 0.035)), exp(-wet * 0.055));
  // 越高越薄
  float thick = fog.x * exp(-max(0.0, mix(cameraPosition.y, p.y, 0.5) - fog.y) * fog.z);
  float k = 1.0 - exp(-far * thick - far * far * thick * 0.004);
  float toward = pow(max(dot(way, sunWay), 0.0), 6.0);
  return clamp(mix(color, mix(fogNear, fogSun, toward * 0.8), k), 0.0, 64.0);
}

/** (1 - x)⁵；x 不小心超過 1 也不會變成 NaN */
float edge5(float x) {
  float k = clamp(1.0 - x, 0.0, 1.0);
  return k * k * k * k * k;
}

float dither(vec2 p) {
  return fract(52.9829189 * fract(dot(floor(p), vec2(0.06711056, 0.00583715))));
}

/** 球和機關擋住的太陽 */
float shade(vec3 p, float bias) {
  vec4 s = shadowMatrix * vec4(p, 1.0);
  vec3 q = s.xyz;
  if (any(lessThan(q, vec3(0.002))) || any(greaterThan(q, vec3(0.998)))) return 1.0;
  float turn = dither(gl_FragCoord.xy) * 6.2831853;
  vec2 texel = 1.0 / vec2(textureSize(shadowMap, 0));
  float lit = 0.0;
  for (int i = 0; i < 8; i++) {
    float a = turn + float(i) * 2.399963;
    vec2 off = vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / 8.0) * 2.1 * texel;
    lit += step(q.z - bias, textureLod(shadowMap, q.xy + off, 0.0).r);
  }
  return lit / 8.0;
}

/** 周圍的反射：從拍照的地方校正視差 */
vec3 nearby(vec3 p, vec3 r, float rough) {
  float size = aroundAt.w;
  vec3 q = r;
  if (size > 0.0) {
    vec3 o = p - aroundAt.xyz;
    float b = dot(o, r);
    q = o + r * (-b + sqrt(max(b * b - dot(o, o) + size * size, 0.0)));
  }
  return textureLod(around, q, rough * 6.0).rgb;
}

/** 有海的地圖，離拍照的地方太遠就只映著天空，不然遠處的海會照出近的房子（坑道裡用上面那個，不會照到天空） */
vec3 mirror(vec3 p, vec3 r, float rough) {
  vec3 o = p - aroundAt.xyz;
  float away = aroundAt.w > 0.0 ? open * smoothstep(0.5, 1.0, dot(o, o) / (aroundAt.w * aroundAt.w)) : 0.0;
  vec3 near = away < 1.0 ? nearby(p, r, rough) : vec3(0.0);
  return away > 0.0 ? mix(near, textureLod(heaven, vec3(r.x, max(r.y, 0.02), r.z), rough * 4.0).rgb, away) : near;
}

float ggx(float nh, float a) {
  float a2 = a * a;
  float d = nh * nh * (a2 - 1.0) + 1.0;
  return a2 / (3.14159265 * d * d);
}
`

const FRAGMENT = /* glsl */ `
precision highp float;
precision highp sampler2DArray;
precision highp int;
in vec3 vPos;
in vec3 vNormal;
in vec2 vUv;
in vec3 vTint;
in float vMix;
in float vFlow;
flat in ivec2 vLayer;
#ifdef MAPPED
in vec2 vLm;
uniform sampler2D lightMap;
uniform sampler2D sunMap;
#endif
#if defined(DOTTED) || defined(TREE)
in vec4 vGlow;
#endif
#ifdef SHADED
in float vSky;
uniform vec3 lightUp;
uniform vec3 lightDown;
uniform float lightSun;
#endif
uniform sampler2DArray skin;
uniform sampler2DArray bump;
uniform int slot[21];
uniform vec3 cover;
uniform float range;
uniform float time;
uniform vec4 focus;
uniform float wall;
uniform vec2 pane;
uniform vec4 balls[8];
uniform vec3 ballTint[8];
#ifdef ISLES
uniform vec4 sparks[SPARKS];
uniform vec3 sparkColor;
uniform vec4 sparkArea;
uniform vec4 rings[RINGS];
#ifdef DOTTED
in vec4 vTide;
in vec2 vOpen;
#endif
#endif
out vec4 outColor;
${COMMON}

const float REPEAT[20] = float[20](1.0, 4.0, 7.0, 2.2, 6.0, 2.6, 1.7, 1.4, 2.6, 1.5, 1.2, 1.0, 1.0, 1.0, 1.0, 3.0, 1.0, 2.8, 1.5, 1.6);

/** 只載入這張地圖用到的材質：第幾種材質放在整疊的第幾張 */
vec4 paint(vec2 uv, int kind) { return texture(skin, vec3(uv, float(slot[kind]))); }
vec4 relief(vec2 uv, int kind) { return texture(bump, vec3(uv, float(slot[kind]))); }

/** 沒有存切線：從貼圖座標在畫面上怎麼變推回來 */
vec3 detail(vec3 n, vec3 p, vec2 uv, vec2 xy, float strength) {
  vec3 dp1 = dFdx(p), dp2 = dFdy(p);
  vec2 d1 = dFdx(uv), d2 = dFdy(uv);
  vec3 a = cross(dp2, n), b = cross(n, dp1);
  vec3 t = a * d1.x + b * d2.x;
  vec3 s = a * d1.y + b * d2.y;
  float k = inversesqrt(max(max(dot(t, t), dot(s, s)), 1e-20));
  return normalize((t * xy.x + s * xy.y) * k * strength + n);
}

float hash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}

/** 一塊一塊的格子：離最近的縫多遠，第二個數是這一塊的編號（0～1） */
vec2 plates(vec2 q) {
  vec2 g = floor(q), f = q - g;
  float a = 9.0, b = 9.0, id = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 o = vec2(float(i), float(j));
      float h = hash(vec3(g + o, 3.1)), k = hash(vec3(g + o, 7.7));
      vec2 r = o + 0.08 + 0.84 * vec2(h, k) - f;
      float d = dot(r, r);
      if (d < a) { b = a; a = d; id = fract(h * 7.3 + k); } else if (d < b) b = d;
    }
  }
  return vec2(sqrt(b) - sqrt(a), id);
}

/** 把格子揉得歪歪扭扭，看起來才不像磁磚 */
vec2 swirl(vec2 q) {
  q += 0.34 * vec2(sin(q.y * 1.7 + 0.8 * sin(q.x * 0.9)), sin(q.x * 1.5 + 1.3 + 0.8 * sin(q.y * 1.1)));
  return q + 0.10 * vec2(sin(q.y * 4.3 + q.x * 1.9), sin(q.x * 4.7 - q.y * 2.3)) + 0.035 * vec2(sin(q.y * 11.0 - q.x * 5.0), sin(q.x * 10.0 + q.y * 6.0));
}

/** 岩漿：黑色的殼一塊一塊浮在上面，裂縫裡是紅的、最燙的地方是黃的，慢慢流。\`vMix\`：多燙（0 結了一層殼、1 全是亮的） */
vec3 lava(vec3 geo) {
  // 貼圖座標存的是往哪個方向流；沒有方向的（岩漿湖）只是慢慢漂
  vec2 way = vUv * 2.0 - 1.0;
  float run = step(0.3, dot(way, way));
  vec2 q = vPos.xz + mix(vec2(time * 0.05, time * 0.03), -way * time * 0.42, run);
  float fall = run * (1.0 - step(0.62, abs(geo.y)));
  if (fall > 0.5) q = vec2(dot(vPos.xz, normalize(vec2(-way.y, way.x))) * 1.5, vPos.y * 0.62 + time * 0.75);
  // 一大片一大片：有的地方結了厚厚的殼，有的地方還很燙
  float zone = sin(q.x * 0.33 + 1.7 * sin(q.y * 0.21)) * sin(q.y * 0.29 + 1.5 * sin(q.x * 0.17) + 0.7);
  float hot = clamp(vMix + 0.38 * zone, 0.0, 1.0);
  vec2 big = plates(swirl(q * 0.48));
  vec2 fine = plates(swirl(q * 1.35 + 11.0));
  float breath = 0.5 + 0.5 * sin(time * (0.4 + 0.5 * big.y) + big.y * 40.0);
  float heat = (0.62 + 0.55 * hot) * (1.0 - smoothstep(0.0, 0.05 + 0.20 * hot, big.x));
  heat += (0.30 + 0.12 * breath) * exp(-big.x * (13.0 - 8.0 * hot));
  heat = max(heat, (0.30 + 0.42 * hot) * (1.0 - smoothstep(0.0, 0.05 + 0.10 * hot, fine.x)) * smoothstep(0.75 - 0.4 * hot, 0.05, big.x));
  heat += smoothstep(0.55, 1.0, hot) * (0.55 + 0.35 * fine.y) + 0.20 * hot * breath * step(0.70, big.y);
  float bump = relief(q * 0.42, 4).z;
  vec3 crust = vec3(0.060, 0.044, 0.044) * (0.35 + 1.25 * bump) * (0.65 + 0.7 * fine.y);
  vec3 c = mix(crust, vec3(0.62, 0.045, 0.010), smoothstep(0.05, 0.34, heat));
  c = mix(c, vec3(1.9, 0.42, 0.045), smoothstep(0.30, 0.72, heat));
  c = mix(c, vec3(3.0, 1.55, 0.42), smoothstep(0.78, 1.30, heat));
  return c * vTint.r;
}

/** 瀑布：一絲一絲往下掉，越下面越白、越散。第四個數小於 0 的地方是空的 */
vec4 cascade(vec3 ambient, float sun) {
  vec2 way = vUv * 2.0 - 1.0;
  float side = dot(vPos.xz, normalize(vec2(-way.y, way.x)));
  float k = relief(vec2(side * 0.31, vPos.y * 0.055 + time * 0.42), 1).y * 0.55 + relief(vec2(side * 0.83 + 0.37, vPos.y * 0.10 + time * 0.66), 1).y * 0.45;
  float strand = clamp((k - 0.5) * 3.4 + 0.5, 0.0, 1.0);
  vec3 c = mix(vTint * 1.25, vec3(0.90, 0.95, 0.97), smoothstep(0.30, 0.95, strand * 0.75 + vMix * 0.42));
  return vec4(c * (ambient * 1.15 + sunColor * sun), strand - (vMix - 0.35) * 0.62);
}

#ifdef ISLES
/** 藍眼淚、引線的火花照過來的光 */
vec3 sparkle(vec3 p, vec3 n) {
  vec3 o = p - sparkArea.xyz;
  if (sparkArea.w <= 0.0 || dot(o, o) > sparkArea.w * sparkArea.w) return vec3(0.0);
  float sum = 0.0;
  for (int i = 0; i < SPARKS; i++) {
    if (sparks[i].w <= 0.0) continue;
    vec3 d = sparks[i].xyz - p;
    float l2 = dot(d, d) + 0.10;
    sum += sparks[i].w * max(dot(n, d) * inversesqrt(l2) * 0.75 + 0.25, 0.0) / l2;
  }
  // 光圈擴到哪裡，牆和柱子的下半截就亮到哪裡
  for (int i = 0; i < RINGS; i++) {
    if (rings[i].w <= 0.0) continue;
    float d = distance(p.xz, rings[i].xy) - rings[i].z;
    sum += rings[i].w * exp(-d * d * 1.6 - max(p.y - sparkArea.y, 0.0) * 1.1) * 0.9;
  }
  return sparkColor * sum;
}

/** 藍眼淚：黑漆漆的水面，被碰到的地方一點一點亮起來，像把手伸進滿是星星的水裡 */
vec3 tears(vec3 eye, vec3 ambient) {
  vec2 q = vPos.xz;
  vec2 a = relief(q * 0.31 + time * vec2(0.020, 0.013), 1).xy * 2.0 - 1.0;
  vec2 b = relief(q.yx * 0.72 + time * vec2(-0.017, 0.024), 1).xy * 2.0 - 1.0;
  // 前後兩點靠得夠近就連成一段：一路的光才不會變成一串珠子
  float lit = 0.0, core = 0.0;
  for (int i = 0; i < SPARKS; i++) {
    vec4 s = sparks[i];
    if (s.w <= 0.0) continue;
    vec2 d = q - s.xz;
    if (i + 1 < SPARKS) {
      vec4 t = sparks[i + 1];
      vec2 e = t.xz - s.xz;
      float l2 = dot(e, e);
      if (t.w > 0.0 && l2 < 1.0) {
        float k = clamp(dot(d, e) / max(l2, 1e-4), 0.0, 1.0);
        d -= e * k;
        s.w = mix(s.w, t.w, k);
      }
    }
    float l2 = dot(d, d);
    lit = max(lit, s.w * exp(-l2 * 1.5));
    core = max(core, s.w * exp(-l2 * 15.0));
  }
  lit = 1.0 - exp(-lit * 2.3);
  core = 1.0 - exp(-core * 1.2);
  float crest = 0.0;
  for (int i = 0; i < RINGS; i++) {
    if (rings[i].w <= 0.0) continue;
    float d = distance(q, rings[i].xy) - rings[i].z + (a.x + b.y) * 0.16;
    crest += rings[i].w * (exp(-d * d * 26.0) + 0.26 * exp(-max(-d, 0.0) * 0.9) * step(d, 0.0));
  }
  float far = length(cameraPosition - vPos);
  vec3 n = normalize(vec3((a.x + b.x) * 0.5, 2.6 + far * 0.10, (a.y + b.y) * 0.5));
  vec3 c = vTint * 0.10 * ambient + nearby(vPos, reflect(-eye, n), 0.05) * (0.04 + 0.96 * edge5(max(dot(n, eye), 0.0))) * 0.7;
  // 一縷一縷被水帶開的光，不是一塊均勻的亮
  float wisp = relief(q * 0.95 + b * 0.10 + time * vec2(0.03, -0.02), 1).y, veil = relief(q.yx * 2.1 + a * 0.12, 1).y;
  float smoke = smoothstep(0.34, 0.78, wisp * 0.62 + veil * 0.38);
  // 亮的是一顆一顆的小點：有大有小、各閃各的。遠到比一個畫素還小就化成一片
  float grain = 0.0;
  vec2 px = fwidth(q);
  for (int k = 0; k < 2; k++) {
    float size = k == 0 ? 13.0 : 29.0;
    vec2 w = q * size + 0.8 * (a + b), g = floor(w);
    float r = hash(vec3(g, 2.0 + float(k)));
    vec2 o = w - g - 0.5 - 0.3 * vec2(sin(r * 40.0), cos(r * 57.0));
    float dot_ = 1.0 - smoothstep(0.0, 0.03 + 0.07 * r * r, dot(o, o));
    float wink = 0.55 + 0.45 * sin(time * (1.5 + 2.5 * r) + r * 60.0);
    float seen = 1.0 - smoothstep(0.25, 0.9, max(px.x, px.y) * size);
    grain += mix(0.05, dot_ * wink * step(0.35, fract(r * 9.0)), seen) * (k == 0 ? 1.0 : 0.7);
  }
  float all = lit * (0.30 + 0.95 * smoke) + crest * (0.45 + 0.55 * smoke);
  // 水一下一下拍在柱腳和岩壁上，那裡一直淡淡地亮著：再暗也看得出柱子在哪裡
  float lap = clamp(vMix / 0.30, 0.0, 1.0);
  all += lap * lap * (0.16 + 0.12 * sin(time * 1.1 + 5.0 * veil + q.x * 0.6 + q.y * 0.4)) * (0.5 + smoke);
  c += sparkColor * (all * 0.40 + all * grain * 2.4) + mix(sparkColor, vec3(0.75, 0.95, 1.0), 0.45) * core * (0.30 + 0.75 * smoke);
  float foam = smoothstep(0.50, 0.66, vMix + (relief(q * 0.62 + a * 0.05, 1).y - 0.5) * 0.85);
  return mix(c, sparkColor * (0.025 + all * 1.1) + 0.02 * ambient, foam * 0.8);
}

/** 水底的光紋：兩層細細的亮線疊在一起，慢慢漂 */
float caustic(vec2 p) {
  vec2 a = plates(swirl(p * 0.85 + time * vec2(0.09, 0.06)));
  vec2 b = plates(swirl(p.yx * 1.05 + time * vec2(-0.07, 0.08) + 5.0));
  return exp(-a.x * 7.5) * 0.75 + exp(-b.x * 8.5) * 0.60 + exp(-(a.x + b.x) * 5.0) * 1.1;
}

#ifdef DOTTED
/** 分開的海：透著光的水牆，水一絲一絲往下流，頂上和牆腳是白色的浪花，裡面有魚游過去 */
vec3 parted(vec3 water, vec3 geo, vec3 eye, vec3 ambient, float sun) {
  float wall = vOpen.x * max(vOpen.y, 1.0 - smoothstep(0.35, 0.85, geo.y));
  float high = vTide.w, along = vTide.z;
  float a = relief(vec2(along * 0.33, high * 0.42 + time * 0.30), 1).y, b = relief(vec2(along * 0.90 + 0.37, high * 0.75 + time * 0.52), 1).y;
  float strand = clamp((a * 0.55 + b * 0.45 - 0.5) * 3.2 + 0.5, 0.0, 1.0);
  vec3 lit = ambient * 1.35 + sunColor * (0.22 + 0.55 * sun);
  // 越靠近頂上水越薄，光透得過來
  vec3 glass = mix(vec3(0.012, 0.115, 0.150), vec3(0.150, 0.560, 0.530), pow(high, 1.5)) * (0.72 + 0.50 * strand) * lit;
  // 一小群一小群的魚：遠近兩層，背是暗的、肚子亮一點，水晃得牠們糊糊的
  for (int i = 0; i < 2; i++) {
    float k = float(i), dir = i == 0 ? 1.0 : -1.0;
    vec2 f = vec2(along * (1.05 + 0.45 * k) - dir * time * (0.46 + 0.16 * k), high * (5.0 + 1.6 * k) + k * 0.5 + 0.16 * sin(along * 0.8 + time * 0.7));
    vec2 g = floor(f);
    float r = hash(vec3(g, 3.0 + k)), herd = hash(vec3(floor(g.x / 5.0), floor(g.y / 2.0), 9.0 + k));
    vec2 o = (f - g - vec2(0.30 + 0.4 * r, 0.32 + 0.36 * fract(r * 7.0))) * vec2(dir, 1.0);
    o.y += (0.05 * sin(time * 8.0 + r * 30.0) + 0.05 * (a - 0.5)) * smoothstep(0.06, -0.30, o.x);
    float body = length(o / vec2(0.23, 0.115 - 0.05 * o.x)), tail = max(abs(o.y) * 0.95 + o.x + 0.155, -o.x - 0.33);
    float soft = 0.10 + 0.10 * k;
    float shape = max(1.0 - smoothstep(1.0 - soft, 1.0 + soft, body), 1.0 - smoothstep(-0.03, 0.04, tail));
    float fish = shape * step(0.42, r) * step(0.45, herd) * smoothstep(0.12, 0.30, high) * (1.0 - smoothstep(0.74, 0.88, high));
    vec3 skin = mix(vec3(0.16, 0.36, 0.38), vec3(0.010, 0.060, 0.085), smoothstep(-0.05, 0.03, o.y));
    if (herd > 0.80) skin = mix(vec3(0.62, 0.30, 0.10), vec3(0.42, 0.10, 0.03), smoothstep(-0.03, 0.05, o.y));
    glass = mix(glass, skin * lit * (0.8 + 0.4 * strand), fish * (0.66 - 0.24 * k));
  }
  // 牆上照到的是天空，不是牆腳邊的沙子
  vec3 n = normalize(geo + vec3(a - 0.5, 0.0, b - 0.5) * 0.7);
  vec3 r = reflect(-eye, n);
  glass += mirror(vPos, normalize(vec3(r.x, abs(r.y) + 0.45, r.z)), 0.10) * (0.03 + 0.97 * edge5(max(dot(n, eye), 0.0))) * 0.6;
  float foam = smoothstep(0.80, 0.98, high + (strand - 0.5) * 0.34) + smoothstep(0.24, 0.02, high + (strand - 0.5) * 0.20);
  glass = mix(glass, vec3(0.88, 0.95, 0.97) * lit, clamp(foam + smoothstep(0.80, 1.0, strand) * 0.30, 0.0, 1.0) * 0.86);
  // 牆後面斜下去的地方也有一條一條的浪
  float crest = vOpen.x * (1.0 - wall) * smoothstep(0.62, 0.95, high + (relief(vTide.xy * 0.5 + time * 0.05, 1).y - 0.5) * 0.7);
  return mix(mix(water, vec3(0.88, 0.95, 0.97) * lit, crest * 0.8), glass, wall);
}
#endif
#endif

/** 水面：兩層波紋往不同方向漂，靠岸的地方顏色淡、有泡沫 */
vec3 pond(vec3 geo, vec3 eye, vec3 ambient, float sun) {
  vec2 q = vPos.xz;
  vec3 tint = vTint;
#if defined(ISLES) && defined(DOTTED)
  if (vOpen.x > 0.0) {
    q = vTide.xy;
    // 靠岸的水底下是沙子，掀起來以後就看不到沙子的顏色了
    tint = mix(tint, vec3(0.040, 0.300, 0.420), 0.85 * smoothstep(0.0, 0.45, vOpen.x));
  }
#endif
  float t = time * (0.05 + 0.32 * vFlow);
  // 渠道：貼圖座標存的是水往哪個方向流；池塘和海沒有方向
  vec2 way = vUv * 2.0 - 1.0;
  float run = step(0.3, dot(way, way));

  vec2 a = relief(q * mix(0.21, 0.34, run) + mix(vec2(t, t * 0.6), -way * time * 0.75, run), 1).xy * 2.0 - 1.0;
  vec2 b = relief(q.yx * 0.47 + mix(vec2(-t * 1.3, t * 0.9), -way.yx * time * 1.25, run), 1).xy * 2.0 - 1.0;
  float far = length(cameraPosition - vPos);
#ifdef ISLES
  vec3 n = normalize(geo * (1.6 + far * 0.05) + vec3(a.x + b.x, 0.0, a.y + b.y) * 0.5);
#else
  vec3 n = normalize(vec3((a.x + b.x) * 0.5, 1.6 + far * 0.05, (a.y + b.y) * 0.5));
#endif
  float nv = max(dot(n, eye), 0.0);
  float fresnel = 0.03 + 0.97 * edge5(nv);
  vec3 deep = tint * 0.75;
  vec3 color = mix(deep, tint * 1.6 + 0.05, vMix * vMix) * (ambient + sunColor * sun * 0.45);
  // 水面映的一定是上面的東西：拍照的地方比水面高的話，照片下半邊的沙子和草地會變成水上的一片雜點
  vec3 r = reflect(-eye, n);
  r.y = mix(r.y, abs(r.y), open);
  float rough = mix(0.06, 0.18, open);
  vec3 above = mirror(vPos + vec3(0.0, open * max(aroundAt.y - vPos.y, 0.0), 0.0), r, rough);
#ifdef ISLES
  // 島小，岩壁離拍照的地方只有幾公尺，倒影會照到別的地方去，變成海上一塊方方的暗影：比天空亮的（燈籠）才映
  vec3 dusk = textureLod(heaven, vec3(r.x, max(r.y, 0.02), r.z), rough * 4.0).rgb;
  above = dusk + max(above - dusk * 1.5 - 0.12, 0.0);
#endif
  color += above * fresnel * clamp(dot(ambient, vec3(0.6)), 0.0, 1.0);
  vec3 h = normalize(eye + sunWay);
  color += sunColor * sun * min(ggx(max(dot(n, h), 0.0), 0.05), 40.0) * 0.05;
  float lace = relief(q * 0.62 + a * 0.05 + mix(vec2(t * 0.4), -way * time * 1.5, run), 1).y;
  float foam = smoothstep(0.60, 0.74, vMix + (lace - 0.5) * 0.85 + 0.05 * sin(time * 0.9 + q.x * 0.8 + q.y * 0.6) + vFlow * 0.10);
  return mix(color, vec3(0.90, 0.95, 0.98) * (ambient + sunColor * sun), foam * 0.85);
}

void main() {
#ifndef SOLID
  // 擋在鏡頭和球中間的東西開一個窗，看得到球和前面的路
  if (focus.w > 0.0) {
    vec3 way = focus.xyz - cameraPosition;
    float l = length(way);
    vec3 d = way / l;
    vec3 q = vPos - cameraPosition;
    float t = dot(q, d);
    // 在畫面上離球左右、上下多遠：換算成球那麼遠的地方的公尺數
    float s = l / max(t, 0.05);
    float x = abs(dot(q, normalize(vec3(-d.z, 0.0, d.x)))) * s;
    float y = (q.y - d.y * t) * s;
    // 球在這個面的背後才真的擋到。跟球同一邊的（球旁邊的牆、球道的地面）留著，除非就在鏡頭前面、又在正中間
    float behind = 1.0;
    float level = 0.0;
#ifndef TREE
    vec3 n = cross(dFdx(vPos), dFdy(vPos));
    n *= inversesqrt(max(dot(n, n), 1e-30));
    behind = smoothstep(0.0, 0.05, dot(n, focus.xyz - vPos) * sign(dot(n, q)));
    // 整道牆都擋在中間：石塊的側面也一起溶掉，不然會留下一根一根的細柱
    behind = max(behind, smoothstep(0.0, 0.05, l - wall - t) * (1.0 - smoothstep(0.5, 0.8, abs(n.y))));
    // 從上面看到的地面
    level = smoothstep(0.6, 0.85, -n.y * sign(dot(n, q)));
#endif
    // 跟球一樣高的地方窄、往上變寬，矮邊只缺一個小口。越靠近鏡頭的東西開得越大
    float grow = 0.65 + 0.35 * s;
    float tall = min(0.6 * l, 3.0) * grow * mix(0.2, 1.0, pane.y);
    // 球沒被擋住的話，立在旁邊的東西也不會擋到前面的路，只留中間一道就好；貼在鏡頭前面的才照樣開大
    float spread = max(pane.x, 1.0 - smoothstep(0.3, 0.5, t / l));
    float wide = mix(focus.w * grow, tall, smoothstep(0.0, 0.6, y) * spread) * mix(0.5, 1.0, behind);
    float hole = 1.0 - smoothstep(0.55, 1.0, length(vec2(x / wide, max(y, 0.0) / tall)));
    hole *= max(behind, (1.0 - smoothstep(0.3, 0.5, t / l)) * (1.0 - level));
    // 在畫面上比球低的沒有擋到什麼，留著：矮牆只少掉上半截。離鏡頭越近切口越柔
    hole *= 1.0 - smoothstep(0.06, mix(0.45, 0.125, smoothstep(0.3, 0.9, t / l)), -y);
    // 地面只有高過球的坡才擋得到
    hole *= 1.0 - level * (1.0 - smoothstep(-0.12, 0.0, y));
    // 比球遠的不算
    hole *= 1.0 - smoothstep(l - mix(0.09, 0.6, smoothstep(0.3, 1.2, x)), l - 0.03, t);
    if (hole > dither(gl_FragCoord.xy) * 0.96 + 0.02) discard;
  }
  // 貼到鏡頭前面的葉子淡掉
  if (vLayer.x == 13 && 1.0 - smoothstep(0.7, 1.9, length(vPos - cameraPosition)) > dither(gl_FragCoord.xy) + 0.02) discard;
#endif
  vec3 geo = normalize(gl_FrontFacing ? vNormal : -vNormal);
  vec3 eye = normalize(cameraPosition - vPos);
  int base = vLayer.x;

  if (base == 14) {
    if (vFlow > 0.55) {
      outColor = vec4(haze(lava(geo), vPos), 1.0);
      return;
    }
    vec3 c = vTint * 1.7;
    if (vFlow > 0.2 && vFlow < 0.45) {
      // 水晶：半透明的，裡面有裂紋和亮光；稜線、尖端最亮，表面映著天空
      float nv = clamp(dot(geo, eye), 0.0, 1.0);
      vec3 r = refract(-eye, geo, 0.62);
      vec2 q = vec2(vPos.x + vPos.z * 0.6, vPos.y * 0.7 + vPos.z * 0.3) * 0.62;
      float near = relief(q + r.xy * 0.20, 2).x;
      float deep = paint(q * 0.55 + r.zy * 0.45 + 0.37, 2).g;
      float vein = smoothstep(0.35, 0.95, deep);
      c = vTint * (0.30 + 0.62 * vein + 0.30 * near);
      c += vTint * pow(1.0 - nv, 2.2) * 0.85;
      vec3 sky = mirror(vPos, reflect(-eye, geo), 0.12);
      vec3 h = normalize(eye + sunWay);
      c += sky * (0.10 + 0.75 * edge5(nv)) + sunColor * pow(max(dot(geo, h), 0.0), 90.0) * 0.9;
      vec3 cell = floor(vPos * 46.0);
      float spark = step(0.988, hash(cell)) * pow(0.5 + 0.5 * sin(time * 1.6 + hash(cell + 5.0) * 60.0), 6.0);
      c += (vTint + 0.25) * spark * 1.6;
      outColor = vec4(haze(c, vPos), 1.0);
      return;
    }
    if (vMix > 0.5) {
      // 窗戶：屋裡中間亮、上面暗，兩邊掛著窗簾
      vec2 q = fract(vUv);
      float lamp = exp(-dot((q - vec2(0.5, 0.42)) * vec2(1.5, 1.2), (q - vec2(0.5, 0.42)) * vec2(1.5, 1.2)) * 3.0);
      c = vTint * (0.42 + 1.35 * lamp) * mix(vec3(1.0), vec3(1.0, 0.8, 0.55), q.y * 0.7);
      float side = abs(q.x - 0.5);
      float hang = smoothstep(0.0, 0.03, side - 0.24 - 0.13 * sqrt(clamp(q.y, 0.0, 1.0)) - 0.16 * pow(1.0 - clamp(abs(q.y - 0.42) * 2.0, 0.0, 1.0), 2.0));
      c = mix(c, vTint * vec3(0.62, 0.40, 0.30) * (0.62 + 0.38 * sin(q.x * 95.0)), hang * 0.85);
    }
    c *= 0.94 + 0.06 * sin(time * 1.3 + floor(vPos.x) * 2.0 + floor(vPos.z) * 3.0);
    float f = edge5(dot(geo, eye));
    c += mirror(vPos, reflect(-eye, geo), 0.1) * (0.04 + 0.6 * f);
    outColor = vec4(haze(c, vPos), 1.0);
    return;
  }

#if defined(SHADED) && !defined(TREE)
  if (base == 16) {
    // 會轉的漩渦：波紋跟著東西一起轉，所以用貼圖座標，不用世界座標
    vec2 q = relief(vUv + time * 0.02, 1).xy * 2.0 - 1.0;
    vec3 nw = normalize(geo + vec3(q.x, 0.0, q.y) * 0.35);
    float lace = relief(vUv * 1.7 - time * 0.03, 1).y;
    float lit = lightSun * shade(vPos + vec3(0.0, 0.02, 0.0), 0.0012);
    vec3 light = lightUp * (0.35 + 0.65 * vSky) + sunColor * lit;
    float foam = smoothstep(0.52, 0.72, vMix + (lace - 0.5) * 0.9);
    vec3 water = mix(vTint * light, vec3(0.90, 0.95, 0.98) * light, foam * 0.85);
    water += mirror(vPos, reflect(-eye, nw), 0.08) * (0.03 + 0.97 * edge5(max(dot(nw, eye), 0.0)));
    outColor = vec4(haze(water, vPos), 1.0);
    return;
  }
#endif

#if defined(MAPPED) || defined(DOTTED)
  if (base == 16) {
#ifdef MAPPED
    vec3 glow = texture(lightMap, vLm).rgb;
    float lit = texture(sunMap, vLm).r;
#else
    vec3 glow = vGlow.rgb;
    float lit = vGlow.a;
#endif
    vec2 flow = vUv * 2.0 - 1.0;
    vec3 water = vec3(0.0);
    // 從平的水面彎下來的地方，慢慢換成瀑布
    float steep = dot(flow, flow) > 0.3 ? 1.0 - smoothstep(0.50, 0.92, abs(geo.y)) : 0.0;
    float bright = lit * shade(vPos + vec3(0.0, 0.02, 0.0), 0.0012);
#ifdef ISLES
    if (vLayer.y == 6) {
      outColor = vec4(haze(tears(eye, glow * glow * range), vPos), 1.0);
      return;
    }
#endif
    if (steep < 1.0) water = pond(geo, eye, glow * glow * range, bright);
#if defined(ISLES) && defined(DOTTED)
    if (vOpen.x > 0.0) water = parted(water, geo, eye, glow * glow * range, bright);
#endif
    if (steep > 0.0) {
      vec4 fall = cascade(glow * glow * range, lit);
      if (fall.a < 0.0 && steep > 0.9) discard;
      water = mix(water, fall.rgb, steep);
    }
    outColor = vec4(haze(water, vPos), 1.0);
    return;
  }
#endif

  vec2 uv = vUv;
  vec4 nr = relief(uv, base);
  vec3 albedo = paint(uv, base).rgb;
  if (base == 2) {
    // 冰：下面還有一層，隨著視線移動，看起來有厚度
    vec3 r = refract(-eye, geo, 0.76);
    vec2 deep = uv + r.xz * 0.05;
    vec3 under = paint(deep * 1.7 + 0.31, 2).rgb;
    albedo = mix(albedo, albedo * under * 1.7, 0.55);
  }
  if (base == 0) {
    // 球道割成一格一格的深淺，看得出距離和坡度
    vec2 w = max(fwidth(uv), 1e-4);
    vec2 tri = abs(fract(uv * 0.5) - 0.5) * 2.0;
    vec2 c = clamp((tri - 0.5) / w + 0.5, 0.0, 1.0);
    float k = c.x * c.y + (1.0 - c.x) * (1.0 - c.y);
    albedo *= mix(0.86, 1.06, k);
  }
  albedo *= vTint;

  vec3 n = detail(geo, vPos, uv, nr.xy * 2.0 - 1.0, base == 2 ? 0.35 : 1.0);
  float rough = nr.z;
  float metal = base == 10 ? 0.75 : 0.0;
#ifdef SOLID
  if (base == 10) {
    // 推桿：電鍍的金屬，不要鐵鏽
    albedo = vTint;
    n = geo;
    rough = 0.24;
  }
#endif

  // 蓋在上面的第二層（雪）
  int over = vLayer.y;
  float once = REPEAT[over];
  vec2 at = abs(geo.y) < 0.45 ? vec2(vPos.x + vPos.z, vPos.y) / once : vPos.xz / once;
  vec4 nr2 = relief(at, over);
  vec3 c2 = paint(at, over).rgb;
  if (over == 17 || over == 15) c2 *= cover;
  if (vMix > 0.004) {
    float k = smoothstep(0.4, 0.6, vMix + (nr.y - 0.5) * 0.9 + (nr2.x - 0.5) * 0.3);
    if (k > 0.0) {
      vec2 t = nr2.xy * 2.0 - 1.0;
      vec3 n2 = normalize(geo + vec3(t.x, 0.0, -t.y) * 0.8);
      albedo = mix(albedo, c2, k);
      n = normalize(mix(n, n2, k));
      rough = mix(rough, nr2.z, k);
      metal *= 1.0 - k;
      if (k > 0.5) base = over;
    }
  }

  // 烘好的光
  vec3 ambient;
  float sun;
#ifdef MAPPED
  ambient = texture(lightMap, vLm).rgb;
  ambient *= ambient * range;
  sun = texture(sunMap, vLm).r;
#endif
#ifdef DOTTED
  ambient = vGlow.rgb * vGlow.rgb * range;
  sun = vGlow.a;
#endif
#ifdef TREE
  ambient = vGlow.rgb * vGlow.rgb * range * mix(0.42, 1.0, vSkyValue());
  sun = vGlow.a * max(dot(geo, sunWay), 0.0) * smoothstep(0.05, 0.55, vSkyValue());
#endif
#if defined(SHADED) && !defined(TREE)
  ambient = mix(lightDown, lightUp, geo.y * 0.5 + 0.5) * (0.3 + 0.7 * vSky);
  sun = lightSun * max(dot(geo, sunWay), 0.0);
#endif
#ifdef ISLES
  float under = soak(vPos);
  if (under > 0.0) {
    // 潟湖底下：光在水面上折來折去，照成一條一條的
    float web = caustic(vPos.xz + vPos.y * 0.45) * (0.45 + 0.55 * clamp(geo.y, 0.0, 1.0));
    ambient = ambient * (0.62 + 0.75 * web) + vec3(0.05, 0.16, 0.17) * web * 0.8;
    sun *= 0.35 + 0.9 * web;
  }
  ambient += sparkle(vPos, n);
#endif
  // 太陽照到的程度是照平的面算的，換成有凹凸的法線
  float flatLight = max(dot(geo, sunWay), 0.0);
  float bumpy = max(dot(n, sunWay), 0.0);
  sun *= clamp(bumpy / max(flatLight, 0.16), 0.0, 1.45);
  sun *= shade(vPos + geo * 0.02, 0.0012);
  // 陰影裡也要看得出凹凸：朝上的亮、朝下的暗
  ambient *= clamp(1.0 + 0.55 * (n.y - geo.y) + 0.3 * dot(n - geo, eye), 0.45, 1.5);

  // 球貼近的地方照不到天空
  for (int i = 0; i < 8; i++) {
    if (balls[i].w <= 0.0) continue;
    vec3 d = balls[i].xyz - vPos;
    float l2 = max(dot(d, d), balls[i].w * balls[i].w);
    if (l2 < 0.4) ambient *= 1.0 - clamp(dot(geo, d) / sqrt(l2), 0.0, 1.0) * balls[i].w * balls[i].w / l2 * 0.92;
  }

  vec3 diffuse = albedo * (1.0 - metal) * (ambient + sunColor * sun);
  vec3 f0 = mix(vec3(0.04), albedo, metal);
  float nv = max(dot(n, eye), 0.02);
  vec3 h = normalize(eye + sunWay);
  float a = max(rough * rough, 0.012);
  vec3 fresnel = f0 + (max(vec3(1.0 - rough), f0) - f0) * edge5(nv);
  float open = clamp(dot(ambient, vec3(0.45)) + sun * 0.3, 0.0, 1.0);
  vec3 shine = mirror(vPos, reflect(-eye, n), rough) * fresnel * open;
  if (base == 2) {
    shine *= 1.7;
    // 冰上的倒影：反射的方向打得到哪一顆球
    vec3 r = reflect(-eye, normalize(mix(geo, n, 0.35)));
    for (int i = 0; i < 8; i++) {
      if (balls[i].w <= 0.0) continue;
      vec3 d = balls[i].xyz - vPos;
      float along = dot(d, r);
      float off2 = dot(d, d) - along * along;
      float hit = (1.0 - smoothstep(0.55, 1.15, sqrt(max(off2, 0.0)) / balls[i].w)) * step(0.0, along) * exp(-max(along, 0.0) * 1.4);
      shine = mix(shine, ballTint[i] * (ambient + sunColor * sun * 0.5) * 0.9, hit * 0.62);
    }
  }
  float spec = min(ggx(max(dot(n, h), 0.0), a), 60.0) * 0.25;
  shine += sunColor * sun * spec * (f0 + (1.0 - f0) * edge5(dot(eye, h))) * 3.0;
  vec3 color = diffuse + shine;

  if (base == 1) {
    // 雪：逆光時透一點光，還有會閃的冰晶
    float back = pow(max(dot(-eye, sunWay), 0.0), 3.0);
    color += sunColor * sun * back * 0.12;
    vec3 cell = floor(vPos * 130.0);
    float far = length(cameraPosition - vPos);
    vec3 g = normalize(vec3(hash(cell), hash(cell + 7.1), hash(cell + 13.7)) - 0.5);
    float glint = pow(max(dot(normalize(g + geo * 0.6), h), 0.0), 420.0) * step(0.93, hash(cell + 3.3));
    color += sunColor * sun * glint * 9.0 * (1.0 - smoothstep(4.0, 9.0, far));
  }
  if (base == 13) {
    // 葉子：背光透出來
    color += albedo * sunColor * vGlowSun() * pow(max(dot(-eye, sunWay), 0.0), 2.0) * 0.35;
  }
  outColor = vec4(haze(color, vPos), 1.0);
}
`

export type Kind = 'mapped' | 'dotted' | 'tree' | 'mover'

/**
 * 只有某些地方才有的畫法，要用的才編譯：
 * - `ISLES`：跳島的海（會分開的海、看得到底的潟湖、藍眼淚）
 * - `CROP`：割得掉的稻子
 * - `FLAP`：會飄的旗子、會游的魚
 */
export type Extra = 'ISLES' | 'CROP' | 'FLAP'

export function makeLook(u: Shared, kind: Kind, own: Record<string, IUniform> = {}, extra: Extra[] = []): ShaderMaterial {
  const defines: Record<Kind, Record<string, string>> = {
    mapped: { MAPPED: '' },
    dotted: { DOTTED: '' },
    tree: { TREE: '', SHADED: '' },
    mover: { SHADED: '' },
  }
  const helpers = kind === 'tree' ? 'float vSkyValue() { return vSky; }\nfloat vGlowSun() { return vGlow.a; }' : kind === 'mover' ? 'float vGlowSun() { return lightSun; }' : 'float vGlowSun() { return 0.4; }'
  return new ShaderMaterial({
    glslVersion: GLSL3,
    defines: { ...defines[kind], ...Object.fromEntries(extra.map((k) => [k, ''])), ...(extra.includes('ISLES') ? { SPARKS, RINGS } : {}) },
    uniforms: Object.assign(own, u) as Record<string, IUniform>,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT.replace('void main() {', `${helpers}\n\nvoid main() {`),
  })
}
