// 四個角色的模型檔：Blender 做好的網格、骨架、貼圖（`scripts/raid-heroes/` 產生 `heroes/*`）。
// 進頁面就開始下載，遊戲等它讀完才開始。每個流派一份，場上同流派的角色共用網格和貼圖，骨架各自一副。
import {
  BufferAttribute,
  BufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  Quaternion,
  SRGBColorSpace,
  Sphere,
  Texture,
  Vector3,
} from 'three'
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

/** 一欄一欄存的差值還原成原本的數字（對應 `kit.py` 的 `pack`） */
function column(bytes: Uint8Array, at: number, count: number, wide: boolean, out: Uint8Array | Uint16Array, offset: number, step: number) {
  const top = wide ? 0xffff : 0xff
  let value = 0
  for (let i = 0; i < count; i++) {
    const z = wide ? bytes[at + i] | (bytes[at + count + i] << 8) : bytes[at + i]
    value = (value + (z & 1 ? -((z + 1) >> 1) : z >> 1)) & top
    out[offset + i * step] = value
  }
}

function parse(cls: ClassId, data: ArrayBuffer, map: Texture, mask: Texture): HeroModel {
  const bytes = new Uint8Array(data)
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== 'HERO') throw new Error(`${cls}：不是角色檔`)
  const length = new DataView(data).getUint32(4, true)
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + length))) as Head
  let at = 8 + length
  /** 讀 `width` 欄、每欄 `count` 個；放進每個頂點 `step` 格的陣列 */
  const read = (count: number, width: number, wide: boolean, step = width) => {
    const out = wide ? new Uint16Array(count * step) : new Uint8Array(count * step)
    for (let c = 0; c < width; c++) {
      column(bytes, at, count, wide, out, c, step)
      at += count * (wide ? 2 : 1)
    }
    return out
  }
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
    const p = read(n, 3, true)
    const position = new Float32Array(n * 3)
    for (let i = 0; i < p.length; i++) position[i] = part.lo[i % 3] + (p[i] / 65535) * (part.hi[i % 3] - part.lo[i % 3])
    g.setAttribute('position', new BufferAttribute(position, 3))
    const normal = new Int8Array(n * 4)
    const nq = read(n, 3, false, 4)
    for (let i = 0; i < nq.length; i++) normal[i] = i % 4 === 3 ? 0 : Math.round((nq[i] / 255) * 254 - 127)
    g.setAttribute('normal', new BufferAttribute(normal, 4, true))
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

/** 貼圖的解碼不佔主執行緒；舊的 Safari 會把透明度先乘進顏色，改用一般的圖片 */
async function picture(name: string, small: boolean): Promise<Texture> {
  const res = await fetch(url(name))
  if (!res.ok) throw new Error(`${name}：${res.status}`)
  const blob = await res.blob()
  const agent = navigator.userAgent
  const safari = /^(?:(?!chrome|android).)*safari/i.test(agent) ? Number(/version\/(\d+)/i.exec(agent)?.[1] ?? 0) : 99
  let image: ImageBitmap | HTMLImageElement
  if (typeof createImageBitmap === 'function' && safari >= 17) {
    const options: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }
    image = await createImageBitmap(blob, options)
    if (small && image.width > 1024) {
      const half = await createImageBitmap(blob, { ...options, resizeWidth: image.width / 2, resizeHeight: image.height / 2, resizeQuality: 'high' })
      image.close()
      image = half
    }
  } else {
    const el = new Image()
    const src = URL.createObjectURL(blob)
    el.src = src
    await el.decode()
    URL.revokeObjectURL(src)
    image = el
  }
  const texture = new Texture(image)
  texture.flipY = false
  texture.colorSpace = name.endsWith('-m.webp') ? NoColorSpace : SRGBColorSpace
  texture.minFilter = LinearMipmapLinearFilter
  texture.magFilter = LinearFilter
  texture.anisotropy = 4
  texture.needsUpdate = true
  return texture
}

const MODELS = new Map<ClassId, HeroModel>()
let loading: Promise<void> | null = null

/** 四個角色都讀進來。讀不到會再試兩次；還是不行就丟出錯誤，下次呼叫重新來過 */
export function loadHeroes(): Promise<void> {
  loading ??= (async () => {
    // 手機的記憶體少、畫面小：貼圖用一半大
    const small = window.matchMedia('(pointer: coarse)').matches
    const one = async (cls: ClassId) => {
      for (let tries = 0; ; tries++) {
        try {
          const [data, map, mask] = await Promise.all([
            fetch(url(`${cls}.bin`)).then((r) => {
              if (!r.ok) throw new Error(`${cls}.bin：${r.status}`)
              return r.arrayBuffer()
            }),
            picture(`${cls}.webp`, small),
            picture(`${cls}-m.webp`, small),
          ])
          MODELS.set(cls, parse(cls, data, map, mask))
          return
        } catch (e) {
          if (tries >= 2) throw e
          await new Promise((next) => setTimeout(next, 600 * (tries + 1)))
        }
      }
    }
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
