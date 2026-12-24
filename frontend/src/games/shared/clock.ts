/**
 * 對時：伺服器的比賽時間 = performance.now() + offset。
 * 一開始照 view 估（會晚一個網路延遲），之後用 ping/pong 修正，只信來回最快的那幾次。
 */
export class ClockSync {
  private offset: number | null = null
  private best = Infinity
  /** 最近一次來回要多久（毫秒） */
  rtt = 0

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
    this.rtt = rtt
    const estimate = clock + rtt / 2 - now
    // 開打時間改了（大家提早準備好）：之前的對時作廢
    if (this.offset !== null && Math.abs(estimate - this.offset) > 1500) this.best = Infinity
    if (rtt <= this.best + 8) {
      this.best = Math.min(this.best, rtt)
      this.offset = this.offset === null || rtt <= this.best ? estimate : this.offset + (estimate - this.offset) * 0.3
    }
  }
}
