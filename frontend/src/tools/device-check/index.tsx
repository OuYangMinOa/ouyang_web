import { useState, type ComponentType } from 'react'
import { Chips } from '../kit/ui'
import { Keyboard, Level, Mic, Mouse, Pixels, Refresh, Speakers, Touch, Wipe } from './tests'
import './device-check.css'

const TESTS: { id: string; icon: string; name: string; view: ComponentType }[] = [
  { id: 'pixels', icon: '🟥', name: '螢幕壞點', view: Pixels },
  { id: 'touch', icon: '👆', name: '觸控死角', view: Touch },
  { id: 'refresh', icon: '🎞️', name: '更新率', view: Refresh },
  { id: 'speakers', icon: '🔊', name: '喇叭', view: Speakers },
  { id: 'mic', icon: '🎙️', name: '麥克風', view: Mic },
  { id: 'keyboard', icon: '⌨️', name: '鍵盤', view: Keyboard },
  { id: 'mouse', icon: '🖱️', name: '滑鼠連點', view: Mouse },
  { id: 'level', icon: '📐', name: '水平儀', view: Level },
  { id: 'wipe', icon: '🧽', name: '擦螢幕模式', view: Wipe },
]

export default function DeviceCheck() {
  const [id, setId] = useState('pixels')
  const test = TESTS.find((t) => t.id === id)!
  const View = test.view
  return (
    <div className="kit">
      <Chips label="檢查什麼" value={id} options={TESTS.map((t) => ({ value: t.id, label: `${t.icon} ${t.name}` }))} onPick={setId} />
      <section className="card dc-room">
        <h2>
          {test.icon} {test.name}
        </h2>
        <View key={id} />
      </section>
      <p className="muted kit-notes">買二手手機或電腦時，當面打開這一頁，每一項按一遍。全部在瀏覽器裡跑，不用裝任何東西。</p>
    </div>
  )
}
