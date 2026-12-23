import { createRng, hashText, type Rng } from '../kit/random'

type Rgb = [number, number, number]

export type Planet = {
  kind: string
  icon: string
  /** 著色器的參數 */
  look: {
    seed: Rgb
    /** 由低到高的四種地形顏色 */
    colors: [Rgb, Rgb, Rgb, Rgb]
    air: Rgb
    /** 低於這個高度是海，0 = 沒有海 */
    sea: number
    scale: number
    bands: number
    clouds: number
    ice: number
    /** 岩漿或城市燈光：暗的那面會發光 */
    glow: number
    ring: number
    ringColor: Rgb
    tilt: number
    spin: number
    moons: number
  }
  facts: { label: string; value: string }[]
  slogan: string
}

function hsl(h: number, s: number, l: number): Rgb {
  const f = (n: number) => {
    const k = (n + (((h % 360) + 360) % 360) / 30) % 12
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  return [f(0), f(8), f(4)]
}

type Kind = {
  name: string
  icon: string
  weight: number
  paint: (rng: Rng, hue: number) => Partial<Planet['look']> & { colors: Planet['look']['colors']; air: Rgb }
  temperature: [number, number]
  people: string[]
  goods: string[]
}

const KINDS: Kind[] = [
  {
    name: '海洋行星', icon: '🌊', weight: 5, temperature: [12, 28],
    paint: (rng, h) => ({ colors: [hsl(205 + rng.range(-20, 25), 0.75, 0.2), hsl(200 + rng.range(-20, 25), 0.65, 0.42), hsl(h, 0.35, 0.5), hsl(h + 20, 0.25, 0.75)], air: hsl(205, 0.8, 0.7), sea: rng.range(0.5, 0.6), clouds: rng.range(0.4, 0.9), ice: rng.range(0.1, 0.5) }),
    people: ['會講話的海獺', '愛開會的章魚', '很有禮貌的鯨魚', '戴草帽的漁夫'], goods: ['海鹽焦糖', '漂流瓶', '不會沉的石頭', '浪花標本'],
  },
  {
    name: '叢林行星', icon: '🌿', weight: 4, temperature: [22, 36],
    paint: (rng, h) => ({ colors: [hsl(170, 0.5, 0.22), hsl(120 + rng.range(-25, 30), 0.5, 0.3), hsl(95 + rng.range(-25, 25), 0.45, 0.42), hsl(h, 0.4, 0.65)], air: hsl(150, 0.5, 0.7), sea: rng.range(0.38, 0.46), clouds: rng.range(0.5, 1), ice: 0 }),
    people: ['長翅膀的園藝師', '會走路的盆栽', '一整村的樹懶', '講話很慢的樹'], goods: ['會唱歌的花', '自己長出來的椅子', '三十種綠色顏料', '永遠不會枯的蔥'],
  },
  {
    name: '沙漠行星', icon: '🏜️', weight: 4, temperature: [35, 68],
    paint: (rng) => ({ colors: [hsl(22, 0.6, 0.3), hsl(28 + rng.range(-10, 10), 0.6, 0.48), hsl(36, 0.65, 0.62), hsl(44, 0.7, 0.8)], air: hsl(32, 0.7, 0.7), bands: rng.range(0, 0.25), clouds: rng.range(0, 0.2) }),
    people: ['戴墨鏡的駱駝', '賣冰的精靈', '迷路三百年的旅人', '很會算命的蜥蜴'], goods: ['冰塊（限量）', '會動的沙畫', '太陽能帽子', '海市蜃樓明信片'],
  },
  {
    name: '冰雪行星', icon: '❄️', weight: 4, temperature: [-90, -15],
    paint: (rng) => ({ colors: [hsl(215, 0.45, 0.35), hsl(200 + rng.range(-10, 20), 0.4, 0.6), hsl(195, 0.35, 0.8), [0.97, 0.98, 1]], air: hsl(200, 0.8, 0.8), sea: rng.range(0, 0.35), clouds: rng.range(0.1, 0.5), ice: 1 }),
    people: ['怕熱的企鵝', '永遠在滑雪的人', '用雪蓋的市政府', '不肯融化的雪人'], goods: ['極光罐頭', '不會化的冰淇淋', '毛線做的火車', '三層棉被'],
  },
  {
    name: '熔岩行星', icon: '🌋', weight: 3, temperature: [480, 1200],
    paint: (rng) => ({ colors: [hsl(14, 0.95, 0.5), hsl(8, 0.6, 0.18), hsl(0, 0.15, 0.14), hsl(20, 0.15, 0.3)], air: hsl(12, 0.9, 0.6), glow: rng.range(0.7, 1), clouds: rng.range(0, 0.3) }),
    people: ['隔熱手套專賣店老闆', '脾氣很好的火龍', '用岩漿煮麵的師傅', '從來不洗冷水澡的人'], goods: ['現烤地瓜', '黑曜石筷子', '永遠熱著的便當', '火山灰洗面乳'],
  },
  {
    name: '氣態巨行星', icon: '🪐', weight: 5, temperature: [-150, -60],
    paint: (rng, h) => ({ colors: [hsl(h, 0.45, 0.35), hsl(h + 25, 0.5, 0.55), hsl(h + 45, 0.45, 0.7), hsl(h + 60, 0.4, 0.85)], air: hsl(h + 30, 0.6, 0.75), bands: rng.range(0.75, 1), clouds: 0 }),
    people: ['住在熱氣球上的人', '沒有腳的居民', '靠放風箏維生的家族', '一直往下掉的郵差'], goods: ['罐裝颱風', '漂浮家具', '沒有重量的甜甜圈', '雲朵枕頭'],
  },
  {
    name: '珍奶行星', icon: '🧋', weight: 1, temperature: [4, 65],
    paint: (rng) => ({ colors: [hsl(20, 0.6, 0.1), hsl(28, 0.45, 0.52), hsl(32, 0.5, 0.64), hsl(36, 0.6, 0.8)], air: hsl(30, 0.6, 0.75), scale: 5 + rng.range(0, 2), bands: 0.2, clouds: 0.3 }),
    people: ['微糖微冰族', '全糖正常冰族', '負責攪拌的巨人', '咬吸管的居民'], goods: ['珍珠（大顆）', '粗吸管', '第二杯半價券', '永遠攪不散的奶蓋'],
  },
  {
    name: '水晶行星', icon: '💎', weight: 2, temperature: [-40, 10],
    paint: (rng, h) => ({ colors: [hsl(h, 0.6, 0.22), hsl(h + 30, 0.6, 0.45), hsl(h + 60, 0.7, 0.68), hsl(h + 80, 0.8, 0.88)], air: hsl(h + 40, 0.8, 0.75), scale: rng.range(3, 4.5), glow: rng.range(0.2, 0.5), clouds: 0 }),
    people: ['會反光的居民', '只在月圓說話的僧侶', '收集回音的人', '怕指紋的管家'], goods: ['裝得下回憶的石頭', '會發光的彈珠', '一整座山的稜鏡', '聽得見的顏色'],
  },
]

const RULES = ['不可以在星期三吹口哨', '進門要先脫影子', '不能問別人幾歲', '看到流星要假裝沒看到', '左腳先下飛船', '吃飯前要先謝謝湯匙', '不可以叫貓的本名', '晚上十點後不准討論工作', '借了要還，還了要再借', '禁止帶走任何一粒沙']
const LANGUAGES = ['哼歌', '比手畫腳', '倒過來的中文', '用跳的', '只有母音', '貼圖', '台語（有外星腔）', '沉默，非常流利', '嘆氣（四個聲調）', '摩斯密碼']
const SLOGANS = ['來了就不想回去，因為飛船沒油了。', '宇宙這麼大，剛好遇見你。', '本星球禁止加班。', '風景免費，空氣酌收清潔費。', '每個人都值得有一顆自己的星球。', '請勿餵食居民。', '三百年來零客訴（沒有人回得去）。', '全銀河系最適合發呆的地方。', '歡迎移民，資格：很會睡覺。', '離家很遠，但是有家的感覺。']

export function planetOf(name: string): Planet {
  const rng = createRng(hashText(`planet:${name.trim()}`))
  const drawn = rng.weighted(KINDS, (k) => k.weight)
  // 彩蛋：名字裡有奶茶的，一定是珍奶行星
  const kind = /珍奶|珍珠|奶茶/.test(name) ? KINDS.find((k) => k.name === '珍奶行星')! : drawn
  const hue = rng.range(0, 360)
  const painted = kind.paint(rng, hue)
  const gas = kind.name === '氣態巨行星'
  const ring = rng.chance(gas ? 0.65 : 0.22) ? rng.range(0.45, 1) : 0
  const moons = rng.weighted([0, 1, 2, 3], (n) => [3, 5, 3, 1][n])
  const diameter = Math.round(gas ? rng.range(60000, 190000) : rng.range(2800, 21000))
  const gravity = gas ? rng.range(1.2, 3.4) : (diameter / 12742) * rng.range(0.75, 1.25)
  const hours = rng.range(5, 90)
  const year = Math.round(rng.range(30, 2400))
  const temperature = Math.round(rng.range(...kind.temperature))
  return {
    kind: kind.name,
    icon: kind.icon,
    look: {
      seed: [rng.range(0, 90), rng.range(0, 90), rng.range(0, 90)],
      sea: 0,
      scale: rng.range(1.7, 3.1),
      bands: 0,
      clouds: 0.3,
      ice: 0,
      glow: 0,
      ring,
      ringColor: hsl(hue + 30, 0.35, 0.72),
      tilt: rng.range(-0.5, 0.5),
      spin: rng.range(0.05, 0.13) * (rng.chance(0.85) ? 1 : -1),
      moons,
      ...painted,
    },
    facts: [
      { label: '直徑', value: `${diameter.toLocaleString()} 公里` },
      { label: '重力', value: `地球的 ${gravity.toFixed(2)} 倍` },
      { label: '一天', value: `${hours.toFixed(1)} 小時` },
      { label: '一年', value: `${year} 個地球日` },
      { label: '均溫', value: `${temperature}°C` },
      { label: '衛星', value: moons ? `${moons} 顆` : '沒有，晚上很暗' },
      { label: '居民', value: `${rng.pick(kind.people)}，共 ${(rng.int(9000) + 1).toLocaleString()} 位` },
      { label: '官方語言', value: rng.pick(LANGUAGES) },
      { label: '特產', value: rng.pick(kind.goods) },
      { label: '當地禁忌', value: rng.pick(RULES) },
    ],
    slogan: rng.pick(SLOGANS),
  }
}

const VERTEX = `#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`

// 亂數放在一張 256×256 的貼圖裡查，不用算式湊：算式版的程式展開後太大，Windows 上第一次編譯會讓整頁卡住兩三秒，
// 而且每種顯示卡的小數誤差不同，同一個名字會變成不同的星球
const FRAGMENT = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform sampler2D dice;
uniform vec2 res; uniform float t;
uniform vec3 seed, c0, c1, c2, c3, air, ringColor;
uniform float sea, scale, bands, clouds, ice, glow, ring, tilt, spin, moons;
out vec4 result;

const vec3 sun = normalize(vec3(-0.62, 0.42, 0.66));

vec2 cell(ivec2 p) { return texelFetch(dice, p & 255, 0).rg; }
// g 是下一層（z + 1）的 r，所以查四格就有立方體的八個角
float noise(vec3 x) {
  vec3 i = floor(x), f = x - i; f = f * f * (3.0 - 2.0 * f);
  ivec2 p = ivec2(i.xy) + ivec2(37, 17) * int(i.z);
  vec2 v = mix(mix(cell(p), cell(p + ivec2(1, 0)), f.x), mix(cell(p + ivec2(0, 1)), cell(p + ivec2(1, 1)), f.x), f.y);
  return mix(v.x, v.y, f.z);
}
float fbm(vec3 p, int octaves) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < octaves; i++) { v += a * noise(p); p = p * 2.03 + 11.7; a *= 0.5; }
  return v;
}
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

float height(vec3 q, int octaves) {
  vec3 p = q * scale + seed;
  float h = fbm(p + 0.8 * fbm(p * 1.3 + 4.0, octaves), octaves);
  float band = 0.5 + 0.5 * sin(q.y * 11.0 + 3.2 * fbm(vec3(q.x * 1.2, q.y * 5.0, q.z * 1.2) + seed, 4));
  return clamp(mix((h - 0.22) * 1.7, band * 0.75 + h * 0.3, bands), 0.0, 1.0);
}

// 環在赤道面上，往觀察者傾斜；q 是轉正之後的位置
vec4 ringAt(vec2 q) {
  float squash = 0.26;
  float r = length(vec2(q.x, q.y / squash));
  if (ring <= 0.0 || r < 1.32 || r > 2.15) return vec4(0.0);
  float a = 0.35 + 0.65 * noise(vec3(r * 26.0, seed.x, 1.0));
  a *= smoothstep(1.32, 1.42, r) * smoothstep(2.15, 1.98, r) * (1.0 - 0.85 * smoothstep(0.025, 0.0, abs(r - 1.78)));
  vec3 disc = vec3(q.x, 0.0, -q.y / squash), side = vec3(sun.x, 0.0, sun.z);
  float shade = 1.0 - 0.75 * smoothstep(0.1, 0.7, dot(normalize(disc), -normalize(side))) * smoothstep(1.05, 0.7, abs(cross(side, disc).y));
  return vec4(ringColor * shade, a * ring);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * res) / min(res.x, res.y) * 2.0 * 1.32;
  if (ring > 0.0) uv *= 1.28;
  vec3 col = vec3(0.012, 0.016, 0.035);
  // 星空
  vec2 g = uv * 21.0; ivec2 id = ivec2(floor(g)) + int(seed.z);
  vec2 s = cell(id), spot = cell(id + 91);
  col += step(0.72, s.x) * smoothstep(0.09, 0.0, length(fract(g) - 0.5 - 0.6 * (spot - 0.5))) * (0.4 + 0.6 * s.y) * (0.75 + 0.25 * sin(t * 1.7 + s.x * 90.0));
  col += 0.10 * air * pow(fbm(vec3(uv * 0.8, seed.x), 4), 3.0);

  float r = length(uv);
  vec2 level = rot(tilt) * uv;
  vec4 belt = ringAt(level);
  bool front = level.y < 0.0;
  if (r > 1.0 && !front) col = mix(col, belt.rgb, belt.a);

  // 大氣的光暈
  float sunny = clamp(dot(normalize(vec3(uv, 0.25)), sun) * 0.7 + 0.45, 0.0, 1.0);
  col += air * sunny * exp(-max(r - 1.0, 0.0) * 9.0) * 0.55;

  if (r < 1.0) {
    vec3 n = vec3(uv, sqrt(1.0 - r * r));
    vec3 q = n; q.xy = rot(tilt) * q.xy; q.yz = rot(-0.26) * q.yz; q.xz = rot(t * spin + seed.x) * q.xz;
    float h = height(q, 6);
    float water = sea > 0.0 ? 1.0 - smoothstep(sea - 0.01, sea + 0.01, h) : 0.0;
    float land = sea > 0.0 ? clamp((h - sea) / (1.0 - sea), 0.0, 1.0) : h;
    vec3 base = sea > 0.0 ? mix(c2 * 0.75, c2, smoothstep(0.0, 0.25, land)) : mix(c0, c1, smoothstep(0.12, 0.4, h));
    base = mix(base, c2, smoothstep(0.38, 0.62, h) * step(sea, 0.0));
    base = mix(base, c3, smoothstep(0.62, 0.9, sea > 0.0 ? land * 1.4 : h));
    base = mix(base, mix(c0, c1, smoothstep(sea - 0.35, sea, h)), water);
    base = mix(base, vec3(0.94, 0.97, 1.0), smoothstep(0.92 - ice * 0.45, 1.0 - ice * 0.35, abs(q.y) + 0.16 * h) * step(0.001, ice));
    // 用高度差當作地形起伏，讓光影有立體感；細節少算幾層就夠了
    vec3 bump = n; float e = 0.012;
    if (bands < 0.6) {
      float low = height(q, 5);
      bump = normalize(n - (1.0 - water) * 0.05 / e * vec3(height(q + vec3(e, 0.0, 0.0), 5) - low, height(q + vec3(0.0, e, 0.0), 5) - low, 0.0));
    }
    float light = clamp(dot(bump, sun), 0.0, 1.0);
    float soft = smoothstep(-0.12, 0.35, dot(n, sun));
    vec3 surf = base * (0.035 + 1.15 * light * soft);
    surf += water * pow(clamp(dot(reflect(-sun, n), vec3(0.0, 0.0, 1.0)), 0.0, 1.0), 38.0) * 0.65;
    float cl = smoothstep(0.52, 0.74, fbm(q * 2.6 + vec3(t * 0.012, 0.0, 0.0) + seed.yzx, 5)) * clouds;
    surf = mix(surf, vec3(0.97) * (0.04 + soft * light * 1.1), cl * 0.85);
    // 岩漿、水晶：低的地方自己會亮
    surf += glow * c0 * smoothstep(0.42, 0.1, h) * (1.0 - 0.6 * soft) * 1.5;
    surf += air * pow(1.0 - n.z, 2.6) * soft * 0.9;
    col = mix(col, surf, smoothstep(1.0, 0.985, r));
  }
  if (front) col = mix(col, belt.rgb, belt.a);

  // 衛星
  for (int i = 0; i < 3; i++) {
    if (float(i) >= moons) break;
    float k = float(i);
    float a = t * (0.16 - 0.04 * k) + seed.y + k * 2.4;
    float d = 1.5 + 0.22 * k, size = 0.075 - 0.014 * k;
    vec2 m = rot(-tilt) * vec2(cos(a) * d, sin(a) * d * 0.3);
    float behind = step(0.0, sin(a));
    vec2 v = (uv - m) / size; float mr = length(v);
    if (mr < 1.0 && !(behind > 0.5 && r < 1.0)) {
      vec3 mn = vec3(v, sqrt(1.0 - mr * mr));
      float crater = 0.72 + 0.4 * noise(mn * 4.0 + k * 9.0 + seed);
      col = mix(col, vec3(0.78, 0.76, 0.72) * crater * (0.05 + clamp(dot(mn, sun), 0.0, 1.0)), smoothstep(1.0, 0.92, mr));
    }
  }
  result = vec4(pow(clamp(col, 0.0, 1.0), vec3(0.86)), 1.0);
}`

/** 每一格的 r 是亂數，g 是下一層同一個位置的 r（跟 noise 的位移要一樣） */
function diceTexture(): Uint8Array {
  const rng = createRng(hashText('planet:dice'))
  const r = Uint8Array.from({ length: 65536 }, () => rng.int(256))
  const data = new Uint8Array(65536 * 2)
  for (let y = 0; y < 256; y++)
    for (let x = 0; x < 256; x++) {
      data[(y * 256 + x) * 2] = r[y * 256 + x]
      data[(y * 256 + x) * 2 + 1] = r[((y + 17) & 255) * 256 + ((x + 37) & 255)]
    }
  return data
}

const NUMBERS = ['sea', 'scale', 'bands', 'clouds', 'ice', 'glow', 'ring', 'tilt', 'spin', 'moons'] as const
type State = 'wait' | 'ready' | 'failed'

/** 建立一個會畫行星的畫布；不支援 WebGL 時回傳 null。著色器在背景編譯，state() 變成 ready 才能畫 */
export function createRenderer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true })
  if (!gl) return null
  const program = gl.createProgram()
  const shaders = ([[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const).map(([type, source]) => {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    return shader
  })
  gl.linkProgram(program)
  const background = gl.getExtension('KHR_parallel_shader_compile')
  const at = new Map<string, WebGLUniformLocation | null>()
  let state: State = 'wait'

  const prepare = (): State => {
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      for (const shader of shaders) console.error(gl.getShaderInfoLog(shader))
      return 'failed'
    }
    gl.useProgram(program)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    const position = gl.getAttribLocation(program, 'p')
    gl.enableVertexAttribArray(position)
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0)
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, 256, 256, 0, gl.RG, gl.UNSIGNED_BYTE, diceTexture())
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    for (const name of ['res', 't', 'seed', 'c0', 'c1', 'c2', 'c3', 'air', 'ringColor', ...NUMBERS]) at.set(name, gl.getUniformLocation(program, name))
    return 'ready'
  }

  return {
    /** wait：還在編譯。now 是 true 就等到好為止 */
    state(now = false): State {
      if (state === 'wait' && (now || !background || gl.getProgramParameter(program, background.COMPLETION_STATUS_KHR))) state = prepare()
      return state
    },
    draw(look: Planet['look'], t: number) {
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.uniform2f(at.get('res')!, canvas.width, canvas.height)
      gl.uniform1f(at.get('t')!, t)
      gl.uniform3fv(at.get('seed')!, look.seed)
      look.colors.forEach((c, i) => gl.uniform3fv(at.get(`c${i}`)!, c))
      gl.uniform3fv(at.get('air')!, look.air)
      gl.uniform3fv(at.get('ringColor')!, look.ringColor)
      for (const key of NUMBERS) gl.uniform1f(at.get(key)!, look[key])
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    },
    dispose() {
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }
}
