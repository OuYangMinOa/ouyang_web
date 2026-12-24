// 首領在場上的身體：打得到哪裡、特效從哪裡出來。渾天巨像（`boss.ts`）和參商（`twins.ts`）都照這一份。
import type { Color, Group, Vector3 } from 'three'
import type { BossAttack, TwinsView, Zone } from './online'

/** 每一格告訴牠伺服器那邊的狀況 */
export type BossInput = {
  /** 比賽時間（毫秒） */
  clock: number
  /** 伺服器說的面向 */
  yaw: number
  phase: number
  exposed: boolean
  staggered: boolean
  immune: boolean
  atk: BossAttack | null
  zones: Zone[]
  /** 甦醒了多少（0 還在沉睡、1 完全醒了） */
  awake: number
  /** 被打倒後過了幾秒（還活著是 -1） */
  dead: number
  /** 吼叫（開打、換階段）：負的是雙手往胸口收、正的是兩手甩開、仰頭（-1～1）；正在出招的話招式優先 */
  roar: number
  chilled: boolean
  /** 還剩幾成血 */
  hp: number
  /** 參商才有的：另一尊同時在出的那一招、兩尊的狀態 */
  side: BossAttack | null
  twins: TwinsView | null
  /** 第幾個座位的人在哪（日尋干戈要盯著他） */
  seat: (seat: number) => Vector3 | null
}

export interface Body {
  readonly group: Group
  /** 畫面上現在的面向（慢慢轉向伺服器說的） */
  readonly yaw: number
  /** 能量的顏色（特效跟著用） */
  readonly energy: Color
  /** 特效、大招落在哪；頭在哪 */
  readonly core: Vector3
  readonly headPos: Vector3
  /** 打中身體的特效要從中心往外挪幾公尺，才會長在表面上 */
  readonly bulk: number
  /** 上一次 `sweep` 碰到的距離 */
  readonly hitT: number
  /** 馬上面向 `yaw`（開場、重新整理） */
  face(yaw: number): void
  /** 整尊一起轉過去，姿勢不變：換鏡頭的那一格用 */
  turn(yaw: number): void
  /** 被打中閃一下 */
  flash(amount?: number): void
  /** 被重擊：往 (x, z) 的方向晃一下 */
  jolt(amount: number, x: number, z: number): void
  handPos(i: number): Vector3
  /** 部位的位置（傷害數字、電腦隊友瞄哪裡） */
  partPos(part: number, out: Vector3): Vector3
  /** 身上隨機一個點（燒起來、結霜、觸電的特效） */
  randomPoint(out: Vector3): Vector3
  /** 半徑 `r` 的球從 `a` 飛到 `b`，路上最先碰到哪個部位（沒碰到是 -1）；`out` 是碰到的那一點 */
  sweep(a: Vector3, b: Vector3, r: number, out: Vector3): number
  update(dt: number, time: number, s: BossInput): void
  dispose(): void
}
