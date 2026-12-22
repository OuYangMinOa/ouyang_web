import { useState } from 'react'
import { freshRng } from '../kit/random'
import { Check, CopyButton } from '../kit/ui'
import { cook, TASTES, VERDICTS } from './kitchen'
import './dark-cuisine.css'

export default function DarkCuisine() {
  const [dish, setDish] = useState(() => cook(freshRng()))
  const [keep, setKeep] = useState([false, false, false])
  const [turn, setTurn] = useState(0)
  const verdict = VERDICTS.find(([n]) => dish.risk < n)![1]

  return (
    <div className="kit">
      <article className="card dark-dish" key={turn}>
        <div className="dark-plate" aria-hidden="true">
          {dish.items.map((i) => (
            <span key={i.name}>{i.icon}</span>
          ))}
        </div>
        <h2>{dish.name}</h2>
        <p className="dark-notes">
          前味是{dish.items[0].taste}，中段帶出{dish.items[1].taste}，最後以{dish.items[2].taste}收尾。
        </p>
        <div className="dark-meter">
          <span>危險指數</span>
          <span className="dark-bar">
            <span style={{ width: `${dish.risk}%` }} />
          </span>
          <strong>{dish.risk}</strong>
        </div>
        <p>{verdict}</p>
        <div className="dark-columns">
          <section>
            <h3>作法</h3>
            <ol>
              {dish.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </section>
          <section>
            <h3>味道</h3>
            <ul className="dark-tastes">
              {TASTES.map((t, i) => (
                <li key={t}>
                  <span>{t}</span>
                  <span className="dark-bar">
                    <span style={{ width: `${dish.taste[i] * 10}%` }} />
                  </span>
                </li>
              ))}
            </ul>
            <p>建議搭配：{dish.pairing}</p>
            <p className="dark-review">試吃心得：{dish.review}</p>
          </section>
        </div>
      </article>

      <fieldset className="dark-keep">
        <legend>下一道菜要留著哪些材料</legend>
        {dish.items.map((item, i) => (
          <Check key={i} checked={keep[i]} onChange={(on) => setKeep(keep.map((k, n) => (n === i ? on : k)))}>
            {item.icon} {item.name}
          </Check>
        ))}
      </fieldset>
      <div className="kit-actions">
        <button
          type="button"
          onClick={() => {
            const [main, partner, sauce] = dish.items.map((x, i) => (keep[i] ? x : undefined))
            setDish(cook(freshRng(), { main, partner, sauce }))
            setTurn(turn + 1)
          }}
        >
          再開發一道
        </button>
        <CopyButton text={() => `【${dish.name}】${dish.icons}\n${dish.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n危險指數 ${dish.risk}／100：${verdict}\n試吃心得：${dish.review}`} label="把食譜傳給朋友" />
      </div>
      <p className="muted kit-notes">材料都是正常的食物，但是正常不代表可以放在一起。真的要做的話，請先確認有沒有人過敏，並且自己吃完，不要浪費。</p>
    </div>
  )
}
