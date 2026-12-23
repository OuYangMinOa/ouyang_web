// 技能特效的素材（`scripts/raid-magic/` 產生 `magic/*`）：法陣、爆炸的逐格圖、煙團、立體的道具。
// 跟角色的模型一起在進頁面時下載，遊戲等它們讀完才開始。
import { BufferAttribute, BufferGeometry, ClampToEdgeWrapping, type Texture } from 'three'
import { bytes, picture, retry, unpack } from './assets'

const FILES = import.meta.glob<string>('./magic/*', { eager: true, query: '?url&no-inline', import: 'default' })
const url = (name: string) => FILES[`./magic/${name}`]

/** 道具的名字；長什麼樣、怎麼擺看 `props.py` */
export type PropName = 'shard' | 'lance' | 'glacier' | 'sword' | 'meteor' | 'spear' | 'wing' | 'crest' | 'petal' | 'drum' | 'vajra' | 'dragon'

/** 屬性除了 `position`、`normal`，還有 `along`（沿著東西的哪裡，0～1）、`look`（遮蔽、哪一種零件、多亮）、
 * `edge`（內插之後是離三條稜線多遠，不是稜線的邊一直是 1） */
export type Magic = {
  /** 六張法陣（3×2）：火、霜、雷、光、療癒、巨像。存的是離線條多遠 */
  circles: Texture
  /** 半空中的爆炸、貼地的蕈狀雲（各 6×6 格）、十六種煙團（4×4）。紅：火、綠：上面的光、藍：下面的光、透明度：濃度 */
  burst: Texture
  cloud: Texture
  puffs: Texture
  props: Record<PropName, BufferGeometry>
}

function parse(data: ArrayBuffer): Record<PropName, BufferGeometry> {
  const { head, read, spread, facing } = unpack<{ parts: { name: PropName; verts: number; tris: number; lo: number[]; hi: number[] }[] }>(data, 'PROP')
  const props = {} as Record<PropName, BufferGeometry>
  for (const part of head.parts) {
    const n = part.verts
    const g = new BufferGeometry()
    g.setAttribute('position', spread(n, part.lo, part.hi))
    g.setAttribute('normal', facing(n))
    g.setAttribute('along', new BufferAttribute(read(n, 1, true), 1, true))
    g.setAttribute('look', new BufferAttribute(read(n, 3, false, 4), 4, true))
    g.setAttribute('edge', new BufferAttribute(read(n, 3, false, 4), 4, true))
    g.setIndex(new BufferAttribute(read(part.tris, 3, true), 1))
    g.computeBoundingSphere()
    props[part.name] = g
  }
  return props
}

let magic: Magic | null = null
let loading: Promise<void> | null = null

export function loadMagic(): Promise<void> {
  loading ??= (async () => {
    const small = window.matchMedia('(pointer: coarse)').matches
    const image = (name: string) =>
      retry(async () => {
        const map = await picture(url(`${name}.webp`), { small })
        map.wrapS = map.wrapT = ClampToEdgeWrapping
        return map
      })
    const [circles, burst, cloud, puffs, props] = await Promise.all([image('circles'), image('burst'), image('cloud'), image('puffs'), retry(async () => parse(await bytes(url('props.bin'))))])
    magic = { circles, burst, cloud, puffs, props }
  })().catch((e: unknown) => {
    loading = null
    throw e
  })
  return loading
}

export function theMagic(): Magic {
  if (!magic) throw new Error('特效的素材還沒讀進來')
  return magic
}
