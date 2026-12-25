// 鏡頭：繞著球轉、跟著球走、不穿牆；開場從洞口飛回發球點；大廳的背景輪流看幾個好看的角度。
import { CatmullRomCurve3, MathUtils, Vector3, type PerspectiveCamera } from 'three'
import type { Shot } from './moods'

const { clamp, lerp, smootherstep } = MathUtils
const UP = new Vector3(0, 1, 0)

export const ZOOM = { min: 1.7, max: 9, start: 3.6 }
const PITCH = { min: 0.06, max: 1.35 }
/** 球躲在台階、石邊後面時，最多多抬高幾弧度 */
const LIFT = 1.1
/** 離球這麼近的東西擋住才要抬高（再遠的會自己打洞，見 `look.ts`） */
const SEEN = 2.1
const FOV = 58

export class Rig {
  yaw = 0
  pitch = 0.36
  dist = ZOOM.start
  /** 鏡頭真的停在多遠（被擋住時比 `dist` 近） */
  private near = ZOOM.start
  private focus = new Vector3()
  private vel = new Vector3()
  private kick = 0
  private pull = 0
  /** 退遠幾倍（跟著火箭的時候） */
  private back = 1
  /** 為了看到球，現在多抬高了幾弧度 */
  private lift = 0
  /** 高牆就貼在球後面，抬高也看不到：鏡頭留在牆外，隔著牆看 */
  private through = false
  /** 隔著牆看的程度（0～1），給 `look.ts` 開窗用 */
  wall = 0
  /** 開場飛行：0～1，1 是到了 */
  private flight: { path: Vector3[]; look: Vector3[]; time: number; long: number } | null = null
  readonly at = new Vector3()
  readonly to = new Vector3()

  look(dx: number, dy: number) {
    this.yaw -= dx
    this.pitch = clamp(this.pitch + dy, PITCH.min, PITCH.max)
  }

  zoom(k: number) {
    this.dist = clamp(this.dist * k, ZOOM.min, ZOOM.max)
  }

  /** 馬上移到這裡，不要從別的地方滑過來 */
  jump(at: Vector3) {
    this.focus.copy(at)
    this.vel.set(0, 0, 0)
    this.near = this.dist
    this.lift = 0
  }

  /** 打出去的那一下 */
  punch(force: number) {
    this.kick = force
  }

  get flying() {
    return this.flight !== null
  }

  skip() {
    if (this.flight) this.flight.time = Math.max(this.flight.time, this.flight.long - 0.5)
  }

  /** 沿著建議路線從洞口倒著飛回發球點。`route`：鏡頭自己的路線（建議路線會穿過柱子的時候用），也是從發球點到洞口 */
  fly(guide: Vector3[], ball: Vector3, secs: number, route: Vector3[] = []) {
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
    this.jump(ball)
  }

  stop() {
    this.flight = null
  }

  /** 照現在的角度和距離，鏡頭應該在哪、看哪 */
  private pose(focus: Vector3, dist: number, at: Vector3, to: Vector3) {
    const pitch = Math.min(PITCH.max, this.pitch + this.lift)
    const c = Math.cos(pitch)
    at.set(focus.x + Math.sin(this.yaw) * c * dist, focus.y + 0.22 + Math.sin(pitch) * dist, focus.z + Math.cos(this.yaw) * c * dist)
    to.set(focus.x, focus.y + 0.16 + dist * 0.085, focus.z)
  }

  /** 從球往鏡頭的方向看，旁邊的台階、石邊擋住了要抬高多少才看得到；怎麼抬都看不到（在洞穴裡）就不抬 */
  private climb(ball: Vector3, blocked: (a: Vector3, b: Vector3) => number): number {
    const from = ball.clone().add(new Vector3(0, -0.02, 0))
    const out = new Vector3()
    for (let up = 0; up <= LIFT; up += 0.1) {
      const pitch = Math.min(PITCH.max, this.pitch + up)
      const c = Math.cos(pitch) * SEEN
      out.set(from.x + Math.sin(this.yaw) * c, from.y + Math.sin(pitch) * SEEN, from.z + Math.cos(this.yaw) * c)
      if (blocked(from, out) > 1) return up && up + 0.06
    }
    return 0
  }

  /**
   * `target`：跟著誰；`blocked(a, b)`：從 a 看到 b 被擋在幾成的地方（沒擋到大於 1）；
   * `charge`：正在蓄多大的力；`loose`：跟得很鬆（球在地底下，跟的是它上面的地面）；`back`：退遠幾倍；
   * `peek`：球慢下來了，躲在東西後面就抬高鏡頭
   */
  update(camera: PerspectiveCamera, target: Vector3, dt: number, charge: number, blocked: (a: Vector3, b: Vector3) => number, loose = false, back = 1, peek = false) {
    // 跟著球：水平緊、上下鬆，球彈跳時畫面才不會跟著抖
    const k = 1 - Math.exp(-dt * (loose ? 5 : 16))
    const ky = 1 - Math.exp(-dt * (loose ? 3 : 9))
    if (this.focus.distanceToSquared(target) > 900) this.jump(target)
    this.focus.set(lerp(this.focus.x, target.x, k), lerp(this.focus.y, target.y, ky), lerp(this.focus.z, target.z, k))
    this.pull += (charge - this.pull) * (1 - Math.exp(-dt * 10))
    this.kick *= Math.exp(-dt * 5)

    this.back += (back - this.back) * (1 - Math.exp(-dt * 2.6))
    const want = this.dist * (1 + this.pull * 0.1) * this.back
    const rise = peek ? this.climb(target, blocked) : 0
    this.lift += (rise - this.lift) * (1 - Math.exp(-dt * (rise > this.lift ? 6 : 2.5)))
    this.pose(this.focus, want, this.at, this.to)
    // 牆在中間：往前靠；讓開之後慢慢退回去。擠到球上面就不靠了，改成隔著牆看
    const eye = new Vector3(this.focus.x, this.focus.y + 0.55, this.focus.z)
    const hit = blocked(eye, this.at)
    let room = hit < 1 ? want * hit * 0.92 : want
    this.through = room < (this.through ? 1.5 : 1.1)
    if (this.through) room = Math.min(want, 3)
    this.wall += (Number(this.through) - this.wall) * (1 - Math.exp(-dt * 9))
    this.near += (room - this.near) * (1 - Math.exp(-dt * (room < this.near ? 22 : 4)))
    this.pose(this.focus, this.near, this.at, this.to)
    // 不要鑽到地底下
    const high = this.at.clone().add(new Vector3(0, 1.6, 0))
    const low = this.at.clone().add(new Vector3(0, -0.22, 0))
    const floor = blocked(high, low)
    if (floor < 1) this.at.y = high.y + (low.y - high.y) * floor + 0.22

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
