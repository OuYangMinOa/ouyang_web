// 法器：聖盾的盾徽和金色的大罩子、聖裁的光翼、雷印那一圈雷鼓。模型在 `magic/props.bin`，這裡管它們怎麼出現、怎麼動、怎麼收。
// 前三個演一次就自己收掉（`Vfx.act`）；雷鼓跟著印一直在，由 `RaidGame` 每一格叫它動
import { Group, Mesh, Vector3, type ShaderMaterial } from 'three'
import type { Fx } from './fx'
import { theMagic } from './magic'
import { clamp } from './online'
import { HexShell, relicMaterial } from './props'
import { LIGHT, LOOK, STORM, type Vfx } from './vfx'

const unit = (v: number) => clamp(v, 0, 1)
const settle = (k: number) => 1 - (1 - k) ** 3
const tmp = new Vector3()
const tmp2 = new Vector3()

/** 聖盾：一面帶翅膀的大盾徽在 `at` 亮出來，一直正對著自己的鏡頭，停一下再燒掉 */
export function crest(vfx: Vfx, fx: Fx, at: Vector3, size: number, life = 1.8) {
  const material = relicMaterial('holy', LIGHT, [2, 6])
  const mesh = new Mesh(theMagic().props.crest, material)
  const { x, y, z } = at
  const u = material.uniforms
  // 盾面是深藍的：全身金白的話跟後面的光疊在一起，看不出是一面盾
  u.uParts.value[0].set(0x1f4fb0)
  vfx.act(mesh, life, (_, age) => {
    const born = unit(age / 0.34)
    const gone = unit((age - life + 0.5) / 0.5)
    mesh.position.set(x, y + 0.12 * Math.sin(age * 2.6) + gone * gone * 1.2, z)
    mesh.lookAt(fx.eye.x, mesh.position.y, fx.eye.z)
    mesh.scale.setScalar(size * (0.5 + 0.5 * settle(born) + 0.18 * Math.sin(Math.min(1, age / 0.46) * Math.PI)))
    u.uTime.value = age
    u.uShow.value = Math.min(born, 1 - gone)
    u.uPower.value = 0.6 + 1.6 * Math.exp(-age * 6) + gone
  })
}

/** 聖盾的大罩子：金色的六角格子從地上一格一格拼上去，停一下再往外碎開 */
export function canopy(vfx: Vfx, x: number, z: number, r: number, life = 1.5) {
  const shell = new HexShell(LIGHT, { detail: 3, dome: true, near: [3, 14] })
  shell.mesh.position.set(x, 0, z)
  vfx.act(shell.mesh, life, (_, age) => {
    shell.mesh.scale.setScalar(r * (0.4 + 0.6 * settle(unit(age / 0.5))))
    shell.u.uTime.value = age
    shell.u.uShow.value = unit(age / 0.55)
    shell.u.uBreak.value = unit((age - life + 0.55) / 0.55)
    shell.u.uAlpha.value = 0.8
  })
}

/** 聖裁：施法的人背後張開一對光翼。`where` 給出他站在哪、面向哪（每一格問一次，翅膀跟著他走） */
export function wings(vfx: Vfx, where: (out: Vector3) => number, size: number, life: number) {
  const node = new Group()
  const pair = [1, -1].map((side) => {
    const material = relicMaterial('holy', LIGHT, [0.8, 2.4])
    const mesh = new Mesh(theMagic().props.wing, material)
    // 正面（一層一層的羽毛）朝後：自己的鏡頭就在背後
    mesh.scale.set(side * size, size, -size)
    const arm = new Group()
    arm.position.x = side * 0.09
    arm.add(mesh)
    node.add(arm)
    return { side, arm, u: material.uniforms }
  })
  vfx.act(node, life, (_, age) => {
    const yaw = where(node.position)
    node.rotation.y = yaw
    node.position.x -= Math.sin(yaw) * 0.17
    node.position.z -= Math.cos(yaw) * 0.17
    node.position.y += 1.18
    const open = settle(unit(age / 0.45))
    const gone = unit((age - life + 0.55) / 0.55)
    // 先收著、一口氣張開，之後慢慢地搧
    const fold = 1.35 - 1.12 * open + 0.09 * Math.sin(age * 4.2) + 0.5 * gone * gone
    for (const { side, arm, u } of pair) {
      arm.rotation.set(0, side * fold, side * (0.34 * open - 0.12 + 0.05 * Math.sin(age * 4.2 + 0.6)))
      u.uTime.value = age
      u.uShow.value = Math.min(unit(age / 0.3), 1 - gone)
      u.uPower.value = 0.5 + 1.3 * Math.exp(-age * 5) + gone
    }
  })
}

const DRUMS = 8
/** 那一圈的半徑、一面鼓的半徑、離巨像的核心多遠（在牠背後） */
const DRUM_RING = 10.8
const DRUM_SIZE = 1.8
const DRUM_BACK = 4.6

/**
 * 雷印：巨像背後浮著一圈八面雷鼓。印走到第幾格，那一面就敲響、亮起來；八面全亮的時候引爆（`strike`），
 * 每一面都往核心劈一道雷，然後一起散掉
 */
export class Drums {
  readonly node = new Group()
  private readonly list: { mesh: Mesh; u: ShaderMaterial['uniforms']; beat: number }[] = []
  /** 現形到幾成、亮了幾面、引爆之後過了幾秒（還沒引爆是 -1） */
  private show = 0
  private lit = 0
  private hit = -1
  private turn = 0

  constructor() {
    for (let i = 0; i < DRUMS; i++) {
      const material = relicMaterial('thunder', STORM, [2, 8])
      const mesh = new Mesh(theMagic().props.drum, material)
      this.list.push({ mesh, u: material.uniforms, beat: 9 })
      this.node.add(mesh)
    }
    this.node.visible = false
  }

  private at(i: number, out: Vector3): Vector3 {
    return this.list[i].mesh.getWorldPosition(out)
  }

  /** `k` 是印走了幾成；沒有印的時候給 -1 */
  update(dt: number, core: Vector3, k: number, fx: Fx, vfx: Vfx) {
    const on = k >= 0
    if (on && this.hit >= 0.3) {
      // 剛引爆完又烙上新的一個：從頭來
      this.hit = -1
      this.lit = 0
    }
    if (this.hit >= 0) this.hit += dt
    const stay = on || (this.hit >= 0 && this.hit < 0.3)
    this.show = unit(this.show + (stay ? dt / 0.5 : -dt / 0.6))
    this.node.visible = this.show > 0
    if (!this.node.visible) {
      this.hit = -1
      this.lit = 0
      return
    }
    this.turn += dt * 0.22
    tmp.subVectors(core, fx.eye).setY(0).normalize()
    this.node.position.copy(core).addScaledVector(tmp, DRUM_BACK)
    this.node.position.y += 1.2
    this.node.lookAt(fx.eye.x, this.node.position.y, fx.eye.z)
    this.list.forEach((d, i) => {
      const a = this.turn + (i / DRUMS) * 6.283
      const born = settle(unit(this.show * 1.6 - (i / DRUMS) * 0.6))
      const ring = DRUM_RING * (0.6 + 0.4 * born)
      d.beat += dt
      d.mesh.position.set(Math.cos(a) * ring, Math.sin(a) * ring, 0)
      // 掛環朝外
      d.mesh.rotation.z = a - Math.PI / 2
      d.mesh.scale.setScalar(DRUM_SIZE * (0.3 + 0.7 * born) * (1 + 0.34 * Math.exp(-d.beat * 8)))
      d.u.uTime.value = d.beat
      d.u.uShow.value = born
      d.u.uPower.value = this.hit >= 0 ? 1 + 2.4 * Math.exp(-this.hit * 3) : i < this.lit ? 1 + 2 * Math.exp(-d.beat * 5) : 0.16
    })
    this.node.updateMatrixWorld()
    const due = on ? Math.min(DRUMS, Math.floor(k * DRUMS * 1.03)) : this.lit
    // 太晚才看到的（剛連上）一次補到現在那一格，不一面一面演
    if (due > this.lit + 2) this.lit = due - 1
    while (this.lit < due) {
      const p = this.at(this.lit, tmp)
      this.list[this.lit].beat = 0
      if (this.lit > 0) fx.bolt(this.at(this.lit - 1, tmp2), p, STORM.hex, { width: 0.2, life: 0.3, jag: 0.8, fork: 1, glow: 3.2 })
      vfx.sprite(LOOK.zap, p.x, p.y, p.z, 0, 0, 0, DRUM_SIZE * 1.8, DRUM_SIZE * 3.2, 0.3, STORM.hot, STORM.mid)
      vfx.sparks(p, 8, 9, STORM, 0.24, 0.2)
      this.lit++
    }
  }

  /** 引爆：每一面鼓都往核心劈一道雷 */
  strike(core: Vector3, fx: Fx, vfx: Vfx) {
    if (!this.node.visible) return
    this.hit = 0
    this.lit = DRUMS
    for (let i = 0; i < DRUMS; i++) {
      this.list[i].beat = 0
      const p = this.at(i, new Vector3())
      const to = core.clone()
      vfx.later(i * 0.018, () => {
        fx.bolt(p, to, STORM.hex, { width: 0.42, life: 0.36, jag: 1.3, fork: 2, glow: 3.4 })
        fx.bolt(p, to, 0xffffff, { width: 0.14, life: 0.2, jag: 0.7, glow: 3.6 })
        vfx.sprite(LOOK.zap, p.x, p.y, p.z, 0, 0, 0, DRUM_SIZE * 2.4, DRUM_SIZE * 4.4, 0.32, STORM.hot, STORM.mid)
        vfx.sparks(p, 10, 14, STORM, 0.28, 0.2)
      })
    }
  }

  hide() {
    this.show = 0
    this.lit = 0
    this.hit = -1
    this.node.visible = false
  }

  dispose() {
    this.node.removeFromParent()
    for (const d of this.list) (d.mesh.material as ShaderMaterial).dispose()
  }
}
