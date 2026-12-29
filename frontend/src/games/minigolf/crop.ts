// 割得掉的稻田（環島第 7 洞）：哪幾格割過了由物理記著，這裡把那幾格的稻子變短，揚起稻草。
import { Vector3, type BufferGeometry, type InstancedBufferAttribute } from 'three'
import type { CropHead } from './assets'

interface Clump {
  cut: InstancedBufferAttribute
  i: number
}

/** 一格一格割掉的稻子；`cut` 是第幾秒割的，0 是還站著 */
export class Crop {
  readonly hole: number
  /** 第幾格裡有哪幾叢（通常一叢） */
  private readonly cells = new Map<number, { at: Vector3; clumps: Clump[] }>()
  private readonly last: Uint32Array

  constructor(hole: number, head: CropHead, fields: BufferGeometry[]) {
    this.hole = hole
    this.last = new Uint32Array(Math.ceil((head.cols * head.rows) / 32))
    const [x0, , z0] = head.corner
    const [s, c] = [Math.sin(head.yaw), Math.cos(head.yaw)]
    for (const g of fields) {
      const spot = g.getAttribute('spot')
      const cut = g.getAttribute('cut') as InstancedBufferAttribute
      for (let i = 0; i < spot.count; i++) {
        const [dx, dz] = [spot.getX(i) - x0, spot.getZ(i) - z0]
        // 跟 `course.rs` 的 `Crop::mow` 同一種排法
        const col = Math.floor((dx * c - dz * s) / head.cell)
        const row = Math.floor(-(dx * s + dz * c) / head.cell)
        if (col < 0 || row < 0 || col >= head.cols || row >= head.rows) continue
        const n = row * head.cols + col
        const cell = this.cells.get(n) ?? { at: new Vector3(spot.getX(i), spot.getY(i), spot.getZ(i)), clumps: [] }
        cell.clumps.push({ cut, i })
        this.cells.set(n, cell)
      }
    }
  }

  /** `mown`：物理記的（一個數字 32 格），空的是沒有人在打這一洞；回傳剛割掉的稻子在哪裡 */
  update(mown: ArrayLike<number>, now: number, fresh: boolean): Vector3[] {
    const out: Vector3[] = []
    for (let w = 0; w < this.last.length; w++) {
      const next = (mown[w] ?? 0) >>> 0
      let diff = (next ^ this.last[w]) >>> 0
      if (diff === 0) continue
      this.last[w] = next
      for (let b = 0; diff !== 0; b++, diff >>>= 1) {
        if ((diff & 1) === 0) continue
        const cell = this.cells.get(w * 32 + b)
        if (!cell) continue
        const gone = ((next >>> b) & 1) === 1
        for (const { cut, i } of cell.clumps) {
          // 中途才進來的人：早就割掉了，不用再看它倒一次
          cut.array[i] = gone ? (fresh ? now : 1e-3) : 0
          cut.addUpdateRange(i, 1)
          cut.needsUpdate = true
        }
        if (gone && fresh) out.push(cell.at)
      }
    }
    return out
  }
}
