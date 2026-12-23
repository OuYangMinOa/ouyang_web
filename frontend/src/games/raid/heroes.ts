// 四個角色的模型檔：Blender 做好的網格、骨架、貼圖（`scripts/raid-heroes/` 產生 `heroes/*`）。
// 進頁面就開始下載，遊戲等它讀完才開始。每個流派一份，場上同流派的角色共用網格和貼圖，骨架各自一副。
import {
  BufferAttribute,
  BufferGeometry,
  Quaternion,
  Sphere,
  Vector3,
  type Texture,
} from 'three'
import { bytes, picture, retry, unpack } from './assets'
import type { ClassId } from './spec'

const FILES = import.meta.glob<string>('./heroes/*', { eager: true, query: '?url&no-inline', import: 'default' })
const url = (name: string) => FILES[`./heroes/${name}`]

/** 一根骨頭：名字、爸爸是第幾根、在站好張開雙手的姿勢裡的位置 */
export type BoneSpec = { name: string; parent: number; at: Vector3; turn: Quaternion }
/** 一串會飄的骨頭（頭髮、裙子、披風、緞帶）；數字的意思看 `sway.ts` */
export type SpringSpec = {
  bones: number[]
  tail: Vector3
  kind: string
  stiff: number
  drag: number
  gravity: number
  wind: number
  radius: number
  limit?: number
}
/** 身體上會把布推開的膠囊：兩端在骨頭自己的座標裡是哪裡、多粗、推誰 */
export type PushSpec = { bone: number; a: Vector3; b: Vector3; r: number; kinds: string }

export type HeroModel = {
  cls: ClassId
  bones: BoneSpec[]
  springs: SpringSpec[]
  pushes: PushSpec[]
  /** `body` 身體、衣服、頭髮、法杖；`face` 臉；`over` 疊在臉上的眉毛、睫毛；`gem` 法杖上會發光的水晶 */
  parts: Record<string, BufferGeometry>
  /** 表情在 `morphTargetInfluences` 裡的順序 */
  looks: string[]
  map: Texture
  mask: Texture
  extra: HeroExtra
}
export type HeroExtra = {
  /** 法杖：握的地方到水晶、到杖尾多長，水晶轉多快 */
  staff: { tip: number; butt: number; turn: number }
  /** 飄在身後的東西（骨頭 `halo`）轉多快、左右擺多少 */
  halo?: { spin: number; swing: number }
}

type Head = {
  arms: number
  bones: [string, number, number, number, number][]
  springs: { bones: number[]; tail: [number, number, number]; kind: string; stiff: number; drag: number; gravity: number; wind: number; radius: number; limit?: number }[]
  pushes?: [string, number[], number[], number, string][]
  parts: { name: string; verts: number; tris: number; lo: number[]; hi: number[]; morphs: [string, number][] }[]
  staff: HeroExtra['staff']
  halo?: HeroExtra['halo']
}

const UPRIGHT = new Vector3(0, 0, 1)
const ARM = /^(?:upper|fore|hand|thumb|index|mid|ring|little)([LR])\d?$/

function parse(cls: ClassId, data: ArrayBuffer, map: Texture, mask: Texture): HeroModel {
  const { head, read, spread, facing } = unpack<Head>(data, 'HERO')
  // 做衣服時手臂是往兩邊張開 `arms` 的；手臂的骨頭換成「沒有轉就是直直垂下」：
  // 動作的程式只要管垂下的手臂要轉多少（往前抬、往旁邊張開）
  const bones = head.bones.map(([name, parent, x, y, z]): BoneSpec => {
    const side = ARM.exec(name)?.[1]
    const turn = new Quaternion()
    if (side) turn.setFromAxisAngle(UPRIGHT, side === 'L' ? head.arms : -head.arms)
    return { name, parent, at: new Vector3(x, y, z), turn }
  })
  const parts: Record<string, BufferGeometry> = {}
  let looks: string[] = []
  for (const part of head.parts) {
    const n = part.verts
    const g = new BufferGeometry()
    g.setAttribute('position', spread(n, part.lo, part.hi))
    g.setAttribute('normal', facing(n))
    g.setAttribute('uv', new BufferAttribute(read(n, 2, true), 2, true))
    g.setAttribute('skinIndex', new BufferAttribute(read(n, 4, false), 4))
    g.setAttribute('skinWeight', new BufferAttribute(read(n, 4, false), 4, true))
    g.setAttribute('look', new BufferAttribute(read(n, 3, false, 4), 4, true))
    g.setIndex(new BufferAttribute(read(part.tris, 3, true), 1))
    if (part.morphs.length) {
      looks = part.morphs.map((m) => m[0])
      g.morphTargetsRelative = true
      g.morphAttributes.position = part.morphs.map(([name, top]) => {
        const q = read(n, 3, false)
        const d = new Float32Array(n * 3)
        for (let i = 0; i < d.length; i++) d[i] = Math.abs(q[i] - 127.5) < 1 ? 0 : (q[i] / 255) * 2 * top - top
        const attribute = new BufferAttribute(d, 3)
        attribute.name = name
        return attribute
      })
    }
    // 骨頭會動，照網格算的範圍不準：直接給一個一定包得住的
    g.boundingSphere = new Sphere(new Vector3(0, 0.95, 0), 2.6)
    parts[part.name] = g
  }
  const v = (a: number[]) => new Vector3(a[0], a[1], a[2])
  return {
    cls,
    bones,
    springs: head.springs.map((s) => ({ ...s, tail: v(s.tail) })),
    pushes: (head.pushes ?? []).map(([name, a, b, r, kinds]) => {
      const bone = bones.findIndex((x) => x.name === name)
      const { at, turn } = bones[bone]
      const own = (p: number[]) => v(p).sub(at).applyQuaternion(turn.clone().invert())
      return { bone, a: own(a), b: own(b), r, kinds }
    }),
    parts,
    looks,
    map,
    mask,
    extra: { staff: head.staff, halo: head.halo },
  }
}

const MODELS = new Map<ClassId, HeroModel>()
let loading: Promise<void> | null = null

/** 四個角色都讀進來。讀不到會再試兩次；還是不行就丟出錯誤，下次呼叫重新來過 */
export function loadHeroes(): Promise<void> {
  loading ??= (async () => {
    // 手機的記憶體少、畫面小：貼圖用一半大
    const small = window.matchMedia('(pointer: coarse)').matches
    const one = (cls: ClassId) =>
      retry(async () => {
        const [data, map, mask] = await Promise.all([bytes(url(`${cls}.bin`)), picture(url(`${cls}.webp`), { small, color: true }), picture(url(`${cls}-m.webp`), { small })])
        MODELS.set(cls, parse(cls, data, map, mask))
      })
    await Promise.all((['pyro', 'cryo', 'storm', 'lumen'] as ClassId[]).filter((c) => !MODELS.has(c)).map(one))
  })().catch((e: unknown) => {
    loading = null
    throw e
  })
  return loading
}

export function heroModel(cls: ClassId): HeroModel {
  const model = MODELS.get(cls)
  if (!model) throw new Error(`${cls} 的模型還沒讀進來`)
  return model
}
