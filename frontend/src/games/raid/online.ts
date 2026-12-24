// 多人連線（後端 `backend/src/raid.rs`，房間是派對房間 `shared/useParty.ts`）。
//
// boss 是伺服器在跑的：出什麼招、地上的預告區、誰被打到都由伺服器決定，寫在 view 裡（帶著比賽時間，用戶端照時間畫）。
// 每個人的角色在自己的瀏覽器跑，每秒送 20 次狀態，伺服器每 50 毫秒合併轉送（`tick` 事件，順便帶血量和傷害）。
// 自己放的法術打中 boss 由自己的瀏覽器判定再回報，伺服器照冷卻和次數驗證。電腦隊友整個在伺服器上跑。
import type { Party } from '../shared/useParty'
import { MOVE, type AttackKind, type ClassId, type Difficulty, type Foe } from './spec'

/** `dummy` 是木樁模式：首領不出招也打不死，拿來試招式 */
export type RaidOptions = { boss: Foe; difficulty: Difficulty; dummy: boolean }

export type RaidPlayer = {
  cls: ClassId
  hp: number
  maxHp: number
  shield: number
  down: boolean
  /** 還有幾次魂火（倒下後自己爬起來） */
  souls: number
  /** 還有幾毫秒用魂火爬起來；沒有魂火是 null */
  riseIn: number | null
  /** 第四招的冷卻好了幾成（0～100） */
  ult: number
  /** 四招各還要等幾毫秒（0 是好了）。只有自己那一筆有：重新整理後從這裡接回冷卻 */
  cd?: number[]
  bot: boolean
  damage: number
  healing: number
  taken: number
  downs: number
  revives: number
  reactions: number
  /** 這個房間累計討伐成功幾次 */
  clears: number
}

type ZoneBase = {
  id: number
  /** 哪一招放的（`boss.atk.id`） */
  a: number
  /** 出現、打下去、結束的比賽時間（毫秒） */
  t0: number
  t1: number
  t2: number
}
/** `p` 是可以迎上去的：1 往掌心衝、2 被鎖定的人最後一刻閃開（參商） */
export type CircleZone = ZoneBase & { k: 'circle'; x: number; z: number; r: number; p?: 1 | 2 }
export type SectorZone = ZoneBase & { k: 'sector'; x: number; z: number; yaw: number; half: number; r0: number; r1: number }
/** `t1` 起從中心往外擴的環，每秒 `v` 公尺、寬 `w`，到 `max` 為止：要跳過去 */
export type RingZone = ZoneBase & { k: 'ring'; x: number; z: number; v: number; w: number; max: number }
/** `t1`～`t2` 從 `yaw0` 掃到 `yaw1` 的光束 */
export type BeamZone = ZoneBase & { k: 'beam'; x: number; z: number; yaw0: number; yaw1: number; len: number; w: number }
/** `t1`～`t2` 有 `n` 道光柱，從 `yaw0` 開始每秒轉 `av` 弧度 */
export type SpokesZone = ZoneBase & { k: 'spokes'; x: number; z: number; n: number; yaw0: number; av: number; len: number; w: number }
/** `t1` 時不在任何一個結界 [x, z, r] 裡的人都被打 */
export type NovaZone = ZoneBase & { k: 'nova'; safe: number[][] }

// 參商才有的（`raid/twins.rs`）
/** 從 (x, z) 往 `yaw` 方向 `len` 公尺、寬 `w` 的一條；`wall` 的話 `t1`～`t2` 長出水晶，走不過去 */
export type StripZone = ZoneBase & { k: 'strip'; x: number; z: number; yaw: number; len: number; w: number; wall: boolean }
/** `t1`～`t2` 貼著地從 `yaw0` 掃到 `yaw1` 的劍，離中心 `r0`～`r1`：要跳過去 */
export type BladeZone = ZoneBase & { k: 'blade'; yaw0: number; yaw1: number; r0: number; r1: number }
/** 追著 `seat` 跑的光（每秒 `v` 公尺）：位置在 `tick` 的 `s` */
export type SpotZone = ZoneBase & { k: 'spot'; x: number; z: number; r: number; v: number; seat: number }
/** 還在燒的地 */
export type PoolZone = ZoneBase & { k: 'pool'; x: number; z: number; r: number }
/** `t1` 落下、再 `go` 毫秒後開始走的光柱；`star` 是哪一顆星的 */
export type PillarZone = ZoneBase & { k: 'pillar'; x: number; z: number; r: number; vx: number; vz: number; go: number; star: number }
/** `t1` 時不在這盞燈下的人都被打；`dark` 是另外三盞沒亮的 */
export type LampZone = ZoneBase & { k: 'lamp'; x: number; z: number; r: number; dark: number[][] }
export type TwinZone = StripZone | BladeZone | SpotZone | PoolZone | PillarZone | LampZone
export type Zone = CircleZone | SectorZone | RingZone | BeamZone | SpokesZone | NovaZone | TwinZone

/** `verdict` 是聖裁那根還在天上的光槍：`t1` 貫穿首領 */
export type FieldKind = 'meteor' | 'fire' | 'tornado' | 'inferno' | 'dome' | 'blizzard' | 'tempest' | 'heal' | 'verdict' | 'dew'
export type Field = { id: number; k: FieldKind; seat: number; x: number; z: number; r: number; t0: number; t1: number }

/** 星屑（水晶）：`boom` 時還沒打掉就爆炸 */
export type Add = { id: number; x: number; z: number; hp: number; maxHp: number; t0: number; boom: number }

export type BossAttack = {
  id: number
  kind: AttackKind
  t0: number
  t1: number
  /** 這一招的時間倍數（難度、被冰住） */
  w: number
  target: number | null
  yaw: number
  x: number
  z: number
  /** 先用哪隻手（0 左、1 右） */
  hand: number
  /** 日尋干戈：有沒有讓祂們打到彼此（還不知道是 null） */
  ok?: boolean | null
}

/** 參商兩尊的狀態 */
export type TwinsView = {
  /** 倒在井邊那一尊朝哪裡 */
  lay: number
  /** 參環上三顆星各剩幾成（0 是碎了） */
  stars: number[]
  /** 現在打胸口、打星星各是幾倍（1 是沒開） */
  chest: number
  star: number
  /** 同輝：幾時開始打得到、幾時到（比賽時間） */
  dawn: [number, number] | null
}

export type BossView = {
  hp: number
  maxHp: number
  phase: number
  stagger: number
  staggerMax: number
  /** 癱瘓到什麼時候（比賽時間）；沒癱瘓是 null */
  staggerUntil: number | null
  exposed: boolean
  immune: boolean
  target: number | null
  atk: BossAttack | null
  /** 最終階段的參商：另一尊同時在出的那一招 */
  side?: BossAttack | null
  twins?: TwinsView | null
  /** 身上的元素印記、狀態還剩幾毫秒（沒有是 null） */
  burn: number | null
  chill: number | null
  shock: number | null
  vuln: number | null
  slow: number | null
  mark: number | null
}

export type RaidView = {
  game: number
  foe: Foe
  difficulty: Difficulty
  /** 木樁模式：開打後還可以換流派（`class`）、把冷卻歸零（`reset`） */
  dummy: boolean
  /** 還有幾毫秒開打（伺服器送出當下） */
  startsIn: number
  /** 伺服器送出當下的比賽時間（毫秒，開打前是負的）；結算後停在結算的時間 */
  clock: number
  limit: number
  ended: boolean
  won: boolean
  /** 這個房間最快的討伐時間（毫秒） */
  best: number | null
  staggers: number
  you: number | null
  /** 自己最後送出的狀態（重新整理後從這裡接著打） */
  resume: number[] | null
  players: RaidPlayer[]
  /** 選流派時：還剩幾毫秒、每個座位準備好了沒有；選完是 null */
  select: { endsIn: number; ready: boolean[] } | null
  boss: BossView
  zones: Zone[]
  adds: Add[]
  fields: Field[]
}

export type HitReport = { id: number; part?: number; add?: number }

export type RaidAction =
  | { type: 'state'; d?: number[] }
  | { type: 'cast'; slot: number; id: number; o: number[]; dir: number[]; p?: number[] }
  | { type: 'hit'; hits: HitReport[] }
  | { type: 'ping'; t: number }
  | { type: 'class'; class: ClassId }
  | { type: 'ready' }
  /** 木樁模式：自己四招的冷卻歸零 */
  | { type: 'reset' }

export type TickEvent = {
  type: 'tick'
  /** 比賽時間 */
  c: number
  /** 每列是 [座位, ...狀態] */
  m: number[][]
  /** boss 的血、韌性、面向 */
  b: [number, number, number]
  /** 每個座位的 [血, 護盾, 大招好了幾成（0～100）]（有變才有） */
  hp?: number[][]
  /** 打到 boss、星屑的傷害：[誰, 目標（0 是 boss，其他是星屑的 id）, 傷害, 元素, 記號, 部位] */
  d?: number[][]
  /** 玩家受到的傷害：[誰, 傷害] */
  h?: number[][]
  /** 補血：[誰, 多少] */
  heal?: number[][]
  /** 正在被救的人：[誰, 進度 0～1] */
  rv?: number[][]
  /** 追著人跑的光現在在哪：[預告區的 id, x, z] */
  s?: number[][]
}

export type CastEvent = {
  type: 'cast'
  seat: number
  slot: number
  id: number
  o: number[]
  dir: number[]
  p: number[] | null
  /** 電腦隊友瞄準的部位（參商才有：祂們會動，飛過去的時候才看那個部位在哪） */
  part?: number
}

export type RaidEvent =
  | TickEvent
  | CastEvent
  | { type: 'pong'; t: number; clock: number }
  | { type: 'down'; seat: number }
  | { type: 'rise'; seat: number; by: number | null; soul: boolean }
  | { type: 'stagger' }
  | { type: 'phase'; phase: number }
  /** 星屑被 `by` 打掉了 */
  | { type: 'add'; id: number; by: number }
  /** 這些星屑爆炸了 */
  | { type: 'boom'; ids: number[] }
  /** `seat` 撿到星露 */
  | { type: 'dew'; seat: number; id: number }
  /** 木樁模式：首領的血打完了，補滿 */
  | { type: 'refill' }
  /** 參環上第 `i` 顆星被 `seat` 打碎了 */
  | { type: 'star'; i: number; seat: number }
  /** `seat` 迎著掌心衝，破勢；`seat` 閃開，兩尊打到彼此 */
  | { type: 'parry' | 'clash'; seat: number; x: number; z: number }
  /** 今夕何夕收攏：幾個人在燈下、活著的有幾個 */
  | { type: 'lamp'; in: number; of: number }
  /** 同輝沒有被打斷 */
  | { type: 'dawn' }

export type RaidParty = { view: RaidView; action: RaidAction; options: RaidOptions; event: RaidEvent }

export function seatName(party: Party<RaidParty>, seat: number): string {
  return party.playerAt(seat)?.name ?? `法師 ${seat + 1}`
}

/** 每秒送幾次自己的狀態 */
export const SEND_EVERY = 0.05
/** 打中的通知最少隔多久送一次 */
export const HIT_EVERY = 0.08
export const PING_FIRST = 0.2
export const PING_EVERY = 2
export const PING_BURST = 6

// 狀態的格式，和 raid.rs 的 STATE_LEN 對應：
// [時間（毫秒）, x, y, z, vx, vy, vz, 身體的方向, 瞄準水平角, 瞄準仰角, 旗標]
export const STATE_LEN = 11
export const F_GROUND = 1
/** 衝刺中（伺服器照這個扣衝刺次數、給無敵時間） */
export const F_DASH = 2
/** 按著救人鍵 */
export const F_REVIVE = 4
/** 只給其他人畫動作用的：施法中（身體朝瞄準的方向）。8 以前是蓄力，現在沒有在用 */
export const F_AIM = 16

const STALE_MS = 3000
const MAX_AHEAD = 0.25
const SNAP = 12
const SETTLE = 10

const round = (v: number, digits: number) => {
  const k = 10 ** digits
  return Math.round(v * k) / k
}

export function wrapAngle(a: number): number {
  a = (a + Math.PI) % (Math.PI * 2)
  if (a < 0) a += Math.PI * 2
  return a - Math.PI
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** 一個角色的身體（自己的照輸入算，別人的照收到的狀態推算） */
export type HeroBody = {
  x: number
  y: number
  z: number
  vx: number
  vy: number
  vz: number
  /** 身體的方向（弧度，0 是 +z） */
  yaw: number
  aimYaw: number
  aimPitch: number
  grounded: boolean
  dashing: boolean
  reviving: boolean
  /** 施法中：身體朝瞄準的方向 */
  aiming: boolean
}

export function newBody(x = 0, z = 0, yaw = Math.PI): HeroBody {
  return {
    x,
    y: 0,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw,
    aimYaw: yaw,
    aimPitch: 0,
    grounded: true,
    dashing: false,
    reviving: false,
    aiming: false,
  }
}

export function encodeState(b: HeroBody, clockMs: number): number[] {
  let flags = 0
  if (b.grounded) flags |= F_GROUND
  if (b.dashing) flags |= F_DASH
  if (b.reviving) flags |= F_REVIVE
  if (b.aiming) flags |= F_AIM
  return [
    Math.round(clockMs),
    round(b.x, 2),
    round(b.y, 2),
    round(b.z, 2),
    round(b.vx, 2),
    round(b.vy, 2),
    round(b.vz, 2),
    round(b.yaw, 3),
    round(b.aimYaw, 3),
    round(b.aimPitch, 3),
    flags,
  ]
}

function valid(d: unknown): d is number[] {
  return Array.isArray(d) && d.length === STATE_LEN && d.every((v) => typeof v === 'number' && Number.isFinite(v))
}

/** 從重新整理前最後的狀態接著打 */
export function bodyFromState(d: unknown): HeroBody | null {
  if (!valid(d)) return null
  const b = newBody(d[1], d[3], d[7])
  b.y = Math.max(0, d[2])
  b.aimYaw = d[8]
  b.aimPitch = d[9]
  b.grounded = b.y <= 0
  return b
}

/** 別人的角色：收狀態、照速度往前推算到現在、寫進 `HeroBody`；新狀態和舊推算差多少就慢慢消掉 */
export class RemoteHero {
  private d: number[] | null = null
  private seen = 0
  private ex = 0
  private ey = 0
  private ez = 0
  private px = 0
  private py = 0
  private pz = 0

  visible(now: number): boolean {
    return this.d !== null && now - this.seen < STALE_MS
  }

  /** 倒下、復活後位置可能差很多：下一筆直接跳過去 */
  reset() {
    this.d = null
  }

  /** `clockMs` 是現在的比賽時間 */
  push(raw: unknown, clockMs: number, now: number) {
    if (!valid(raw)) return
    const old = this.d
    if (old && raw[0] <= old[0]) return
    const smooth = old !== null && this.visible(now)
    let x = 0
    let y = 0
    let z = 0
    if (smooth) {
      this.predict(old, clockMs)
      x = this.px + this.ex
      y = this.py + this.ey
      z = this.pz + this.ez
    }
    this.d = raw
    this.seen = now
    if (!smooth) {
      this.ex = this.ey = this.ez = 0
      return
    }
    this.predict(raw, clockMs)
    this.ex = x - this.px
    this.ey = y - this.py
    this.ez = z - this.pz
    if (Math.hypot(this.ex, this.ey, this.ez) > SNAP) this.ex = this.ey = this.ez = 0
  }

  private predict(d: number[], clockMs: number) {
    const tau = clamp((clockMs - d[0]) / 1000, 0, MAX_AHEAD)
    const ground = (d[10] & F_GROUND) !== 0
    this.px = d[1] + d[4] * tau
    this.pz = d[3] + d[6] * tau
    this.py = Math.max(0, d[2] + (ground ? 0 : d[5] * tau - 0.5 * MOVE.gravity * tau * tau))
  }

  /** 把推算到現在的結果寫進 `b`；`h` 是這一格的秒數 */
  apply(b: HeroBody, clockMs: number, h: number) {
    const d = this.d
    if (!d) return
    const k = Math.exp(-SETTLE * h)
    this.ex *= k
    this.ey *= k
    this.ez *= k
    this.predict(d, clockMs)
    b.x = this.px + this.ex
    b.y = this.py + this.ey
    b.z = this.pz + this.ez
    b.vx = d[4]
    b.vy = d[5]
    b.vz = d[6]
    b.yaw = wrapAngle(b.yaw + wrapAngle(d[7] - b.yaw) * Math.min(1, h * 16))
    b.aimYaw = wrapAngle(b.aimYaw + wrapAngle(d[8] - b.aimYaw) * Math.min(1, h * 16))
    b.aimPitch += (d[9] - b.aimPitch) * Math.min(1, h * 16)
    const flags = d[10]
    b.grounded = (flags & F_GROUND) !== 0
    b.dashing = (flags & F_DASH) !== 0
    b.reviving = (flags & F_REVIVE) !== 0
    b.aiming = (flags & F_AIM) !== 0
  }
}

/**
 * 對時：伺服器的比賽時間 = performance.now() + offset。
 * 一開始照 view 估（會晚一個網路延遲），之後用 ping/pong 修正，只信來回最快的那幾次。
 */
export class ClockSync {
  private offset: number | null = null
  private best = Infinity

  get ready(): boolean {
    return this.offset !== null
  }

  /** 現在的比賽時間（毫秒） */
  now(at = performance.now()): number {
    return at + (this.offset ?? 0)
  }

  /** 收到 view：`clock` 是伺服器送出時的比賽時間。差太多（開打時間改了）就重來 */
  seed(clock: number, viewAt: number) {
    const estimate = clock - viewAt
    if (this.offset === null || Math.abs(estimate - this.offset) > 400) {
      this.offset = estimate
      this.best = Infinity
    }
  }

  pong(t: number, clock: number, now = performance.now()) {
    const rtt = now - t
    if (rtt < 0 || rtt > 2000) return
    const estimate = clock + rtt / 2 - now
    // 開打時間改了（大家提早準備好）：之前的對時作廢
    if (this.offset !== null && Math.abs(estimate - this.offset) > 1500) this.best = Infinity
    if (rtt <= this.best + 8) {
      this.best = Math.min(this.best, rtt)
      this.offset = this.offset === null || rtt <= this.best ? estimate : this.offset + (estimate - this.offset) * 0.3
    }
  }
}
