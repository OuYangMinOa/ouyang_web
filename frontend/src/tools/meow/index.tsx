import { useState } from 'react'
import { Chips, CopyButton } from '../kit/ui'
import { chant, speak, tongueOf, TONGUES, understand } from './speak'
import './meow.css'

export default function Meow() {
  const [id, setId] = useState(TONGUES[0].id)
  const [text, setText] = useState(TONGUES[0].sample)
  const [playing, setPlaying] = useState(false)
  const tongue = TONGUES.find((t) => t.id === id)!
  // 貼進來的是動物話就翻成人話，不用切換方向
  const heard = tongueOf(text)
  const answer = heard ? understand(text) : null
  const spoken = heard ? text : text.trim() ? speak(text, tongue) : ''
  const speaker = heard ?? tongue

  return (
    <div className="kit">
      <Chips
        label="哪一國話"
        value={speaker.id}
        options={TONGUES.map((t) => ({ value: t.id, label: `${t.icon} ${t.name}` }))}
        onPick={(v) => {
          const next = TONGUES.find((t) => t.id === v)!
          // 還沒自己改過範例的話，範例跟著換
          if (heard || TONGUES.some((t) => t.sample === text)) setText(next.sample)
          setId(v)
        }}
      />
      <label>
        人話或動物話，貼哪一種都可以
        <textarea rows={3} maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {spoken && (
        <section className="card meow-say">
          <span className={playing ? 'meow-face talking' : 'meow-face'} aria-hidden="true">
            {speaker.icon}
          </span>
          <div className="meow-bubble">
            {answer ? (
              'error' in answer ? (
                <p>{answer.error}</p>
              ) : (
                <>
                  <small>牠說的是</small>
                  <p>{answer.text}</p>
                </>
              )
            ) : (
              <p className="meow-calls">{spoken}</p>
            )}
          </div>
          <div className="kit-actions">
            <CopyButton text={answer && !('error' in answer) ? answer.text : spoken} className="" />
            <button
              type="button"
              className="secondary"
              disabled={playing}
              onClick={() => {
                setPlaying(true)
                setTimeout(() => setPlaying(false), chant(spoken, speaker) * 1000)
              }}
            >
              🔊 念出來
            </button>
            {!answer && (
              <button type="button" className="secondary" onClick={() => setText(spoken)}>
                翻回來看看
              </button>
            )}
          </div>
        </section>
      )}
      <p className="muted kit-notes">
        把{speaker.name}傳給朋友，叫對方貼到這一頁就看得懂。這只是好玩的暗號，不是真的加密：任何人都能翻回來，請不要拿來傳密碼。叫聲太長的話，只念前面 16 聲。
      </p>
    </div>
  )
}
