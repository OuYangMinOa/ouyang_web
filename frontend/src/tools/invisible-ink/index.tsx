import { useState } from 'react'
import { Chips, CopyButton, Tabs } from '../kit/ui'
import { clean, hide, inspect, reveal } from './zero'
import './invisible-ink.css'

const TABS = [
  { value: 'write', label: '寫密信', icon: '🖋️' },
  { value: 'read', label: '讀密信', icon: '🔦' },
] as const
type Tab = (typeof TABS)[number]['value']

const COVERS = ['好的，收到。', '今天天氣真好！', '哈哈哈哈', '我先去洗澡', '這是一段很普通的文字，沒什麼好看的。']

export default function InvisibleInk() {
  const [tab, setTab] = useState<Tab>('write')
  return (
    <div className="kit">
      <Tabs label="做什麼" value={tab} options={TABS} onChange={setTab} />
      {tab === 'write' ? <Write /> : <Read />}
    </div>
  )
}

function Write() {
  const [cover, setCover] = useState(COVERS[0])
  const [secret, setSecret] = useState('其實我不想去')
  const [light, setLight] = useState(false)
  const out = secret ? hide(cover, secret) : cover
  const ink = [...out].length - [...cover].length
  return (
    <>
      <label>
        表面上的話
        <input value={cover} maxLength={200} onChange={(e) => setCover(e.target.value)} />
      </label>
      <Chips label="表面上的話範例" value={cover} options={COVERS.map((c) => ({ value: c, label: c.length > 10 ? `${c.slice(0, 9)}…` : c }))} onPick={setCover} />
      <label>
        藏在裡面的話
        <textarea rows={2} maxLength={300} value={secret} onChange={(e) => setSecret(e.target.value)} />
      </label>
      <section className={light ? 'ink-note lit' : 'ink-note'}>
        <p>{cover || '（空白的一句話）'}</p>
        <p className="ink-secret" aria-hidden={!light}>
          {secret}
        </p>
        <button type="button" className="secondary" aria-pressed={light} onClick={() => setLight(!light)}>
          {light ? '關掉紫外線燈' : '🔦 用紫外線燈照'}
        </button>
      </section>
      <div className="kit-actions">
        <CopyButton text={out} label="複製這句話" className="" />
        <span className="muted">
          看起來 {[...cover].length} 個字，其實有 {[...cover].length + ink} 個字
        </span>
      </div>
      <p className="muted kit-notes">
        藏進去的是零寬字元，貼到聊天室、文件、Email 都看不出來，對方要貼回「讀密信」才讀得到。有些平台會自動把這種字元刪掉，先傳給自己試一次比較保險。這是藏起來，不是加密：知道這招的人都讀得到。
      </p>
    </>
  )
}

function Read() {
  const [text, setText] = useState('')
  const secret = reveal(text)
  const found = inspect(text)
  const total = found.reduce((n, f) => n + f.count, 0)
  return (
    <>
      <label>
        把可疑的文字貼在這裡
        <textarea rows={4} maxLength={20000} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <Chips label="範例" options={[{ value: hide('祝你有美好的一天！', '禮物藏在冰箱上面'), label: '祝你有美好的一天！' }, { value: 'pass\u200bword\u00a0123', label: '一組怪怪的密碼' }]} onPick={setText} />
      {secret !== null && (
        <section className="ink-note lit">
          <p>{clean(text)}</p>
          <p className="ink-secret">{secret}</p>
          <CopyButton text={secret} label="複製密信" />
        </section>
      )}
      {text && (
        <section className="card ink-check">
          <h2>{total === 0 ? '很乾淨，沒有隱形字元' : `找到 ${total} 個看不見的字元`}</h2>
          {total > 0 && (
            <>
              <ul>
                {found.map((f) => (
                  <li key={f.code}>
                    {f.name}（{f.code}）× {f.count}
                  </li>
                ))}
              </ul>
              <div className="kit-actions">
                <CopyButton text={() => clean(text)} label="複製清乾淨的版本" />
              </div>
            </>
          )}
        </section>
      )}
      <p className="muted kit-notes">從網頁或通訊軟體複製的密碼、程式碼「明明一樣卻不能用」，常常就是混進了這種字元，貼進來就能清掉。</p>
    </>
  )
}
