import { formatCountdown } from '../../timer/clock'
import { Chips } from '../ui'
import { CHOICES, type Sleep } from './sleep'

/** 選多久之後停，旁邊寫還剩多久 */
export function SleepPicker({ sleep, label }: { sleep: Sleep; label: string }) {
  return (
    <div className="scene-sleep">
      <span>
        {label}
        {sleep.left !== null && <strong>　{sleep.over ? '已經停了' : `還有 ${formatCountdown(sleep.left)}`}</strong>}
      </span>
      <Chips label={label} value={sleep.choice} options={CHOICES} onPick={sleep.pick} />
    </div>
  )
}
