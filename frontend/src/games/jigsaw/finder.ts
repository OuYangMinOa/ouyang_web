/** 滑鼠底下是哪一片：由上往下一組一組找，照拼片真正的形狀算，凸耳也點得到。 */

import type { Cut } from './cut'
import type { Table } from './table'

export class Finder {
  private readonly cut: Cut
  private readonly shapes = new Map<number, number[]>()

  constructor(cut: Cut) {
    this.cut = cut
  }

  /** 桌面上的一點（片）；沒有就是 -1 */
  at(table: Table, x: number, y: number): number {
    const { board } = table
    for (const group of table.fromTop()) {
      const [gx, gy] = table.shown(group.first)
      const [lx, ly] = [x - gx, y - gy]
      if (lx < group.c0 - 0.35 || ly < group.r0 - 0.35 || lx > group.c1 + 1.35 || ly > group.r1 + 1.35) continue
      const [c, r] = [Math.floor(lx), Math.floor(ly)]
      // 隔壁片的凸耳可能伸到這一格
      for (const [dc, dr] of [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const [cc, rr] = [c + dc, r + dr]
        if (cc < 0 || rr < 0 || cc >= board.cols || rr >= board.rows) continue
        const piece = rr * board.cols + cc
        if (board.of[piece] === group && this.inside(piece, lx, ly)) return piece
      }
    }
    return -1
  }

  /** 手指比較粗：剛好沒點到的話，看看周圍 `slack` 片以內有沒有 */
  near(table: Table, x: number, y: number, slackX: number, slackY: number): number {
    const exact = this.at(table, x, y)
    if (exact >= 0 || slackX <= 0) return exact
    for (const ring of [0.5, 1]) {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2
        const found = this.at(table, x + Math.cos(a) * slackX * ring, y + Math.sin(a) * slackY * ring)
        if (found >= 0) return found
      }
    }
    return -1
  }

  private inside(piece: number, x: number, y: number): boolean {
    let points = this.shapes.get(piece)
    if (!points) {
      points = this.cut.outline(piece, Math.round(14 * this.cut.bends)).points
      this.shapes.set(piece, points)
    }
    let odd = false
    for (let i = 0, j = points.length - 2; i < points.length; j = i, i += 2) {
      const [ax, ay, bx, by] = [points[i], points[i + 1], points[j], points[j + 1]]
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) odd = !odd
    }
    return odd
  }
}
