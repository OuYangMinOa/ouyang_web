// 物理：跟伺服器同一份程式（`backend/golf`）編成的 wasm。只要知道每一桿的時間、方向、力道，就算得出一模一樣的結果。
import type { Matrix4, Vector3 } from 'three'
import type { Base } from './types'
import { bytes, retry } from '../raid/assets'
import WASM from './golf.wasm?url&no-inline'

/** 一秒幾步 */
export const HZ = 240
export const RADIUS = 0.1
const SEATS = 8
/** 一顆球、一個事件各是幾個數字（`Ball::pack`、`wasm.rs` 的 `EVENT`） */
const PACKED = 27
const EVENT = 8
const LIMIT = 64
/** 一個開關是幾個數字（`wasm.rs` 的 `LIT`） */
const LIT = 3
/** 桌子多大：球、開關、割過的稻子一起放得下 */
const DESK = 1024

/** 球的狀態（`sim.rs` 的 `Phase`） */
export const Phase = { Tee: 0, Live: 1, Ride: 2, Sunk: 3, Out: 4, Cup: 5, Gone: 6 } as const
/** 發生了什麼事（`sim.rs` 的 `What`） */
export const What = { Shot: 0, Hit: 1, Cup: 2, Splash: 3, Out: 4, Back: 5, Enter: 6, Leave: 7, Kick: 8, Clack: 9, Rest: 10, Cue: 11 } as const
/** 表面（`surface.rs`） */
export const Mat = { Turf: 0, Ice: 1, Deep: 2, Wood: 3, Stone: 4, Curb: 5, Rail: 6, Spring: 7, Metal: 8, Rough: 9, Water: 10, Out: 11, Cup: 12, Key: 13, Lake: 14, Rice: 15, Air: 255 } as const

/** 停好幾步才能打；滾了很久的話，慢慢滾幾步以後也能打（`REST`、`SLOW_FOR`） */
const REST = 20
const SLOW_FOR = 200

export interface GolfEvent {
  tick: number
  what: number
  seat: number
  other: number
  force: number
  x: number
  y: number
  z: number
}

/** 一個開關：最近一次從第幾步開始、到第幾步還有球、碰過幾次 */
export interface Lit {
  from: number
  last: number
  count: number
}

/** 擲筊的手氣：看是第幾步碰到的，決定是 0～3 的哪一種（`course.rs` 的 `Lit::luck`） */
export const luck = (from: number): number => Math.imul(from, 2654435761) >>> 30

interface Exports {
  memory: WebAssembly.Memory
  file(size: number): number
  ready(): number
  version(): number
  desk(size: number): number
  open(index: number, seats: number, collide: number): number
  close(): void
  load(tick: number): void
  shot(tick: number, seat: number, yaw: number, power: number): number
  advance(tick: number): void
  events(limit: number): number
  lit(hole: number, tick: number): number
  mown(): number
  pose(hole: number, index: number, tick: number): number
  lift(seat: number): number
  ray(): number
}

export class Physics {
  private w: Exports
  private desk: Float64Array
  private at: number
  /** 每一顆球的狀態（`Ball::pack` 的順序），`advance` 之後更新 */
  readonly balls = new Float64Array(SEATS * PACKED)
  seats = 0
  tick = 0

  private constructor(w: Exports) {
    this.w = w
    this.at = w.desk(DESK)
    this.desk = new Float64Array(w.memory.buffer, this.at, DESK)
  }

  static async create(): Promise<Physics> {
    const { instance } = await WebAssembly.instantiate(await retry(() => bytes(WASM)), {})
    return new Physics(instance.exports as unknown as Exports)
  }

  /** 物理的版本；跟伺服器不一樣就要重新整理 */
  get version(): number {
    return this.w.version() >>> 0
  }

  /** 記憶體變大之後，舊的陣列就不能用了 */
  private refresh(): Float64Array {
    if (this.desk.buffer !== this.w.memory.buffer) this.desk = new Float64Array(this.w.memory.buffer, this.at, DESK)
    return this.desk
  }

  /** 換一張地圖；回傳有幾洞 */
  course(file: ArrayBuffer): number {
    const at = this.w.file(file.byteLength)
    new Uint8Array(this.w.memory.buffer, at, file.byteLength).set(new Uint8Array(file))
    this.seats = 0
    return this.w.ready()
  }

  /** 開始打第幾洞 */
  open(index: number, seats: number, collide: boolean): boolean {
    this.seats = Math.min(seats, SEATS)
    this.tick = 0
    const ok = this.w.open(index, this.seats, collide ? 1 : 0) === 1
    if (ok) this.advance(0)
    return ok
  }

  /** 不打了：機關照大廳的樣子自己表演 */
  close() {
    this.w.close()
  }

  /** 回到伺服器給的狀態 */
  load(base: Base) {
    const desk = this.refresh()
    base.balls.forEach((b, i) => desk.set(b, i * PACKED))
    let at = SEATS * PACKED
    for (const l of base.lit) {
      desk.set(l, at)
      at += LIT
    }
    desk.set(base.mown, at)
    this.w.load(base.tick)
    this.tick = base.tick
  }

  shot(tick: number, seat: number, yaw: number, power: number): boolean {
    return this.w.shot(tick, seat, yaw, power) === 1
  }

  advance(tick: number) {
    this.w.advance(tick)
    this.tick = Math.max(this.tick, tick)
    this.balls.set(this.refresh().subarray(0, this.seats * PACKED))
  }

  events(): GolfEvent[] {
    const n = this.w.events(LIMIT)
    const d = this.refresh()
    const out: GolfEvent[] = []
    for (let i = 0; i < n; i++) {
      const k = i * EVENT
      out.push({ tick: d[k], what: d[k + 1], seat: d[k + 2], other: d[k + 3], force: d[k + 4], x: d[k + 5], y: d[k + 6], z: d[k + 7] })
    }
    return out
  }

  /** 第幾洞的每一個開關在第 `tick` 步的樣子。沒有人在打的洞會輪流自己動 */
  lit(hole: number, tick: number, out: Lit[]): Lit[] {
    const n = this.w.lit(hole, Math.max(0, Math.floor(tick)))
    const d = this.refresh()
    out.length = n
    for (let i = 0; i < n; i++) {
      const l = (out[i] ??= { from: 0, last: 0, count: 0 })
      l.from = d[i * LIT]
      l.last = d[i * LIT + 1]
      l.count = d[i * LIT + 2]
    }
    return out
  }

  /** 割過的稻子：一個數字 32 格 */
  mown(): Float64Array {
    const n = this.w.mown()
    return this.refresh().subarray(0, n)
  }

  /** 第幾洞的第幾個機關在第 `tick` 步（可以有小數）的位置 */
  pose(hole: number, index: number, tick: number, out: Matrix4): boolean {
    if (this.w.pose(hole, index, tick) !== 1) return false
    out.fromArray(this.refresh() as unknown as number[])
    return true
  }

  /** 這顆球是不是正在往天花板掉（重力反過來的地方） */
  rises(seat: number): boolean {
    return this.w.lift(seat) > 0.5
  }

  /** 從 `a` 直直到 `b`，被球道和矮牆擋在幾成的地方；沒擋到是 2 */
  ray(a: Vector3, b: Vector3): number {
    const d = this.refresh()
    d[0] = a.x
    d[1] = a.y
    d[2] = a.z
    d[3] = b.x
    d[4] = b.y
    d[5] = b.z
    return this.w.ray()
  }

  // ── 讀某一顆球 ──
  phase(seat: number): number {
    return this.balls[seat * PACKED]
  }

  position(seat: number, out: Vector3): Vector3 {
    const k = seat * PACKED
    return out.set(this.balls[k + 1], this.balls[k + 2], this.balls[k + 3])
  }

  velocity(seat: number, out: Vector3): Vector3 {
    const k = seat * PACKED
    return out.set(this.balls[k + 4], this.balls[k + 5], this.balls[k + 6])
  }

  up(seat: number, out: Vector3): Vector3 {
    const k = seat * PACKED
    return out.set(this.balls[k + 10], this.balls[k + 11], this.balls[k + 12])
  }

  /** 腳下是什麼（`Mat`） */
  on(seat: number): number {
    return this.balls[seat * PACKED + 13]
  }

  /** 搭的是第幾個區域（`Phase.Ride` 的時候才有意義） */
  zone(seat: number): number {
    return this.balls[seat * PACKED + 17]
  }

  timer(seat: number): number {
    return this.balls[seat * PACKED + 15]
  }

  /** 停好了，或是滾了很久、已經很慢：可以打 */
  ready(seat: number): boolean {
    const p = this.phase(seat)
    const k = seat * PACKED
    return ((p === Phase.Tee || p === Phase.Live) && this.balls[k + 14] >= REST) || (p === Phase.Live && this.balls[k + 23] >= SLOW_FOR)
  }

  /** 還在場上 */
  playing(seat: number): boolean {
    return this.phase(seat) < Phase.Cup
  }
}
