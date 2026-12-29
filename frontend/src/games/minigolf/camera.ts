// 鏡頭：繞著球轉、跟著球走，角度都聽玩家的；擋在中間的牆由 `look.ts` 溶掉，看得到球和前面的路。
// 開場從洞口飛回發球點；大廳的背景輪流看幾個好看的角度。
import { CatmullRomCurve3, MathUtils, Vector3, type PerspectiveCamera } from 'three'
import type { Shot } from './moods'
import { RADIUS } from './physics'

const { clamp, lerp, smoothstep, smootherstep } = MathUtils
const UP = new Vector3(0, 1, 0)

export const ZOOM = { min: 1.7, max: 9, start: 3.6 }
const PITCH = { min: -0.2, max: 1.35 }
/** 鏡頭最低離地多高：貼著地板，差不多跟球心一樣高 */
const LOW = 0.12
/** 找鏡頭底下的地面：每走幾公尺看一次、一步最多爬多高。石階一階 0.17 公尺，爬得上去；矮牆至少 0.2 公尺，爬不上去 */
const STEP = 0.1
const CLIMB = 0.185
/** 牆外的土坡、平台高幾公尺以內，鏡頭待在它上面；更高的就隔著牆看 */
const BANK = 1.3
/** 矮牆：頭上幾公尺以內有東西蓋著就是在它裡面；斜斜穿過去的時候最厚算幾公尺 */
const LID = 0.6
const THICK = 1.4
/** 牆擋在球後面，往前靠會靠到原本距離的幾成以內：乾脆不靠，隔著牆看；讓開到幾成以上才又靠回來 */
const SQUEEZE = { in: 0.55, out: 0.7 }
const FOV = 58
/** 球在天花板上滾：鏡頭降到球下面往上看，仰角是平常俯角的幾成、至少多斜；`pace`：翻多快 */
const BELOW = { tilt: 0.55, least: 0.12, pace: 4.5 }
/** 抬頭看煙火：鏡頭放到多低（俯角）、往上看幾度（弧度）、幾秒抬完、幾秒放下來 */
const SKY = { low: 0.1, up: 0.28, rise: 1.4, fall: 0.7 }

type Blocked = (a: Vector3, b: Vector3) => number
const CLEAR: Blocked = () => 2

export class Rig {
  yaw = 0
  pitch = 0.36
  dist = ZOOM.start
  /** 鏡頭真的停在多遠（被擋住時比 `dist` 近） */
  private near = ZOOM.start
  private focus = new Vector3()
  private kick = 0
  private pull = 0
  /** 退遠幾倍（跟著火箭的時候） */
  private back = 1
  /** 牆就貼在球後面：鏡頭留在牆外，隔著牆看 */
  private through = false
  /** 鏡頭那一側的牆離球幾公尺；沒有是 99 */
  wall = 99
  /** 球有沒有被擋住（0～1，開得快、關得慢，球滾過一排柱子時才不會一直開關） */
  hidden = 0
  /** 鏡頭底下的地面比球腳下高幾公尺（後面是上坡） */
  private rise = 0
  /** 其中走得上去的坡佔多少（不算牆外的平台） */
  private slope = 0
  /** 重力反過來：鏡頭翻到球的下面幾成 */
  private flip = 0
  private turn = 0
  /** 抬頭看煙火：0～1；`awe`：從哪個俯角抬起來、要轉去哪個方向（玩家自己轉了就聽他的） */
  private sky = 0
  private awe = { on: false, from: 0.36, yaw: null as number | null }
  /** 開場飛行：0～1，1 是到了 */
  private flight: { path: Vector3[]; look: Vector3[]; time: number; long: number } | null = null
  readonly at = new Vector3()
  readonly to = new Vector3()

  look(dx: number, dy: number) {
    if (Math.abs(dx) > 0.02) this.awe.yaw = null
    this.yaw -= dx
    this.pitch = clamp(this.pitch + dy, PITCH.min, PITCH.max)
  }

  zoom(k: number) {
    this.dist = clamp(this.dist * k, ZOOM.min, ZOOM.max)
  }

  /** 馬上移到這裡，不要從別的地方滑過來 */
  jump(at: Vector3) {
    this.focus.copy(at)
    this.near = this.dist
    this.rise = 0
    this.slope = 0
    this.flip = 0
    this.turn = 0
    this.sky = 0
    this.awe.on = false
  }

  /** 抬頭看天空，慢慢轉到 `yaw` 那邊；鏡頭放低，底下還看得到洞口。null：放下來 */
  marvel(yaw: number | null) {
    if (yaw === null) this.awe.on = false
    else if (!this.awe.on) this.awe = { on: true, from: this.pitch, yaw }
  }

  /** 打出去的那一下 */
  punch(force: number) {
    this.kick = force
  }

  /** 多貼近地板（0～1）：1 是鏡頭幾乎跟球一樣高 */
  private get low(): number {
    return 1 - smoothstep((this.at.y - this.focus.y) / this.near, 0.02, 0.12)
  }

  /** 看穿牆的窗，在球的高度有多寬：貼著地板隔著矮牆看時，只從矮牆上緣看得到前面，要開寬一點 */
  get gap(): number {
    return 0.42 + this.low * this.hidden * 1.3
  }
  /** 窗開多高（0～1）：貼著地板又沒被擋住就不用開，路都在球的旁邊，不在上面 */
  get tall(): number {
    return 1 - this.low * (1 - this.hidden)
  }

  /** 正從下面看著天花板上的球：不用在牆上開窗 */
  get below(): boolean {
    return this.flip > 0.02
  }

  get flying() {
    return this.flight !== null
  }

  skip() {
    if (this.flight) this.flight.time = Math.max(this.flight.time, this.flight.long - 0.5)
  }

  /** 沿著建議路線從洞口倒著飛回發球點。`route`：鏡頭自己的路線（建議路線會穿過柱子的時候用），也是從發球點到洞口 */
  fly(guide: Vector3[], ball: Vector3, secs: number, route: Vector3[] = []) {
    this.jump(ball)
    // 載入得慢，快開打了才看到這一洞：直接站在球後面
    if (secs < 0.8) return this.stop()
    const all = [...guide]
    const line: Vector3[] = []
    // 重新取樣成一公尺一點，順便抹平高低
    for (let i = 0; i + 1 < all.length; i++) {
      const n = Math.max(1, Math.round(all[i].distanceTo(all[i + 1])))
      for (let k = 0; k < n; k++) line.push(all[i].clone().lerp(all[i + 1], k / n))
    }
    line.push(all[all.length - 1].clone())
    const smooth = (a: Vector3[], w: number) =>
      a.map((_, i) => {
        const sum = new Vector3()
        let c = 0
        for (let k = Math.max(0, i - w); k <= Math.min(a.length - 1, i + w); k++, c++) sum.add(a[k])
        return sum.divideScalar(c)
      })
    const soft = smooth(line, 3)
    const path: Vector3[] = []
    const look: Vector3[] = []
    for (let i = soft.length - 1; i >= 0; i--) {
      const ahead = soft[Math.min(soft.length - 1, i + 3)]
      const back = soft[Math.max(0, i - 3)]
      const way = ahead.clone().sub(back).setY(0)
      if (way.lengthSq() < 1e-6) way.set(0, 0, -1)
      way.normalize()
      path.push(soft[i].clone().addScaledVector(way, -4.6).add(new Vector3(0, 3.6, 0)))
      look.push(soft[i].clone().addScaledVector(way, 1.2))
    }
    if (route.length > 1) {
      const own = new CatmullRomCurve3([...route].reverse()).getSpacedPoints(path.length - 1)
      path.splice(0, path.length, ...own)
    }
    this.flight = { path: smooth(path, 2), look: smooth(look, 2), time: 0, long: secs }
  }

  stop() {
    this.flight = null
  }

  /** 俯角；抬頭看煙火的時候放低 */
  private get tilt(): number {
    return lerp(this.pitch, Math.min(this.pitch, SKY.low), smootherstep(this.sky, 0, 1))
  }

  /** 照現在的角度和距離，鏡頭應該在哪、看哪 */
  private pose(focus: Vector3, dist: number, at: Vector3, to: Vector3) {
    const c = Math.cos(this.tilt)
    at.set(focus.x + Math.sin(this.yaw) * c * dist, focus.y + 0.22 + Math.sin(this.tilt) * dist, focus.z + Math.cos(this.yaw) * c * dist)
    to.set(focus.x, focus.y + 0.16 + dist * 0.085, focus.z)
  }

  /**
   * 鏡頭底下的地面比球腳下（`floor`）高多少。從球一步一步走過去，走得上去的坡才跟著墊高：
   * 矮牆和牆的側面太陡，不算，看得穿，鏡頭可以待在裡面；懸空的地方也不算。
   * `top`：球的高度；`walled`：跟球中間隔著牆
   */
  private ground(blocked: Blocked, floor: number, top: number, walled: boolean): number {
    const { focus, at } = this
    const a = new Vector3()
    const b = new Vector3()
    /** `k`：從球到鏡頭走了幾成。從 `up` 往下找 `long` 公尺，那裡的地面多高 */
    const find = (k: number, up: number, long: number): number | null => {
      a.lerpVectors(focus, at, k).setY(up)
      const hit = blocked(a, b.copy(a).setY(up - long))
      return hit < 1 ? up - hit * long : null
    }
    const far = Math.hypot(at.x - focus.x, at.z - focus.z)
    const n = Math.ceil(far / STEP)
    let y = find(0, top, 1.5) ?? floor
    let high = 0
    for (let i = 1; i <= n; i++) {
      const land = find(i / n, y + CLIMB, 1 + CLIMB)
      // 突然矮一截、頭上又有東西：走進矮牆裡面了，不算，照牆前面的高度
      if ((land === null || land < y - STEP) && find(i / n, y + LID, LID - CLIMB) !== null) continue
      if (land !== null) y = land
      high = Math.min(high + STEP * 0.6, land === null ? 0 : y - floor)
    }
    this.slope = Math.max(0, high)
    // 牆外的土坡、平台走不上去，但鏡頭會跑到它裡面：待在它上面。矮牆只有窄窄一條，再往後半公尺就沒有了，不算
    if (walled) high = Math.max(high, Math.min(...[1, 1 + 0.5 / Math.max(far, 0.5)].map((k) => (find(k, floor + BANK, BANK) ?? floor) - floor)))
    return Math.max(0, high)
  }

  /**
   * 貼著地板時，鏡頭可能正好停在矮牆裡面或緊貼在牆的背後，畫面下緣會看到牆的內部：
   * 讓到牆的前面，牆太靠近球就再往後退。`room`：鏡頭本來要停在多遠；回傳讓開之後的
   */
  private clear(blocked: Blocked, floor: number, room: number): number {
    const c = Math.cos(this.tilt)
    const out = new Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw))
    const at = new Vector3()
    const to = new Vector3()
    for (const r of [room, room - 0.3 / c]) {
      this.pose(this.focus, r, at, to)
      at.y = Math.max(at.y, floor + this.slope + LOW)
      // 頭上沒有東西就不在牆裡；前後有一邊是空的，就是在屋簷或橋底下
      if (blocked(to.copy(at).setY(at.y + LID), at) >= 1) continue
      const front = blocked(at, to.copy(at).addScaledVector(out, -THICK)) * THICK
      const back = blocked(at, to.copy(at).addScaledVector(out, THICK)) * THICK
      if (front >= THICK || back >= THICK) continue
      const near = r - (front + 0.15) / c
      return near > this.dist * 0.6 ? near : r + (back + 0.3) / c
    }
    return room
  }

  /**
   * `target`：跟著誰；`blocked(a, b)`：從 a 看到 b 被擋在幾成的地方（沒擋到大於 1）；
   * `charge`：正在蓄多大的力；`loose`：跟得很鬆（球在地底下，跟的是它上面的地面）；`back`：退遠幾倍；
   * `rises`：重力反過來，球往天花板掉
   */
  update(camera: PerspectiveCamera, target: Vector3, dt: number, charge: number, blocked: Blocked, { loose = false, back = 1, rises = false } = {}) {
    // 跟著球：水平緊、上下鬆，球彈跳時畫面才不會跟著抖
    const k = 1 - Math.exp(-dt * (loose ? 5 : 16))
    const ky = 1 - Math.exp(-dt * (loose ? 3 : 9))
    if (this.focus.distanceToSquared(target) > 900) this.jump(target)
    const was = this.focus.clone()
    this.focus.set(lerp(was.x, target.x, k), lerp(was.y, target.y, ky), lerp(was.z, target.z, k))
    this.pull += (charge - this.pull) * (1 - Math.exp(-dt * 10))
    this.kick *= Math.exp(-dt * 5)

    // 一開始慢慢翻：球往上（往下）掉了一段，鏡頭才到另一邊
    const goal = rises ? 1 : 0
    const push = (this.turn + BELOW.pace * (this.flip - goal)) * dt
    const calm = Math.exp(-BELOW.pace * dt)
    this.flip = goal + (this.flip - goal + push) * calm
    this.turn = (this.turn - BELOW.pace * push) * calm
    const seen = smootherstep(this.sky, 0, 1)
    this.sky = clamp(this.sky + (this.awe.on ? dt / SKY.rise : -dt / SKY.fall), 0, 1)
    const lift = smootherstep(this.sky, 0, 1)
    if (this.awe.yaw !== null && lift > seen) {
      const d = this.awe.yaw - this.yaw
      this.yaw += (Math.atan2(Math.sin(d), Math.cos(d)) * (lift - seen)) / (1 - seen)
    }
    // 翻過來的時候天花板就在球和鏡頭中間，不能當成牆
    const real = blocked
    if (this.below) blocked = CLEAR
    this.back += (back - this.back) * (1 - Math.exp(-dt * 2.6))
    const want = this.dist * (1 + this.pull * 0.1) * this.back
    const floor = this.focus.y - RADIUS
    this.pose(this.focus, want, this.at, this.to)
    // 牆在中間：慢慢往前靠一點，讓開之後再慢慢退回去。要靠得太近就不靠了，留在原位隔著牆看。
    // 矮牆不算：鏡頭貼著地板也當作在它上面，轉視角才不會忽近忽遠
    const eye = new Vector3(this.focus.x, this.focus.y + 0.55, this.focus.z)
    const over = this.at.clone()
    over.y = Math.max(over.y, floor + 0.55)
    const hit = blocked(eye, over)
    let room = hit < 1 ? want * hit * 0.92 : want
    this.through = room < want * (this.through ? SQUEEZE.out : SQUEEZE.in)
    if (this.through) room = want
    room = this.clear(blocked, floor, room)
    this.near += (room - this.near) * (1 - Math.exp(-dt * 3.5))
    this.pose(this.focus, this.near, this.at, this.to)
    // 壓到最低就貼著地板；再往下壓，鏡頭留在地板上、往上看
    const under = floor + LOW - this.at.y
    if (under > 0) {
      this.at.y += under
      this.to.y += under
    }
    // 從球往鏡頭看，擋著的牆離球多遠
    const wall = blocked(this.focus, over.copy(this.at).setY(Math.min(this.at.y, floor + 0.55)))
    this.wall = wall < 1 ? this.near * wall : 99
    // 後面是上坡：跟著墊高，不要鑽到地底下。原地轉視角時慢慢升降，球滾得越快跟得越緊
    const run = Math.hypot(this.focus.x - was.x, this.focus.z - was.z)
    const rise = (this.ground(blocked, floor, target.y, wall < 1) - this.rise) * (1 - Math.exp(-dt * 12 - run * 4))
    this.rise += clamp(rise, -dt * 2 - run, dt * 2.6 + run)
    this.at.y = Math.max(this.at.y, floor + this.rise + LOW)
    if (this.flip > 0.001) {
      const k = smoothstep(this.flip, 0, 1)
      this.at.y = lerp(this.at.y, this.focus.y - 0.22 - Math.max(BELOW.least, Math.sin(this.pitch) * BELOW.tilt) * this.near, k)
      this.to.y = lerp(this.to.y, this.focus.y - 0.1, k)
      // 翻上翻下的途中也待在天花板底下，不要穿到屋頂上面
      const low = this.at.clone().setY(this.focus.y + 0.1 - k)
      const high = this.at.clone().setY(this.at.y + 0.3)
      const lid = high.y > low.y ? real(low, high) : 2
      if (lid < 1) this.at.y = Math.max(low.y, lerp(low.y, high.y, lid) - 0.3)
    }
    if (lift > 0) {
      const far = Math.hypot(this.to.x - this.at.x, this.to.z - this.at.z)
      this.to.y = lerp(this.to.y, this.at.y + far * Math.tan(SKY.up + (this.awe.from - this.pitch) * 0.6), lift)
    }
    const shut = blocked(this.focus, this.at) < 1 ? 1 : 0
    this.hidden += (shut - this.hidden) * (1 - Math.exp(-dt * (shut ? 14 : 4)))

    let fov = FOV - this.pull * 5 + Math.min(9, this.kick * 0.7)
    const f = this.flight
    if (f) {
      f.time += dt
      const t = clamp(f.time / f.long, 0, 1)
      // 最後半秒從飛行滑進打球的位置
      const along = smootherstep(t, 0, 0.92) * (f.path.length - 1)
      const i = Math.min(f.path.length - 2, Math.floor(along))
      const p = f.path[i].clone().lerp(f.path[i + 1], along - i)
      const q = f.look[i].clone().lerp(f.look[i + 1], along - i)
      const mix = smootherstep(t, 0.72, 1)
      this.at.lerpVectors(p, this.at.clone(), mix)
      this.to.lerpVectors(q, this.to.clone(), mix)
      fov = lerp(64, fov, mix)
      if (t >= 1) this.flight = null
    }
    camera.position.copy(this.at)
    camera.lookAt(this.to)
    // 直的螢幕：左右至少看得到這麼寬
    const wide = 2 * Math.atan(Math.tan((46 * Math.PI) / 360) / Math.max(camera.aspect, 0.1)) * (180 / Math.PI)
    const next = Math.max(fov, Math.min(82, wide))
    if (Math.abs(next - camera.fov) > 0.01) {
      camera.fov = next
      camera.updateProjectionMatrix()
    }
    camera.updateMatrixWorld()
  }

  /** 大廳的背景：從 `from` 看 `to`，慢慢繞一點、靠近一點（`t` 是 0～1）。`aside`：左邊的選單佔畫面幾成，主角要往右讓 */
  gaze(camera: PerspectiveCamera, [from, to, fov]: Shot, t: number, aside: number) {
    this.to.set(...to)
    this.at.set(...from).sub(this.to).applyAxisAngle(UP, (t - 0.5) * 0.14).multiplyScalar(1.03 - 0.06 * t).add(this.to)
    camera.position.copy(this.at)
    camera.lookAt(this.to)
    if (camera.fov !== fov) {
      camera.fov = fov
      camera.updateProjectionMatrix()
    }
    camera.rotateY(Math.atan(Math.tan((fov * Math.PI) / 360) * camera.aspect * aside))
    camera.updateMatrixWorld()
  }
}
