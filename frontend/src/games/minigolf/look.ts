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
  fogNear: IUniform<Color>
  fogSun: IUniform<Color>
  /** 濃度、從哪個高度開始變薄、變薄多快 */
  fog: IUniform<Vector3>
  time: IUniform<number>
  shadowMap: IUniform<Texture | null>
  shadowMatrix: IUniform<Matrix4>
  /** 鏡頭跟著的球：擋在中間的東西會變成網點 */
  focus: IUniform<Vector4>
  /** 隔著牆看球（0～1）：貼在球後面的牆也開一個大窗 */
  wall: IUniform<number>
  wind: IUniform<Vector2>
  /** 每一顆球的位置（w 是半徑，0 是沒有）和顏色：貼地的陰影、冰上的倒影 */
  balls: IUniform<Vector4[]>
  ballTint: IUniform<Vector3[]>
}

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
  fogNear: { value: new Color(0.6, 0.72, 0.9) },
  fogSun: { value: new Color(1, 0.86, 0.68) },
  fog: { value: new Vector3(0.006, 0, 0.05) },
  time: { value: 0 },
  shadowMap: { value: null },
  shadowMatrix: { value: new Matrix4() },
  focus: { value: new Vector4(0, 0, 0, 0) },
  wall: { value: 0 },
  wind: { value: new Vector2(0.6, 0.3) },
  balls: { value: Array.from({ length: 8 }, () => new Vector4()) },
  ballTint: { value: Array.from({ length: 8 }, () => new Vector3()) },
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
uniform float time;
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
  p = p * spot.w;
  p = vec3(p.x * turn.x + p.z * turn.y, p.y, -p.x * turn.y + p.z * turn.x) + spot.xyz;
  n = vec3(n.x * turn.x + n.z * turn.y, n.y, -n.x * turn.y + n.z * turn.x);
  float w = kind.w / 255.0;
  float gust = sin(time * 0.9 + spot.x * 0.35 + spot.z * 0.21) * 0.6 + sin(time * 2.3 + spot.x + local.y * 1.7) * 0.25;
  p.xz += wind * gust * w * 0.10 * spot.w;
  p.y += sin(time * 1.7 + local.x * 3.0 + local.z * 2.0 + spot.z) * w * 0.02;
  vGlow = mix(low, top, clamp(local.y / 6.0, 0.0, 1.0));
#else
#ifdef CLOTH
  float far = kind.w / 255.0;
  float beat = time * 5.2 - far * 6.5;
  p.z += (sin(beat) * 0.075 + sin(beat * 1.7 + 1.3) * 0.03) * far;
  p.y += sin(beat * 0.8 + 0.6) * 0.02 * far - far * far * 0.05;
  n = normalize(n + vec3(cos(beat) * 0.75 * far * sign(n.z), 0.0, 0.0));
#endif
  vec4 at = modelMatrix * vec4(p, 1.0);
  p = at.xyz;
  n = mat3(modelMatrix) * n;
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

vec3 haze(vec3 color, vec3 p) {
  vec3 way = p - cameraPosition;
  float far = length(way);
  way /= max(far, 1e-3);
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
vec3 mirror(vec3 p, vec3 r, float rough) {
  float size = aroundAt.w;
  if (size > 0.0) {
    vec3 o = p - aroundAt.xyz;
    float b = dot(o, r);
    float c = dot(o, o) - size * size;
    float t = -b + sqrt(max(b * b - c, 0.0));
    r = o + r * t;
  }
  return textureLod(around, r, rough * 6.0).rgb;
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
uniform vec4 balls[8];
uniform vec3 ballTint[8];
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

/** 瀑布：一絲一絲往下掉，越下面越白、越散。第四個數小於 0 的地方是空的 */
vec4 cascade(vec3 ambient, float sun) {
  vec2 way = vUv * 2.0 - 1.0;
  float side = dot(vPos.xz, normalize(vec2(-way.y, way.x)));
  float k = relief(vec2(side * 0.31, vPos.y * 0.055 + time * 0.42), 1).y * 0.55 + relief(vec2(side * 0.83 + 0.37, vPos.y * 0.10 + time * 0.66), 1).y * 0.45;
  float strand = clamp((k - 0.5) * 3.4 + 0.5, 0.0, 1.0);
  vec3 c = mix(vTint * 1.25, vec3(0.90, 0.95, 0.97), smoothstep(0.30, 0.95, strand * 0.75 + vMix * 0.42));
  return vec4(c * (ambient * 1.15 + sunColor * sun), strand - (vMix - 0.35) * 0.62);
}

/** 水面：兩層波紋往不同方向漂，靠岸的地方顏色淡、有泡沫 */
vec3 pond(vec3 eye, vec3 ambient, float sun) {
  vec2 q = vPos.xz;
  float t = time * (0.05 + 0.32 * vFlow);
  // 渠道：貼圖座標存的是水往哪個方向流；池塘和海沒有方向
  vec2 way = vUv * 2.0 - 1.0;
  float run = step(0.3, dot(way, way));

  vec2 a = relief(q * mix(0.21, 0.34, run) + mix(vec2(t, t * 0.6), -way * time * 0.75, run), 1).xy * 2.0 - 1.0;
  vec2 b = relief(q.yx * 0.47 + mix(vec2(-t * 1.3, t * 0.9), -way.yx * time * 1.25, run), 1).xy * 2.0 - 1.0;
  float far = length(cameraPosition - vPos);
  vec3 n = normalize(vec3((a.x + b.x) * 0.5, 1.6 + far * 0.05, (a.y + b.y) * 0.5));
  float nv = max(dot(n, eye), 0.0);
  float fresnel = 0.03 + 0.97 * edge5(nv);
  vec3 deep = vTint * 0.75;
  vec3 color = mix(deep, vTint * 1.6 + 0.05, vMix * vMix) * (ambient + sunColor * sun * 0.45);
  color += mirror(vPos, reflect(-eye, n), 0.06) * fresnel * clamp(dot(ambient, vec3(0.6)), 0.0, 1.0);
  vec3 h = normalize(eye + sunWay);
  color += sunColor * sun * min(ggx(max(dot(n, h), 0.0), 0.05), 40.0) * 0.05;
  float lace = relief(q * 0.62 + a * 0.05 + mix(vec2(t * 0.4), -way * time * 1.5, run), 1).y;
  float foam = smoothstep(0.60, 0.74, vMix + (lace - 0.5) * 0.85 + 0.05 * sin(time * 0.9 + q.x * 0.8 + q.y * 0.6) + vFlow * 0.10);
  return mix(color, vec3(0.90, 0.95, 0.98) * (ambient + sunColor * sun), foam * 0.85);
}

void main() {
  // 擋在鏡頭和球中間的東西：中間打洞
#ifndef SOLID
  if (focus.w > 0.0) {
    vec3 way = focus.xyz - cameraPosition;
    float l = length(way);
    vec3 d = way / l;
    float t = dot(vPos - cameraPosition, d);
    float off = length(vPos - cameraPosition - d * t);
    float wide = mix(focus.w, 1.8, wall) * (0.35 + 0.65 * t / l);
    // 平常只管離球一段距離的東西；隔著牆看的時候，貼著球的牆也要（比球低的地面不算）
    float close = wall * (1.0 - smoothstep(l - 0.09, l - 0.03, t)) * smoothstep(-0.02, 0.05, vPos.y - focus.y);
    float hole = (1.0 - smoothstep(0.55, 1.0, off / wide)) * max(1.0 - smoothstep(l - 2.0, l - 1.4, t), close);
#ifdef MAPPED
    // 地面在畫面上比球低就沒有擋到球，不用破（鏡頭貼著小丘、在彎道裡的時候，腳邊才不會黑一塊）
    float low = (cameraPosition.y + d.y * t - vPos.y) / max(t, 0.05);
    hole *= 1.0 - step(0.5, vNormal.y) * smoothstep(mix(0.01, 0.06, wall), mix(0.04, 0.11, wall), low);
#endif
    if (hole > dither(gl_FragCoord.xy) + 0.02) discard;
  }
  // 貼到鏡頭前面的葉子淡掉
  if (vLayer.x == 13 && 1.0 - smoothstep(0.7, 1.9, length(vPos - cameraPosition)) > dither(gl_FragCoord.xy) + 0.02) discard;
#endif
  vec3 geo = normalize(gl_FrontFacing ? vNormal : -vNormal);
  vec3 eye = normalize(cameraPosition - vPos);
  int base = vLayer.x;

  if (base == 14) {
    vec3 c = vTint * 1.7;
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
    vec3 water;
    if (dot(flow, flow) > 0.3 && abs(geo.y) < 0.62) {
      vec4 fall = cascade(glow * glow * range, lit);
      if (fall.a < 0.0) discard;
      water = fall.rgb;
    } else {
      water = pond(eye, glow * glow * range, lit * shade(vPos + vec3(0.0, 0.02, 0.0), 0.0012));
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

export function makeLook(u: Shared, kind: Kind, own: Record<string, IUniform> = {}): ShaderMaterial {
  const defines: Record<Kind, Record<string, string>> = {
    mapped: { MAPPED: '' },
    dotted: { DOTTED: '' },
    tree: { TREE: '', SHADED: '' },
    mover: { SHADED: '' },
  }
  const helpers = kind === 'tree' ? 'float vSkyValue() { return vSky; }\nfloat vGlowSun() { return vGlow.a; }' : kind === 'mover' ? 'float vGlowSun() { return lightSun; }' : 'float vGlowSun() { return 0.4; }'
  return new ShaderMaterial({
    glslVersion: GLSL3,
    defines: defines[kind],
    uniforms: Object.assign(own, u) as Record<string, IUniform>,
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT.replace('void main() {', `${helpers}\n\nvoid main() {`),
  })
}
