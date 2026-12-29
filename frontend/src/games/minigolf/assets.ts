// 讀一張地圖：`world.bin`（場景的網格、樹、機關、量光點，由 `scripts/golf/world.py` 寫出來）、光照貼圖、材質貼圖。
import {
  BufferAttribute, BufferGeometry, ClampToEdgeWrapping, DataArrayTexture, InstancedBufferAttribute, LinearFilter, LinearMipmapLinearFilter,
  NoColorSpace, RepeatWrapping, RGBAFormat, Sphere, SRGBColorSpace, UnsignedByteType, Vector3, type Texture, type WebGLRenderer,
} from 'three'
import { bytes, picture, retry, small, unpack } from '../raid/assets'
import type { WorldId } from './types'

export type Vec = [number, number, number]

interface MeshHead {
  count: number
  faces: number
  lo: Vec
  hi: Vec
  uvlo: [number, number]
  uvhi: [number, number]
  /** 每一格從第幾個面開始，最後一個是總數 */
  chunks: number[]
}

export interface HoleHead {
  name: string
  par: number
  tee: Vec
  yaw: number
  cup: Vec
  /** 從發球點到洞口的建議路線 */
  guide: Vec[]
  /** 開場的鏡頭經過哪裡；空的就沿著路線飛 */
  fly: Vec[]
  /** 這一洞怎麼玩，開場的時候說一句 */
  tip?: string
  /** 開球的時候鏡頭往下看多少；沒有就照平常的 */
  pitch?: number
  /** 球碰到會有反應的開關，順序跟物理的一樣 */
  cues?: CueHead[]
  /** 割得掉的稻田 */
  crop?: CropHead
}

export interface CueHead {
  at: Vec
  /** 碰到的時候要做什麼（`react.ts`）、給它的數字 */
  fx?: string
  size?: number
}

/** 稻田一格一格怎麼排（`course.rs` 的 `Crop`） */
export interface CropHead {
  corner: Vec
  yaw: number
  cols: number
  rows: number
  cell: number
}

/**
 * 地圖上的點：冒煙、一直在響的聲音（`size`：幾公尺內最大聲）、球撞到附近會響的東西（`size`：多近）、
 * 球從附近射出來會開火的大砲、會噴水的洞（`size`：噴多大）、木琴的一格（`size`：比 do 高幾個半音）、
 * 載球升空的火箭（`size`：球坐在火箭原點上面多高）、含著球跳起來的鯉魚（`size`：嘴巴離原點多遠）、放煙火的船（`size`：在多高的地方炸開）、跟著機關跑的小火車、固定拍子的聲音。
 *
 * 環島、跳島：測速看板（`size`：多寬）、會分開的海（從哪裡開始往 `face` 走 `size` 公尺，`clock` 是分開、停著、合起來幾秒）、看得到底的潟湖（`size`、`reach`：半長、半寬）、
 * 大硨磲貝、會游的魚、會飄的旗子和披風（往 `face` 擺 `size` 公尺）、風獅爺的嘴巴、海峽上的風、藍眼淚的坑道和洞口、石頭一直滾下來的坡、引線（`path` 從頭到尾燒 `size` 秒，煙火筒半徑 `reach`）
 */
export interface Mark {
  kind:
    | 'smoke' | 'stream' | 'wheel' | 'motor' | 'bell' | 'cannon' | 'spout' | 'note' | 'rocket' | 'carp' | 'crater' | 'party' | 'train' | 'beat' | 'puff' | 'pipe' | 'coil' | 'zap' | 'firework'
    | 'led' | 'sea' | 'lagoon' | 'clam' | 'swim' | 'flap' | 'lion' | 'wind' | 'tears' | 'glow' | 'fuse' | 'rocks'
  at: Vec
  size?: number
  /** 多寬；會響的木樁：球離多近算撞到 */
  reach?: number
  /** 是哪一洞的第幾個機關 */
  hole?: number
  mover?: number
  /** 載球的東西：是第幾個區域、停著的時候朝哪邊 */
  zone?: number
  face?: Vec
  clock?: Vec
  path?: Vec[]
  /** 會動的：地圖檔裡原本的位置（`at` 每一格都在變） */
  home?: Vec
  /** 每隔幾秒響一下：聲音的名字、幾秒、從一輪的哪裡開始、多大聲 */
  beat?: [string, number, number, number]
  /** 一直冒出來的東西：風、蒸氣、火、火花 */
  puff?: Puff
}

export interface Puff {
  look: 'Puff' | 'Drop' | 'Smoke' | 'Star' | 'Flame' | 'Streak'
  /** 往哪個方向、一秒幾公尺，加上多少亂跑 */
  way: Vec
  wild: number
  /** 從多大的盒子裡冒出來（半邊長） */
  box: Vec
  size: number
  life: number
  /** 線性的顏色，隨便挑一個 */
  color: Vec[]
  alpha: number
  /** 往下掉多快（負的是往上飄） */
  fall: number
  /** 一秒幾顆 */
  rate: number
  /** 跟機關同一個時鐘：幾秒一輪、從哪裡開始、一輪裡面多少時間在冒。沒有就一直冒 */
  clock?: [number, number, number]
}

export interface WorldHead {
  range: number
  mapped: MeshHead
  dotted?: MeshHead
  /** 遠景：跟近的分開存，近的東西座標才夠精確 */
  far?: MeshHead
  movers: (MeshHead & { hole: number; index: number; light: Vec })[]
  trees: (MeshHead & { name: string; places: number; plo: Vec; phi: Vec })[]
  probes: { count: number; lo: Vec; hi: Vec }
  holes: HoleHead[]
  marks: Mark[]
  /** 用到哪些材質 */
  layers: string[]
  sun: { way: Vec; color: Vec }
}

/** 材質的順序，跟 `scripts/golf/kit.py` 的 LAYERS 一樣 */
const LAYERS = ['turf', 'snow', 'ice', 'stone', 'cliff', 'cobble', 'wood', 'bark', 'plaster', 'clay', 'metal', 'rings', 'cloth', 'leaf', 'glow', 'sand', 'water', 'grass', 'gloss', 'brick', 'painted']
/** 每張地圖都要的：球、旗子、推桿；水的波紋借用雪的凹凸 */
const ALWAYS = ['turf', 'snow', 'wood', 'clay', 'metal', 'cloth']

const MAPS = import.meta.glob<string>('./maps/*/*', { eager: true, query: '?url&no-inline', import: 'default' })
const SKIN = import.meta.glob<string>('./skin/*', { eager: true, query: '?url&no-inline', import: 'default' })

/** 一個地點收到的光：朝上、朝下（線性的 RGB），和太陽照不照得到 */
export interface Light {
  up: Vec
  down: Vec
  sun: number
}

export interface World {
  head: WorldHead
  /** 光存在貼圖裡的、存在頂點上的：一格一個 */
  mapped: BufferGeometry[]
  dotted: BufferGeometry[]
  movers: { geometry: BufferGeometry; hole: number; index: number; light: Vec }[]
  /** `around`：整批的範圍 */
  trees: { geometry: BufferGeometry; places: number; name: string; around: Sphere }[]
  light: Texture
  sun: Texture
  /** `at` 附近有多亮；`seen`：再暗也看得到（球和推桿） */
  probe(at: Vector3, out: Light, seen?: boolean): Light
}

type Reader = ReturnType<typeof unpack<WorldHead>>

function mesh(r: Reader, h: MeshHead, extra: (add: (name: string, a: BufferAttribute) => void) => void): BufferGeometry[] {
  const shared: [string, BufferAttribute][] = []
  const add = (name: string, a: BufferAttribute) => shared.push([name, a])
  const position = r.spread(h.count, h.lo, h.hi)
  add('position', position)
  const n = r.read(h.count, 3, false, 4)
  const normal = new Int8Array(n.length)
  for (let i = 0; i < n.length; i++) normal[i] = i % 4 === 3 ? 0 : n[i] - 127
  add('normal', new BufferAttribute(normal, 4, true))
  const q = r.read(h.count, 2, true)
  const uv = new Float32Array(q.length)
  for (let i = 0; i < q.length; i++) uv[i] = h.uvlo[i % 2] + (q[i] / 65535) * (h.uvhi[i % 2] - h.uvlo[i % 2])
  add('uv', new BufferAttribute(uv, 2))
  add('tint', new BufferAttribute(r.read(h.count, 3, false, 4), 4, true))
  add('kind', new BufferAttribute(r.read(h.count, 4, false), 4))
  extra(add)
  const lo = r.read(h.faces, 3, true)
  const hi = r.read(h.faces, 3, false)
  const wide = h.count > 65535
  const index = wide ? new Uint32Array(lo.length) : new Uint16Array(lo.length)
  for (let i = 0; i < lo.length; i++) index[i] = lo[i] + hi[i] * 65536
  const p = position.array
  const out: BufferGeometry[] = []
  for (let c = 0; c + 1 < h.chunks.length; c++) {
    const part = index.subarray(h.chunks[c] * 3, h.chunks[c + 1] * 3)
    const g = new BufferGeometry()
    for (const [name, a] of shared) g.setAttribute(name, a)
    g.setIndex(new BufferAttribute(part, 1))
    const a = new Vector3(Infinity, Infinity, Infinity)
    const b = new Vector3(-Infinity, -Infinity, -Infinity)
    const v = new Vector3()
    for (const i of part) {
      v.set(p[i * 3], p[i * 3 + 1], p[i * 3 + 2])
      a.min(v)
      b.max(v)
    }
    g.boundingSphere = new Sphere(a.clone().add(b).multiplyScalar(0.5), a.distanceTo(b) / 2)
    out.push(g)
  }
  return out
}

const glow = (r: Reader, h: MeshHead) => mesh(r, h, (add) => add('glow', new BufferAttribute(r.read(h.count, 4, false), 4, true)))
const shaded = (r: Reader, h: MeshHead) => mesh(r, h, (add) => add('sky', new BufferAttribute(r.read(h.count, 1, false), 1, true)))

/** 球和推桿再暗，也有這張地圖一般亮度的幾成：空心木頭、烤吐司機裡面幾乎全黑，球會看不見 */
const DIM = 0.2

/** 每一個量光點放進格子裡，找附近的幾個照距離混合 */
function probes(r: Reader, head: WorldHead) {
  const { count, lo, hi } = head.probes
  const at = r.spread(count, lo, hi).array
  const up = r.read(count, 3, false)
  const down = r.read(count, 3, false)
  const sun = r.read(count, 1, false)
  const size = 1.5
  const grid = new Map<string, number[]>()
  const key = (x: number, z: number) => `${Math.floor(x / size)},${Math.floor(z / size)}`
  // 埋在牆或地形裡的量光點：上下都全黑，太陽也照不到。用了的話，球從旁邊飛過會突然變黑
  const buried = (i: number) => {
    let sum = sun[i]
    for (let k = i * 3; k < i * 3 + 3; k++) sum += up[k] + down[k]
    return sum <= 12
  }
  const sky: number[] = []
  for (let i = 0; i < count; i++) {
    if (buried(i)) continue
    sky.push(up[i * 3] + up[i * 3 + 1] + up[i * 3 + 2])
    const k = key(at[i * 3], at[i * 3 + 2])
    const list = grid.get(k)
    if (list) list.push(i)
    else grid.set(k, [i])
  }
  // 存的時候開過根號
  const light = (a: ArrayLike<number>, i: number) => (a[i] / 255) ** 2 * head.range
  const dim = (sky.sort((a, b) => a - b)[sky.length >> 1] / 765) ** 2 * head.range * DIM
  return (p: Vector3, out: Light, seen = false) => {
    let total = 0
    const u = [0, 0, 0]
    const d = [0, 0, 0]
    let s = 0
    for (let gx = -1; gx <= 1; gx++) {
      for (let gz = -1; gz <= 1; gz++) {
        for (const i of grid.get(key(p.x + gx * size, p.z + gz * size)) ?? []) {
          const x = at[i * 3] - p.x
          const y = (at[i * 3 + 1] - p.y) * 1.6
          const z = at[i * 3 + 2] - p.z
          const w = 1 / (0.04 + x * x + y * y + z * z) ** 2
          total += w
          for (let k = 0; k < 3; k++) {
            u[k] += w * light(up, i * 3 + k)
            d[k] += w * light(down, i * 3 + k)
          }
          s += (w * sun[i]) / 255
        }
      }
    }
    // 附近沒有量光點（飛得很遠）：保持原本的
    if (total > 1e-3) {
      for (let k = 0; k < 3; k++) {
        out.up[k] = u[k] / total
        out.down[k] = d[k] / total
      }
      out.sun = s / total
    }
    const lack = seen ? dim - (out.up[0] + out.up[1] + out.up[2]) / 3 : 0
    if (lack > 0) {
      for (let k = 0; k < 3; k++) {
        out.up[k] += lack
        out.down[k] += lack * 0.5
      }
    }
    return out
  }
}

/** 先抓好、還沒用到的檔案：走到後半場的時候才不用等下載 */
const EARLY = new Map<string, Promise<Blob | null>>()

/** 只讀 `world.bin` 的標頭（格式見 `unpack`） */
async function peek(file: Blob): Promise<WorldHead> {
  const long = new DataView(await file.slice(4, 8).arrayBuffer()).getUint32(0, true)
  return JSON.parse(await file.slice(8, 8 + long).text())
}

/** 趁打球的時候把等一下要去的場景先抓下來。`then`：場景抓好了，這是它的標頭 */
export function prefetch(name: WorldId, then: (head: WorldHead) => void) {
  const s = small()
  for (const file of ['world.bin', 'course.bin', `light${s}.webp`, `sun${s}.webp`]) {
    const path = `./maps/${name}/${file}`
    if (EARLY.has(path)) continue
    const job = fetch(MAPS[path], { priority: 'low' })
      .then((res) => (res.ok ? res.blob() : null))
      .catch(() => null)
    EARLY.set(path, job)
    if (file === 'world.bin') job.then(async (b) => b && then(await peek(b))).catch(() => undefined)
  }
}

/** 地圖的一個檔案：先抓好的就用那一份，沒有就是網址 */
async function find(name: WorldId, file: string): Promise<string | Blob> {
  const path = `./maps/${name}/${file}`
  const early = EARLY.get(path)
  EARLY.delete(path)
  return (await early) ?? MAPS[path]
}

async function load(name: WorldId, file: string): Promise<ArrayBuffer> {
  const from = await find(name, file)
  return typeof from === 'string' ? retry(() => bytes(from)) : from.arrayBuffer()
}

async function image(name: WorldId, file: string): Promise<Texture> {
  const from = await find(name, file)
  return retry(() => picture(from))
}

export async function loadWorld(name: WorldId): Promise<World> {
  const s = small()
  const [data, light, sun] = await Promise.all([load(name, 'world.bin'), image(name, `light${s}.webp`), image(name, `sun${s}.webp`)])
  for (const t of [light, sun]) {
    // 每一塊之間只隔幾格，縮太小會混在一起
    t.generateMipmaps = false
    t.minFilter = LinearFilter
    t.wrapS = t.wrapT = ClampToEdgeWrapping
  }
  const r = unpack<WorldHead>(data, 'GLW1')
  const { head } = r
  const mapped = mesh(r, head.mapped, (add) => add('lm', new BufferAttribute(r.read(head.mapped.count, 2, true), 2, true)))
  const dotted = [head.dotted, head.far].flatMap((h) => (h ? glow(r, h) : []))
  const movers = head.movers.map((h) => ({ geometry: shaded(r, h)[0], hole: h.hole, index: h.index, light: h.light }))
  const trees = head.trees.map((h) => {
    const [geometry] = shaded(r, h)
    const n = h.places
    const at = r.spread(n, h.plo, h.phi).array
    const yaw = r.read(n, 1, false)
    const size = r.read(n, 1, false)
    const low = r.read(n, 3, false)
    const top = r.read(n, 3, false)
    const lit = r.read(n, 2, false)
    const spot = new Float32Array(n * 4)
    const turn = new Float32Array(n * 2)
    const a = new Uint8Array(n * 4)
    const b = new Uint8Array(n * 4)
    for (let i = 0; i < n; i++) {
      spot.set([at[i * 3], at[i * 3 + 1], at[i * 3 + 2], (size[i] / 255) * 3], i * 4)
      const angle = (yaw[i] / 255) * Math.PI * 2
      turn.set([Math.cos(angle), Math.sin(angle)], i * 2)
      a.set([low[i * 3], low[i * 3 + 1], low[i * 3 + 2], lit[i * 2]], i * 4)
      b.set([top[i * 3], top[i * 3 + 1], top[i * 3 + 2], lit[i * 2 + 1]], i * 4)
    }
    geometry.setAttribute('spot', new InstancedBufferAttribute(spot, 4))
    geometry.setAttribute('turn', new InstancedBufferAttribute(turn, 2))
    geometry.setAttribute('low', new InstancedBufferAttribute(a, 4, true))
    geometry.setAttribute('top', new InstancedBufferAttribute(b, 4, true))
    const [lo, hi] = [new Vector3(...h.plo), new Vector3(...h.phi)]
    return { geometry, places: n, name: h.name, around: new Sphere(lo.clone().add(hi).multiplyScalar(0.5), lo.distanceTo(hi) / 2 + 2) }
  })
  return { head, mapped, dotted, movers, trees, light, sun, probe: probes(r, head) }
}

const handle = (renderer: WebGLRenderer, t: Texture) => (renderer.properties.get(t) as { __webglTexture: WebGLTexture }).__webglTexture

function layer(renderer: WebGLRenderer, to: DataArrayTexture, from: Texture, index: number, size: number) {
  renderer.initTexture(to)
  const gl = renderer.getContext() as WebGL2RenderingContext
  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, handle(renderer, to))
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
  gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0)
  gl.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, 0)
  gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, index, size, size, 1, gl.RGBA, gl.UNSIGNED_BYTE, from.image as TexImageSource)
  renderer.resetState()
}

/** 一張地圖用到的材質疊成一整疊（texture array），全部的場景就能用同一個著色器一次畫完。`slot`：第幾種材質放在第幾張 */
export async function loadSkin(renderer: WebGLRenderer, used: string[]): Promise<{ color: DataArrayTexture; bump: DataArrayTexture; slot: number[] }> {
  const s = small()
  const size = s ? 512 : 1024
  const names = LAYERS.filter((n) => (ALWAYS.includes(n) || used.includes(n)) && SKIN[`./skin/${n}-c${s}.webp`])
  const make = (tag: 'c' | 'n') => {
    const t = new DataArrayTexture(new Uint8Array(size * size * 4 * names.length).fill(tag === 'c' ? 230 : 128), size, size, names.length)
    t.format = RGBAFormat
    t.type = UnsignedByteType
    t.colorSpace = tag === 'c' ? SRGBColorSpace : NoColorSpace
    t.wrapS = t.wrapT = RepeatWrapping
    t.magFilter = LinearFilter
    t.minFilter = LinearMipmapLinearFilter
    t.generateMipmaps = true
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
    t.needsUpdate = true
    return t
  }
  const out = { color: make('c'), bump: make('n'), slot: LAYERS.map((n) => Math.max(0, names.indexOf(n))) }
  await Promise.all(
    names.flatMap((name, i) =>
      (['c', 'n'] as const).map(async (tag) => {
        const t = await retry(() => picture(SKIN[`./skin/${name}-${tag}${s}.webp`], tag === 'c'))
        t.generateMipmaps = false
        // 圖片直接交給顯示卡的那一層；縮小的版本等全部放好再一起算
        layer(renderer, tag === 'c' ? out.color : out.bump, t, i, size)
        t.dispose()
      }),
    ),
  )
  const gl = renderer.getContext() as WebGL2RenderingContext
  for (const t of [out.color, out.bump]) {
    renderer.initTexture(t)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, handle(renderer, t))
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY)
    t.image.data = null as unknown as Uint8Array<ArrayBuffer>
  }
  renderer.resetState()
  return out
}

/** `props.bin`：旗桿、推桿這些共用的小東西 */
export function readProps(data: ArrayBuffer): Record<string, BufferGeometry> {
  const r = unpack<{ parts: Record<string, MeshHead> }>(data, 'GLP1')
  return Object.fromEntries(Object.entries(r.head.parts).map(([name, h]) => [name, shaded(r as unknown as Reader, h)[0]]))
}

/** 物理用的地圖檔 */
export const loadCourse = (name: WorldId) => load(name, 'course.bin')
