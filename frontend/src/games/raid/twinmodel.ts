// 參商兩尊的模型檔：Blender 的零件減過面、材質寫在頂點上（`scripts/raid-twins/realtime.py` 產生 `twins/*`）。
// 選了這一隻才下載。頭髮、衣袖、披風、星河沒有網格，檔案裡只有怎麼長出來的（`strands.ts` 每一格自己算）。
import { BufferAttribute, BufferGeometry, Sphere, Vector3, type Texture } from 'three'
import { bytes, picture, retry, unpack } from './assets'

const FILES = import.meta.glob<string>('./twins/*', { eager: true, query: '?url&no-inline', import: 'default' })
const url = (name: string) => FILES[`./twins/${name}`]

export type TwinName = 'shang' | 'shen'
export type Triple = [number, number, number]

/** 一把會飄的線：根在哪根骨頭上、每一節原本朝哪裡（攤平的 xyz）、一節多長、多聽話、多重、多怕風、多慢 */
export type LineSpec = {
  role: '' | 'hair' | 'scarf' | 'cape'
  bone: string
  n: number
  roots: Triple[]
  rest: number[][]
  step: number[]
  stiff: number
  fall: number
  wind: number
  lag: number
  phase: Triple[]
}
/** 一群髮束，一列一束：[跟著哪條線, 另一條, 混多少, 偏多少 x, y, 多長, 多粗, 扭多少, 相位, 深淺] */
export type LockSpec = { strings: number; tassel: boolean; flat: number; taper: number; wave: number; rows: number[][] }
/** 一片布：`wide` 是沿著長度的寬度（披帛）；沒有的話是幾條線之間拉一張面（披風） */
export type VeilSpec = { strings: number; wide: number[] | null; normal: Triple | null; ruffle: number; box: number[] | null }
export type SleeveSpec = { strings: number; bone: string; a: Triple; b: Triple; r: number[]; box: number[] }

export type TwinHead = {
  bones: [string, number, number, number, number][]
  parts: { name: string; verts: number; tris: number[]; lo: number[]; hi: number[]; morphs: [string, number][] }[]
  hands: Record<'L' | 'R', { palm: Triple; point: Triple; curl: Triple[] }>
  /** 裙瓣：骨頭、朝哪個方向、第幾層 */
  skirt: [string, number, number][]
  strings: LineSpec[]
  locks: LockSpec[]
  veils: VeilSpec[]
  sleeves: SleeveSpec[]
  chains: { strings: number; count: number }[]
  river: { r: Triple }
  /** 商：胸口的位置、碎片（骨頭、位置、往哪裡飛） */
  heart?: Triple
  shards?: [string, number, number, number, number, number, number][]
  /** 參：胸口拔劍的地方 */
  sword?: Triple
}

export type TwinModel = {
  name: TwinName
  head: TwinHead
  /** 本體、臉；每一塊有細、粗兩份索引 */
  body: BufferGeometry[]
  face: BufferGeometry
  /** 鎖鏈的一環（參） */
  link: BufferGeometry | null
  /** 表情在 `morphTargetInfluences` 裡的順序 */
  looks: string[]
  map: Texture
}

function parse(name: TwinName, data: ArrayBuffer, map: Texture): TwinModel {
  const { head, read, spread, facing } = unpack<TwinHead>(data, 'TWIN')
  const made: Record<string, BufferGeometry[]> = {}
  let looks: string[] = []
  for (const part of head.parts) {
    const n = part.verts
    const whole = new BufferGeometry()
    whole.setAttribute('position', spread(n, part.lo, part.hi))
    whole.setAttribute('normal', facing(n))
    whole.setAttribute('uv', new BufferAttribute(read(n, 2, true), 2, true))
    whole.setAttribute('skinIndex', new BufferAttribute(read(n, 4, false), 4))
    whole.setAttribute('skinWeight', new BufferAttribute(read(n, 4, false), 4, true))
    // 顏色、遮蔽；哪一種材質、兩個參數、記號
    whole.setAttribute('tint', new BufferAttribute(read(n, 4, false), 4, true))
    whole.setAttribute('look', new BufferAttribute(read(n, 4, false), 4))
    // 整尊會動，照網格算的範圍不準：不剔除，直接給一個
    whole.boundingSphere = new Sphere(new Vector3(0, 1.2, 0), 3)
    made[part.name] = part.tris.map((tris, i) => {
      const g = i === 0 ? whole : new BufferGeometry()
      if (i > 0) for (const key of Object.keys(whole.attributes)) g.setAttribute(key, whole.attributes[key])
      g.boundingSphere = whole.boundingSphere
      g.setIndex(new BufferAttribute(read(tris, 3, true), 1))
      return g
    })
    if (part.morphs.length) {
      looks = part.morphs.map((m) => m[0])
      const deltas = part.morphs.map(([, top]) => {
        const q = read(n, 3, false)
        const d = new Float32Array(n * 3)
        for (let i = 0; i < d.length; i++) d[i] = Math.abs(q[i] - 127.5) < 1 ? 0 : (q[i] / 255) * 2 * top - top
        return new BufferAttribute(d, 3)
      })
      for (const g of made[part.name]) {
        g.morphTargetsRelative = true
        g.morphAttributes.position = deltas
      }
    }
  }
  return { name, head, body: made.body, face: made.face[0], link: made.link?.[0] ?? null, looks, map }
}

const MODELS = new Map<TwinName, TwinModel>()
let loading: Promise<void> | null = null

/** 兩尊都讀進來。讀不到會再試兩次；還是不行就丟出錯誤，下次呼叫重新來過 */
export function loadTwins(): Promise<void> {
  loading ??= Promise.all(
    (['shang', 'shen'] as TwinName[])
      .filter((name) => !MODELS.has(name))
      .map((name) =>
        retry(async () => {
          const [data, map] = await Promise.all([bytes(url(`${name}.bin`)), picture(url(`${name}.webp`), true)])
          MODELS.set(name, parse(name, data, map))
        }),
      ),
  )
    .then(() => undefined)
    .catch((e: unknown) => {
      loading = null
      throw e
    })
  return loading
}

export function twinModel(name: TwinName): TwinModel {
  const model = MODELS.get(name)
  if (!model) throw new Error(`${name} 的模型還沒讀進來`)
  return model
}
