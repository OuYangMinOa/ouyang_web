// 一尊星君：骨架（`figure.ts`）、會飄的東西（`strands.ts`）、材質（`twinmat.ts`）組在一起，照一張姿勢表擺好。
// 怎麼動不在這裡（看 `twins.ts`）：這裡只管「給一個姿勢，這一格長什麼樣子」。
import { BufferGeometry, Color, Group, Matrix4, Mesh, Quaternion, SkinnedMesh, Vector3, type MeshStandardMaterial } from 'three'
import { Figure } from './figure'
import { AT, type Pose } from './poses'
import type { StoneMaps } from './stone'
import { Cloths, COLUMNS, Lines, lockGeometry, riverGeometry, Weave, type Ground } from './strands'
import { hairDepth, KIND, riverMaterials, twinLook, twinMaterial, type TwinLook } from './twinmat'
import type { TwinModel } from './twinmodel'

const Y = new Vector3(0, 1, 0)
const Z = new Vector3(0, 0, 1)
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

export class Statue {
  readonly group = new Group()
  readonly look: TwinLook
  readonly fig: Figure
  readonly model: TwinModel
  /** 腰、胸口（商的心／參拔劍的地方）、頭、兩隻手、三顆星現在的位置 */
  readonly waist = new Vector3()
  readonly heart = new Vector3()
  readonly head = new Vector3()
  readonly hands = [new Vector3(), new Vector3()]
  readonly stars = [new Vector3(), new Vector3(), new Vector3()]
  /** 胸口朝哪裡、手心朝哪裡 */
  readonly front = new Vector3()
  private readonly lines: Lines[]
  private readonly hair: Lines
  private readonly drapes: Lines[]
  private readonly weave: Weave
  private readonly cloths: Cloths
  private readonly body: SkinnedMesh
  private readonly face: SkinnedMesh
  private readonly path = new Float32Array(COLUMNS * 3)
  private readonly trash: { dispose(): void }[] = []
  private readonly skirt: { bone: number; axis: Vector3; a: number; j: number }[]
  private readonly shards: { bone: number; way: Vector3; axis: Vector3 }[]
  private readonly halo: number
  private readonly star: number
  private readonly gems: { bone: number; way: Vector3 }[]
  private readonly bones: { waist: number; chest: number; head: number; hands: number[] }
  private readonly core: Vector3
  private readonly q = new Quaternion()
  private readonly m = new Matrix4()
  private readonly v = Array.from({ length: 8 }, () => new Vector3())
  /** 三顆星各還在不在（0～1）：碎掉的縮小 */
  readonly lit = [1, 1, 1]

  /** `fine` 是電腦用的細的那一份 */
  constructor(model: TwinModel, maps: StoneMaps, fine: boolean) {
    this.model = model
    const { head } = model
    const fig = (this.fig = new Figure(head))
    this.lines = head.strings.map((s) => new Lines(s, fig))
    this.hair = this.lines[head.strings.findIndex((s) => s.role === 'hair')]
    this.drapes = this.lines.filter((_, i) => head.strings[i].role === 'scarf' || head.strings[i].role === 'cape')
    this.weave = new Weave(this.lines, head.locks)
    const locks = lockGeometry(head.locks, this.weave.first, fine ? 20 : 12, fine ? 5 : 4)
    const look = (this.look = twinLook(model.name, model.map, maps, this.weave.texture, locks.texture))
    look.uRow.value = this.weave.river
    look.uGirth.value.set(...head.river.r)

    const skin = twinMaterial(look, 'body', fine)
    const cloth = twinMaterial(look, 'cloth', fine)
    const mane = twinMaterial(look, 'hair', fine)
    const depth = hairDepth(look)
    const river = riverMaterials(look)
    const skinned = (g: BufferGeometry, material: MeshStandardMaterial) => {
      const mesh = new SkinnedMesh(g, material)
      mesh.bind(fig.skeleton, this.m)
      return mesh
    }
    this.body = skinned(model.body[fine ? 0 : model.body.length - 1], skin)
    // 臉有表情的變形，著色器會是另外一支
    const face = twinMaterial(look, 'body', fine)
    this.face = skinned(model.face, face)
    this.cloths = new Cloths(model, fig, this.lines, fine, { art: KIND.art, night: KIND.night, metal: KIND.metal })
    const drape = new Mesh(this.cloths.geometry, cloth)
    const wig = new Mesh(locks.geometry, mane)
    wig.customDepthMaterial = depth
    const shapes = riverGeometry(fine ? 20 : 12, 5)
    const core = new Mesh(shapes.core, river.core)
    const veil = new Mesh(shapes.veil, river.veil)
    veil.renderOrder = 3
    for (const mesh of [this.body, this.face, drape, wig]) mesh.castShadow = mesh.receiveShadow = true
    for (const mesh of [this.body, this.face, drape, wig, core, veil]) {
      mesh.frustumCulled = false
      mesh.matrixAutoUpdate = false
      this.group.add(mesh)
    }
    this.trash.push(skin, face, cloth, mane, depth, river.core, river.veil, locks.geometry, locks.texture, shapes.core, shapes.veil, this.cloths, this.weave)

    this.skirt = head.skirt.map(([name, a, j]) => ({ bone: fig.id(name), axis: new Vector3(Math.cos(a), 0, -Math.sin(a)), a, j }))
    this.shards = (head.shards ?? []).map(([name, , , , x, y, z], i) => ({
      bone: fig.id(name),
      way: new Vector3(x, y, z),
      axis: new Vector3(Math.sin(i * 2.4), Math.cos(i * 1.7), 0.4).normalize(),
    }))
    this.halo = fig.id('halo')
    this.star = head.heart ? fig.id('star') : -1
    this.gems = head.sword ? [0, 1, 2].map((i) => ({ bone: fig.id(`star${i}`), way: fig.rest(`star${i}`).clone().sub(fig.rest('halo')).normalize() })) : []
    this.bones = { waist: fig.id('hips'), chest: fig.id('chest'), head: fig.id('head'), hands: [fig.id('handL'), fig.id('handR')] }
    this.core = new Vector3(...(head.heart ?? head.sword!))
  }

  /** 布和頭髮馬上垂好（剛出現、瞬間換位置） */
  settle() {
    for (const l of this.lines) l.reset()
  }

  /**
   * 照 `p` 擺好這一格。`yaw` 是姿勢表的 +z 要對到場景的哪個方向；`x z` 是整個姿勢再往旁邊挪多少（場景的座標）
   */
  update(dt: number, t: number, p: Pose, yaw: number, ground: Ground, x = 0, z = 0) {
    const { fig, look } = this
    const [to, pole, fingers, palm, eye] = this.v
    const sin = Math.sin(yaw)
    const cos = Math.cos(yaw)
    // 姿勢表的位置、方向 → 場景的
    const spot = (at: number, out: Vector3) => out.set(p[at] * cos + p[at + 2] * sin + x, p[at + 1], -p[at] * sin + p[at + 2] * cos + z)
    const way = (at: number, out: Vector3) => out.set(p[at] * cos + p[at + 2] * sin, p[at + 1], -p[at] * sin + p[at + 2] * cos)

    fig.clear()
    spot(AT.waist, to)
    fig.place(to.x, to.y, to.z, p[AT.yaw] + yaw, p[AT.pitch], p[AT.roll], p[AT.size])
    fig.turn(fig.id('spine'), this.bend(p, AT.spine))
    fig.turn(fig.id('chest'), this.bend(p, AT.chest))
    this.settleParts(t, p[AT.open], p[AT.flare], p[AT.spin])
    // 手一定要碰到的時候：手臂不夠長，整個身體跟過去
    for (let i = 0; i < 2; i++) {
      if (p[AT.Lx] > 0.001) fig.follow('L', spot(AT.L, to), p[AT.Lx])
      if (p[AT.Rx] > 0.001) fig.follow('R', spot(AT.R, to), p[AT.Rx])
    }
    fig.shrug('L', spot(AT.L, to))
    fig.shrug('R', spot(AT.R, to))
    fig.gaze(spot(AT.eye, eye), p[AT.limit], p[AT.tilt])
    fig.reach('L', spot(AT.L, to), way(AT.Lpole, pole), way(AT.Lf, fingers), way(AT.Lp, palm))
    fig.reach('R', spot(AT.R, to), way(AT.Rpole, pole), way(AT.Rf, fingers), way(AT.Rp, palm))
    fig.grip('L', p[AT.Lc], p[AT.Ls])
    fig.grip('R', p[AT.Rc], p[AT.Rs])
    fig.solve()

    const looks = this.face.morphTargetInfluences!
    const calm = this.model.name === 'shang' ? 0 : 0.35
    const faces: Record<string, number> = { Blink: p[AT.blink], Angry: Math.max(calm, p[AT.angry]), Sorrow: p[AT.sorrow], A: p[AT.mouth] }
    this.model.looks.forEach((name, i) => (looks[i] = faces[name] ?? 0))

    // 頭髮：多聽話、多重、往哪裡甩
    const h = AT.hair
    this.hair.stiff = p[h]
    this.hair.fall = p[h + 1]
    way(h + 2, this.hair.push)
    for (const q of this.drapes) {
      const cape = this.model.name === 'shen'
      // 倒下時布也跟著鬆掉
      const fall = cape ? 0.45 : 0.18
      q.stiff = (cape ? 1 : 0.9) * Math.min(1, p[h])
      q.fall = Math.max(fall, p[h] < 0.6 ? p[h + 1] * 0.8 : fall)
      q.push.copy(this.hair.push).multiplyScalar(0.5)
    }
    for (const l of this.lines) l.step(dt, t, fig, ground)
    this.flow(t, p, x, z)
    this.weave.write(this.path)
    this.cloths.update(t)

    look.uTime.value = t
    look.uSize.value = fig.size
    look.uGlow.value = p[AT.glow]
    look.uHeart.value = 0.12 + 0.88 * p[AT.open]
    fig.spot(this.bones.waist, this.waist)
    fig.spot(this.bones.chest, this.heart, this.core)
    fig.spot(this.bones.head, this.head)
    this.head.addScaledVector(fig.way(this.bones.head, Y, to), 0.1 * fig.size)
    fig.way(this.bones.chest, Z, this.front)
    this.hands.forEach((out, i) => fig.spot(this.bones.hands[i], out))
    this.gems.forEach((g, i) => fig.spot(g.bone, this.stars[i]))
  }

  private bend(p: Pose, at: number): Quaternion {
    // 轉身、前傾、側倒：跟 `figure.ts` 的 `euler` 一樣的順序
    const [a] = this.v
    this.q.setFromAxisAngle(Y, p[at])
    this.q.multiply(Q.setFromAxisAngle(a.set(1, 0, 0), p[at + 1]))
    return this.q.multiply(Q.setFromAxisAngle(Z, p[at + 2]))
  }

  /** 會自己動的零件：裙瓣呼吸、背後的環轉、胸口的碎片、三顆星 */
  private settleParts(t: number, open: number, flare: number, spin: number) {
    const { fig, q } = this
    const fire = this.star >= 0
    for (const s of this.skirt) {
      const w = -(flare * (0.55 - 0.12 * s.j) + (fire ? 0.045 : 0.035) * Math.sin(t * (fire ? 1.1 : 1) + s.a * 2 + s.j * 1.3))
      fig.turn(s.bone, q.setFromAxisAngle(s.axis, w))
    }
    if (fire) {
      fig.turn(this.halo, q.setFromAxisAngle(Z, -t * 0.12 - spin))
      fig.turn(this.star, q.identity(), 0.34 + 0.86 * smooth(0.15, 0.8, open) * (1 + 0.06 * Math.sin(t * 6)))
      this.shards.forEach((s, i) => {
        let k = Math.min(1, Math.max(0, open * 1.35 - (0.35 * ((i * 7) % 15)) / 15))
        k = k * k * (3 - 2 * k)
        const far = k * (0.055 + (0.03 * ((i * 5) % 7)) / 7)
        const w = k * (0.9 + 0.5 * Math.sin(i)) + k * 0.12 * Math.sin(t * 1.3 + i)
        fig.turn(s.bone, q.setFromAxisAngle(s.axis, w), 1, s.way.x * far, s.way.y * far + k * 0.006 * Math.sin(t * 1.5 + i * 2), s.way.z * far)
      })
    } else {
      fig.turn(this.halo, q.setFromAxisAngle(Z, 0.1 * Math.sin(t * 0.4) + spin))
      this.gems.forEach((g, i) => {
        const on = this.lit[i]
        const far = 0.05 * open
        fig.turn(g.bone, q.setFromAxisAngle(Z, t * 0.35 * (i % 2 ? 1 : -1)), Math.max(0.001, (1 + 0.18 * open) * (0.35 + 0.65 * on)), g.way.x * far, g.way.y * far, g.way.z * far + 0.03 * open)
      })
    }
  }

  /** 星河的中心線：從腰流出來，繞著祭壇的中軸轉進星井 */
  private flow(t: number, p: Pose, x: number, z: number) {
    const { fig, path } = this
    const [a, down, end] = this.v
    fig.spot(this.bones.waist, a)
    fig.way(this.bones.waist, Y, down).negate()
    end.set(p[AT.end] + x * 0.2, p[AT.end + 1], p[AT.end + 2] + z * 0.2)
    const d = a.distanceTo(end)
    for (let i = 0; i < COLUMNS; i++) {
      const s = i / (COLUMNS - 1)
      const u = 1 - s
      const b0 = u * u * u
      const b1 = 3 * s * u * u
      const b2 = 3 * s * s * u
      const b3 = s * s * s
      const w = p[AT.turn] + s * 4.6 + 0.25 * Math.sin(t * 0.5)
      const r = 0.17 * fig.size * Math.sin(Math.min(1, s * 1.05) * Math.PI) * smooth(0.06, 0.42, s) * p[AT.bulge]
      path[i * 3] = a.x * (b0 + b1) + down.x * d * 0.42 * b1 + end.x * (b2 + b3) + Math.cos(w) * r
      path[i * 3 + 1] = a.y * (b0 + b1) + down.y * d * 0.42 * b1 + (end.y + 0.42 * d) * b2 + end.y * b3
      path[i * 3 + 2] = a.z * (b0 + b1) + down.z * d * 0.42 * b1 + end.z * (b2 + b3) + Math.sin(w) * r
    }
  }

  /** 身上的一點現在在哪：`bone` 是骨頭、`at` 是人的大小的座標 */
  spot(bone: string, out: Vector3, at?: Vector3): Vector3 {
    return this.fig.spot(this.fig.id(bone), out, at)
  }

  /** 光的顏色（特效用） */
  get color(): Color {
    return this.look.uCrackColor.value
  }

  dispose() {
    for (const d of this.trash) d.dispose()
    this.fig.dispose()
    this.group.removeFromParent()
  }
}
const Q = new Quaternion()
