import { useEffect, useState } from 'react'
import { freshRng } from '../kit/random'
import { Chips, CopyButton } from '../kit/ui'
import { english, factorText, hail, hanNumber, PI_DIGITS, piDigits, PICKS, romanNumber, scales, soundsLike, STORIES, suzhou, traits } from './facts'
import './number-facts.css'

const MAX_DIGITS = 15
const yearNow = () => new Date().getFullYear()

export default function NumberFacts() {
  const [text, setText] = useState('1729')
  const [pi, setPi] = useState('')
  const digits = text.replace(/\D/g, '').slice(0, MAX_DIGITS)
  const n = digits ? Number(digits) : null

  // 三萬位要算一下，等畫面出來再算
  useEffect(() => {
    let gone = false
    const timer = setTimeout(() => void piDigits().then((all) => !gone && setPi(all)), 300)
    return () => {
      gone = true
      clearTimeout(timer)
    }
  }, [])

  const random = () => {
    const rng = freshRng()
    setText(String(rng.chance(0.4) ? rng.pick(PICKS) : rng.int(10 ** (1 + rng.int(6)))))
  }

  return (
    <div className="kit">
      <label>
        輸入一個數字
        <input className="num-input" inputMode="numeric" autoComplete="off" value={text} maxLength={24} placeholder="生日、車牌、體重都可以" onChange={(e) => setText(e.target.value.replace(/[^\d,\s]/g, ''))} />
      </label>
      <Chips label="有名的數字" value={String(n)} options={[42, 520, 1729, 6174, 142857, 5201314].map((v) => ({ value: String(v), label: v.toLocaleString() }))} onPick={setText} />
      <button type="button" className="secondary" onClick={random}>
        🎲 隨便一個數字
      </button>
      {n === null ? <p className="muted">每個數字都有一點故事。</p> : <Facts key={digits} n={n} digits={digits} pi={pi} />}
    </div>
  )
}

function Facts({ n, digits, pi }: { n: number; digits: string; pi: string }) {
  const story = STORIES[n]
  const sounds = soundsLike(digits)
  const list = traits(n)
  const ice = n > 0 ? hail(n) : null
  const at = pi ? pi.indexOf(digits) : -1
  const [thisYear] = useState(yearNow)
  const formal = `新臺幣${hanNumber(n, true)}元整`
  const roman = romanNumber(n)
  const forms: [string, string][] = [
    ['支票大寫', formal],
    ['國字', hanNumber(n)],
    ['英文', english(n)],
    ['蘇州碼子', suzhou(n)],
    ...(roman ? ([['羅馬數字', roman]] as [string, string][]) : []),
    ['二進位', n.toString(2)],
    ['十六進位', n.toString(16).toUpperCase()],
  ]
  return (
    <>
      <p className="kit-hero num-hero">{n.toLocaleString()}</p>
      {story && <p className="card num-story">{story}</p>}

      <div className="kit-split even">
        <section>
          <h2>個性</h2>
          <ul className="num-traits">
            {list.map((t) => (
              <li key={t.name}>
                <strong>{t.name}</strong> {t.why}
              </li>
            ))}
            {n > 1 && list.every((t) => t.name !== '質數') && (
              <li>
                <strong>拆開</strong> {factorText(n)}
              </li>
            )}
            {n === 0 && (
              <li>
                <strong>零</strong> 什麼都沒有，也是一種個性
              </li>
            )}
          </ul>
        </section>
        <section>
          <h2>在別的地方</h2>
          <ul className="num-traits">
            {sounds.length > 0 && (
              <li>
                <strong>念起來像</strong> {sounds.map((s) => (s.part === digits ? s.mean : `${s.part} ${s.mean}`)).join('、')}
              </li>
            )}
            {n >= 1 && n <= 150 && (
              <li>
                <strong>民國 {n} 年</strong> 是西元 {n + 1911} 年
              </li>
            )}
            {n >= 1912 && n <= 2100 && (
              <li>
                <strong>西元 {n} 年</strong> 是民國 {n - 1911} 年，{n <= thisYear ? `那年出生的人今年 ${thisYear - n} 歲` : `還有 ${n - thisYear} 年`}
              </li>
            )}
            <li>
              <strong>在圓周率裡</strong>{' '}
              {!pi ? '尋找中…' : at >= 0 ? `從小數點後第 ${(at + 1).toLocaleString()} 位開始出現` : `前 ${PI_DIGITS.toLocaleString()} 位都沒有，它藏得比較後面`}
              {pi && at >= 0 && (
                <span className="num-pi">
                  …{pi.slice(Math.max(0, at - 8), at)}
                  <b>{digits}</b>
                  {pi.slice(at + digits.length, at + digits.length + 8)}…
                </span>
              )}
            </li>
            {ice && n > 1 && (
              <li>
                <strong>下冰雹</strong> 偶數除以 2、奇數乘 3 加 1，要 {ice.steps} 步才會掉到 1，最高飛到 {ice.peak.toLocaleString()}
              </li>
            )}
            {scales(n).map((s) => (
              <li key={s.icon}>
                {s.icon} {s.text}
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section>
        <h2>各種寫法</h2>
        <dl className="num-forms">
          {forms.map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{value}</dd>
              <CopyButton text={value} />
            </div>
          ))}
        </dl>
      </section>
      <p className="muted kit-notes">
        支票大寫可以直接照抄。蘇州碼子是老一輩菜市場和中藥行標價用的數字，現在港澳的茶餐廳還看得到。「冰雹」是考拉茲猜想：試過的數字最後都會變成 1，但是到現在還沒有人能證明。
      </p>
    </>
  )
}
