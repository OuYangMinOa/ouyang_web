import type { Party } from '../shared/useParty'
import type { GolfParty } from './types'

export type GParty = Party<GolfParty>

/** 這個座位的人叫什麼；自己就是「你」 */
export function seatName(party: GParty, seat: number): string {
  if (seat === party.seat) return '你'
  return party.playerAt(seat)?.name ?? `玩家 ${seat + 1}`
}
