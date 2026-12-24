import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { fitBox } from '../shared/fit'
import { Countdown } from '../shared/Party'
import { PartyGame, PartyOptions, Ranks } from '../shared/PartyGame'
import { useSfx, type Synth } from '../shared/sfx'
import { Segmented, SfxButton, StatusLine } from '../shared/ui'
import { useParty, type Party } from '../shared/useParty'
import { Dial, type Needle } from './Dial'
import {
  harmonyText,
  MAX_CLUE,
  type Draft,
  type Question,
  type Record,
  type Spectrum,
  type TelepathyOptions,
  type TelepathyParty,
  type TelepathyView,
} from './types'
import './telepathy.css'

type TParty = Party<TelepathyParty>
type NameOf = (seat: number) => string

type Sound = 'lock' | 'next' | 'bull' | 'near' | 'miss' | 'win'

function render(synth: Synth, sound: Sound) {
  const t = (type: OscillatorType, from: number, to: number, at: number, len: number, vol: number) =>
    synth.tone(type, from, to, at, len, vol)
  if (sound === 'lock') t('triangle', 440, 880, 0, 0.12, 0.2)
  else if (sound === 'next') {
    // 收訊號的「嗶、嗶」
    t('sine', 1040, 1040, 0, 0.09, 0.14)
    t('sine', 1040, 1040, 0.16, 0.09, 0.14)
  } else if (sound === 'bull') {
    for (const [i, f] of [784, 988, 1175, 1568].entries()) t('triangle', f, f, 0.5 + i * 0.08, 0.3, 0.2)
  } else if (sound === 'near') {
    for (const [i, f] of [587, 740].entries()) t('triangle', f, f, 0.5 + i * 0.1, 0.25, 0.18)
  } else if (sound === 'miss') {
    t('sawtooth', 300, 140, 0.5, 0.4, 0.08)
  } else {
    for (const [i, f] of [523, 659, 784, 1047].entries()) t('triangle', f, f, i * 0.12, 0.3, 0.2)
  }
}

/** 公布時每個人指針的顏色 */
const seatColor = (seat: number) => `var(--lot-${(seat % 10) + 1})`

/** 心電感應：規則都在伺服器（backend/src/telepathy.rs），這裡只畫自己的 view、送動作 */
export default function Telepathy() {
  const party = useParty<TelepathyParty>('telepathy')
  const sfx = useSfx<Sound>('telepathy:sfx', 0.5, render)
  return (
    <PartyGame
      party={party}
      className="tp"
      shareTitle="來測默契：心電感應"
      intro={
        <>
          目標藏在「冷 ↔ 熱」這種光譜的某個位置，只有出題的人看得到。他用<strong>一句話</strong>
          提示，其他人把指針轉到自己感應到的地方，越準分數越高。2～10 人，當面玩、開語音都很好玩。
        </>
      }
      hint="2～10 人，3 人以上比較熱鬧。這款要看懂人話，沒有電腦玩家。"
      rules={(o) => <Rules options={o} />}
      options={<Options party={party} />}
      extra={<SfxButton sfx={sfx} />}
      side={(view) => <Score party={party} view={view} />}
      chatPlaceholder="討論一下…（出題的人不能說話）"
    >
      {(view) => <Board party={party} view={view} play={sfx.play} />}
    </PartyGame>
  )
}

function Rules({ options: o }: { options: TelepathyOptions | null }) {
  return (
    <>
      <strong>怎麼玩</strong>
      <ul>
        <li>每個人先拿到兩條光譜和一個目標，挑一條，用一句話（最多 {MAX_CLUE} 個字）讓大家猜到目標在哪裡。</li>
        <li>例如「冷 ↔ 熱」，目標在中間偏右，可以寫「泡了十分鐘的洗澡水」。</li>
        <li>提示不能講數字，也不能直接寫光譜兩頭的字。兩條都不好寫可以換一次。</li>
        <li>一題一題猜：出題的人以外都把指針轉到自己覺得的位置，再按「就是這裡」。可以在聊天室討論。</li>
        <li>越靠近目標分數越高：正中 4 分、旁邊 3 分、再旁邊 2 分。出題的人拿大家的平均。</li>
        <li>每個人出 {o?.rounds ?? 2} 題，最後分數最高的贏，還會算出全體的默契指數。</li>
      </ul>
    </>
  )
}

function Options({ party }: { party: TParty }) {
  const secs = (list: number[]) => [...list.map((s) => ({ value: s, label: `${s} 秒` })), { value: 0, label: '不限' }]
  return (
    <PartyOptions party={party}>
      {(o, set, disabled) => (
        <>
          <Segmented
            label="每個人出幾題"
            value={o.rounds}
            options={[1, 2, 3, 4].map((r) => ({ value: r, label: `${r} 題` }))}
            onChange={(rounds) => set({ rounds })}
            disabled={disabled}
          />
          <Segmented
            label="出題時間"
            value={o.writeSecs}
            options={secs([60, 90, 120])}
            onChange={(writeSecs) => set({ writeSecs })}
            disabled={disabled}
          />
          <Segmented
            label="感應時間（每題）"
            value={o.guessSecs}
            options={secs([30, 45, 60])}
            onChange={(guessSecs) => set({ guessSecs })}
            disabled={disabled}
          />
        </>
      )}
    </PartyOptions>
  )
}

function Score({ party, view }: { party: TParty; view: TelepathyView }) {
  return (
    <section>
      <h3 className="tp-side-title">分數</h3>
      <Ranks
        party={party}
        winners={view.winners}
        rows={view.seats.map((s, seat) => ({
          seat,
          value: s.score,
          note: (
            <>
              {view.stage === 'reveal' && s.gained > 0 && <b className="tp-plus">+{s.gained}</b>}
              {s.wins > 0 && ` 贏 ${s.wins} 局`}
              {!s.online && ' 離線'}
            </>
          ),
        }))}
      />
    </section>
  )
}

function useSounds(view: TelepathyView, play: (s: Sound) => void) {
  const seen = useRef('')
  const { stage, question, you, seats } = view
  useEffect(() => {
    const key = `${view.game}:${view.round}:${stage}:${question?.no ?? 0}`
    if (seen.current === key) return
    const first = seen.current === ''
    seen.current = key
    if (first) return
    if (stage === 'guess') play('next')
    else if (stage === 'end') play('win')
    else if (stage === 'reveal' && you !== null) {
      const got = seats[you].gained
      play(got >= 4 ? 'bull' : got > 0 ? 'near' : 'miss')
    }
  }, [view.game, view.round, stage, question, you, seats, play])
}

function Board({ party, view, play }: { party: TParty; view: TelepathyView; play: (s: Sound) => void }) {
  useSounds(view, play)
  const name: NameOf = (seat) => party.playerAt(seat)?.name ?? `座位 ${seat + 1}`
  if (view.stage === 'end') return <Result party={party} view={view} name={name} />
  if (view.stage === 'write') return <Write party={party} view={view} name={name} />
  return view.question && <Guessing party={party} view={view} q={view.question} name={name} play={play} />
}

/** 光譜兩頭的字，寫在感應盤的左右下方 */
function Ends({ left, right }: Spectrum) {
  return (
    <p className="tp-ends">
      <span>← {left}</span>
      <span>{right} →</span>
    </p>
  )
}

/** 每個人好了沒 */
function Crew({ view, name, done }: { view: TelepathyView; name: NameOf; done: (seat: number) => string | null }) {
  return (
    <ul className="tp-crew" aria-label="玩家">
      {view.seats.map((s, seat) => {
        const state = done(seat)
        const cls = [state && 'done', seat === view.you && 'me', !s.online && 'offline'].filter(Boolean).join(' ')
        return (
          <li key={seat} className={cls || undefined}>
            <i style={{ background: seatColor(seat) }} aria-hidden />
            <span>{name(seat)}</span>
            {state && <em>{state}</em>}
          </li>
        )
      })}
    </ul>
  )
}

/** 出題：挑一條光譜、寫提示 */
function Write({ party, view, name }: { party: TParty; view: TelepathyView; name: NameOf }) {
  const d = view.draft
  const left = view.seats.filter((s) => !s.wrote && s.online).length
  return (
    <div className="tp-board" ref={fitBox}>
      <StatusLine tone={d && d.clue === null ? 'accent' : undefined}>
        {d === null
          ? `大家出題中，還有 ${left} 人`
          : d.clue === null
            ? `第 ${view.round}／${view.options.rounds} 題：用一句話把大家帶到目標`
            : `出好了，等其他 ${left} 人（還可以改）`}{' '}
        <Countdown ms={view.endsIn} stamp={view} />
      </StatusLine>
      {d && <WriteForm key={`${view.round}-${d.cards[0].left}-${d.cards[1].left}`} party={party} d={d} />}
      <Crew view={view} name={name} done={(s) => (view.seats[s].wrote ? '出好了' : null)} />
    </div>
  )
}

function WriteForm({ party, d }: { party: TParty; d: Draft }) {
  const [card, setCard] = useState(d.pick)
  const [text, setText] = useState(d.clue ?? '')
  const now = d.cards[card]
  const same = d.clue === text.trim() && d.pick === card
  function submit(e: FormEvent) {
    e.preventDefault()
    if (text.trim()) party.act({ type: 'clue', card, text: text.trim() })
  }
  return (
    <>
      <div className="tp-cards" role="radiogroup" aria-label="選一條光譜">
        {d.cards.map((c, i) => (
          <button
            key={i}
            type="button"
            role="radio"
            aria-checked={i === card}
            className={i === card ? 'on' : undefined}
            onClick={() => setCard(i)}
          >
            <span>{c.left}</span>
            <i aria-hidden>↔</i>
            <span>{c.right}</span>
          </button>
        ))}
      </div>
      <div className="tp-stage party-wide fit-grow">
        <Dial target={d.target} value={d.target} label={`目標在 ${now.left} 到 ${now.right} 的 ${d.target}%`} />
        <Ends {...now} />
      </div>
      <form className="tp-form" onSubmit={submit}>
        <input
          value={text}
          onChange={(e) => setText([...e.target.value].slice(0, MAX_CLUE).join(''))}
          placeholder="例如：阿嬤的擁抱"
          aria-label="提示"
          autoComplete="off"
          enterKeyHint="send"
        />
        <button type="submit" disabled={!text.trim() || same}>
          {d.clue === null ? '送出' : same ? '已送出' : '修改'}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={d.swapped}
          onClick={() => party.act({ type: 'swap' })}
          title="換兩條新的光譜（一輪一次）"
        >
          {d.swapped ? '換過了' : '換光譜'}
        </button>
      </form>
    </>
  )
}

/** 猜題和公布：同一個感應盤，公布時掀開 */
function Guessing({
  party,
  view,
  q,
  name,
  play,
}: {
  party: TParty
  view: TelepathyView
  q: Question
  name: NameOf
  play: (s: Sound) => void
}) {
  const me = view.you
  const revealed = view.stage === 'reveal'
  const mine = q.sender === me
  const canGuess = !revealed && me !== null && !mine
  const locked = me !== null && view.seats[me].locked
  // 指針先在自己這邊轉，放開手才送出去；換題就重來
  const id = `${view.game}-${view.round}-${q.no}`
  const [local, setLocal] = useState<{ id: string; at: number | null }>({ id, at: view.myGuess })
  if (local.id !== id) setLocal({ id, at: null })
  const at = local.at ?? view.myGuess
  const { act } = party
  const turn = useCallback(
    (next: number, done: boolean) => {
      setLocal({ id, at: next })
      if (done) act({ type: 'guess', at: next, lock: false })
    },
    [id, act],
  )
  const waiting = view.seats.filter((s, seat) => seat !== q.sender && !s.locked && s.online).length
  const needles: Needle[] = (view.guesses ?? []).map(([seat, x, points]) => ({
    at: x,
    label: [...name(seat)][0],
    color: seatColor(seat),
    points,
  }))
  const got = me === null ? 0 : view.seats[me].gained

  let status = ''
  let tone: 'ok' | 'danger' | 'accent' | undefined
  if (revealed) {
    status = me === null ? '公布！' : got >= 4 ? '完全感應到了！' : got > 0 ? `接收到一點訊號（+${got}）` : '沒接上線…'
    tone = got > 0 || me === null ? 'ok' : 'danger'
  } else if (mine) status = `你出的題，看大家怎麼感應…（還有 ${waiting} 人）`
  else if (locked) status = `鎖定了，等其他 ${waiting} 人`
  else if (canGuess) {
    status = at === null ? '拖動指針，轉到你感應到的位置' : '轉好了就按「就是這裡」'
    tone = 'accent'
  } else status = `大家感應中，還有 ${waiting} 人`

  return (
    <div className="tp-board" ref={fitBox}>
      <StatusLine tone={tone}>
        {status} <Countdown ms={revealed ? view.nextIn : view.endsIn} stamp={view} />
      </StatusLine>
      <div className="tp-clue">
        <span>
          第 {q.no}／{q.of} 題・{mine ? '你' : name(q.sender)}說
        </span>
        <strong>「{q.clue}」</strong>
      </div>
      <div className={`tp-stage party-wide fit-grow${revealed ? ' open' : ''}`}>
        <Dial
          target={q.target}
          covered={q.target === null}
          value={revealed || (!canGuess && at === null) ? null : (at ?? 50)}
          onChange={canGuess && !locked ? turn : undefined}
          needles={needles}
          label={canGuess ? `從${q.left}到${q.right}，你的指針` : `從${q.left}到${q.right}`}
        />
        <Ends left={q.left} right={q.right} />
      </div>
      {canGuess && (
        <button
          type="button"
          className={`tp-lock${locked ? ' secondary' : ''}`}
          onClick={() => {
            play('lock')
            act({ type: 'guess', at: at ?? 50, lock: !locked })
          }}
        >
          {locked ? '再想一下（解除鎖定）' : '就是這裡！'}
        </button>
      )}
      {revealed && me !== null && (
        <button type="button" className="tp-lock" onClick={() => act({ type: 'ready' })} disabled={view.seats[me].ready}>
          {view.seats[me].ready ? '等其他人…' : '下一題'}
        </button>
      )}
      <Crew
        view={view}
        name={name}
        done={(s) => {
          if (s === q.sender) return revealed && view.seats[s].gained > 0 ? `出題 +${view.seats[s].gained}` : '出題'
          if (revealed) return view.seats[s].gained > 0 ? `+${view.seats[s].gained}` : null
          return view.seats[s].locked ? '鎖定' : null
        }}
      />
    </div>
  )
}

function Result({ party, view, name }: { party: TParty; view: TelepathyView; name: NameOf }) {
  const records = view.records ?? []
  const best = records.reduce<Record | null>((top, r) => {
    const avg = (x: Record) => x.guesses.reduce((s, g) => s + g[2], 0) / Math.max(1, x.guesses.length)
    return r.guesses.length > 0 && (!top || avg(r) > avg(top)) ? r : top
  }, null)
  const h = view.harmony
  return (
    <div className="tp-board">
      <StatusLine tone="ok">
        {view.winners.length > 0 ? `${view.winners.map(name).join('、')}感應力最強！` : '這局沒有人接上線'}
      </StatusLine>
      {h !== null && (
        <div className="tp-harmony">
          <span className="tp-harmony-ring" style={{ '--h': h } as CSSProperties}>
            <b>{h}%</b>
          </span>
          <div>
            <strong>全體默契：{harmonyText(h)}</strong>
            {best && (
              <p>
                最佳提示：{name(best.sender)}的「{best.clue}」（{best.left} ↔ {best.right}）
              </p>
            )}
          </div>
        </div>
      )}
      <Ranks
        party={party}
        winners={view.winners}
        rows={view.seats.map((s, seat) => ({ seat, value: s.score, text: `${s.score} 分` }))}
      />
      <ol className="tp-records" aria-label="這局的題目">
        {records.map((r, i) => (
          <li key={i}>
            <strong>「{r.clue}」</strong>
            <span className="muted">{name(r.sender)}</span>
            <span className="tp-bar" role="img" aria-label={`${r.left}到${r.right}，目標 ${r.target}`}>
              <i className="t" style={{ left: `${r.target}%` }} />
              {r.guesses.map(([seat, x]) => (
                <i key={seat} style={{ left: `${x}%`, background: seatColor(seat) }} title={`${name(seat)} ${x}`} />
              ))}
            </span>
            <span className="tp-bar-ends">
              <span>{r.left}</span>
              <span>{r.right}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  )
}
