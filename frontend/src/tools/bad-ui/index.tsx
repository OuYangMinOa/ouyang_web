import { useState, type ComponentType } from 'react'
import { tone } from '../kit/audio'
import { load, save } from '../kit/store'
import { Chips, CopyButton } from '../kit/ui'
import { Birthday, Cannon, Captcha, Phone, ShowerKnob, Unsubscribe, type ExhibitProps } from './exhibits'
import './bad-ui.css'

type Exhibit = { id: string; icon: string; name: string; idea: string; view: ComponentType<ExhibitProps> }
const EXHIBITS: Exhibit[] = [
  { id: 'cannon', icon: '💣', name: '音量大砲', idea: '設計師表示：拉桿太無聊了，使用者需要一點參與感。', view: Cannon },
  { id: 'phone', icon: '📞', name: '電話號碼拉桿', idea: '設計師表示：打字容易打錯，用拉的就不會打錯字了。', view: Phone },
  { id: 'birthday', icon: '🎂', name: '生日選單', idea: '設計師表示：照筆畫排序，是對中文字的尊重。', view: Birthday },
  { id: 'unsubscribe', icon: '📮', name: '取消訂閱', idea: '設計師表示：我們沒有不讓您不取消。', view: Unsubscribe },
  { id: 'captcha', icon: '🤖', name: '我不是機器人', idea: '設計師表示：這題機器人答得比人好，正在檢討。', view: Captcha },
  { id: 'shower', icon: '🚿', name: '飯店的蓮蓬頭', idea: '設計師表示：差一公釐就差十度，才能展現手感。', view: ShowerKnob },
]
const KEY = 'tools:bad-ui:times'
const isTimes = (v: unknown): v is Record<string, number> => typeof v === 'object' && v !== null && Object.values(v).every((n) => typeof n === 'number')
const now = () => performance.now()

export default function BadUi() {
  const [times, setTimes] = useState<Record<string, number>>(() => load(KEY, {}, isTimes))
  const [id, setId] = useState(EXHIBITS[0].id)
  const [round, setRound] = useState(0)
  const [start, setStart] = useState(now)
  const [last, setLast] = useState<number | null>(null)
  const it = EXHIBITS.find((e) => e.id === id)!
  const View = it.view
  const done = EXHIBITS.filter((e) => times[e.id] !== undefined)
  const total = Math.round(done.reduce((a, e) => a + times[e.id], 0))

  const enter = (next: string) => {
    setId(next)
    setRound(round + 1)
    setStart(now())
    setLast(null)
  }
  const finish = () => {
    const seconds = Math.max(1, Math.round((now() - start) / 1000))
    setLast(seconds)
    const best = { ...times, [id]: Math.min(times[id] ?? Infinity, seconds) }
    setTimes(best)
    save(KEY, best)
    ;[523, 659, 784, 1047].forEach((freq, i) => tone({ freq, at: i * 0.09, release: 0.35, volume: 0.14, type: 'triangle' }))
  }
  const following = EXHIBITS[(EXHIBITS.indexOf(it) + 1) % EXHIBITS.length]

  return (
    <div className="kit">
      <Chips label="展品" value={id} options={EXHIBITS.map((e) => ({ value: e.id, label: `${e.icon} ${e.name}${times[e.id] !== undefined ? ' ✓' : ''}` }))} onPick={enter} />
      <section className="card bui-room">
        <h2>
          {it.icon} {it.name}
        </h2>
        <p className="muted">{it.idea}</p>
        {last === null ? (
          <View key={`${id}${round}`} onDone={finish} />
        ) : (
          <div className="bui-win" role="status">
            <strong>居然完成了！</strong>
            <p>你在這個介面上花了 {last} 秒，這段時間原本可以拿來呼吸。</p>
            <div className="kit-actions">
              <button type="button" onClick={() => enter(following.id)}>
                下一件展品：{following.name}
              </button>
              <button type="button" className="secondary" onClick={() => enter(id)}>
                再受苦一次
              </button>
            </div>
          </div>
        )}
      </section>
      <div className="kit-actions">
        <span>
          參觀進度 {done.length}／{EXHIBITS.length}
          {total > 0 && `，最快的紀錄加起來 ${total} 秒`}
        </span>
        {done.length === EXHIBITS.length && <CopyButton label="複製參觀證明" text={`我逛完了爛介面博物館的 ${EXHIBITS.length} 件展品，總共浪費 ${total} 秒，覺得人生的按鈕都變得很善良。`} />}
      </div>
    </div>
  )
}
