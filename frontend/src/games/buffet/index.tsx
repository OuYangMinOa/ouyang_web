import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { fitBox } from '../shared/fit'
import { Countdown } from '../shared/Party'
import { PartyGame, PartyOptions, Ranks } from '../shared/PartyGame'
import { useSfx, type Synth } from '../shared/sfx'
import { Segmented, SfxButton, StatusLine } from '../shared/ui'
import { useParty, type Party } from '../shared/useParty'
import {
  calories,
  dishOf,
  FULL,
  HAND,
  ROW_MAX,
  rowCalories,
  rowFor,
  type BuffetOptions,
  type BuffetParty,
  type BuffetView,
} from './types'
import './buffet.css'

type BParty = Party<BuffetParty>
type NameOf = (seat: number) => string

type Sound = 'pick' | 'flip' | 'place' | 'eat' | 'ouch' | 'win' | 'lose'

/** 盤子碰一下是很短的高音，吃光是往下滑的「咕嚕」 */
function render(synth: Synth, sound: Sound) {
  if (sound === 'pick') synth.tone('triangle', 520, 660, 0, 0.09, 0.2)
  else if (sound === 'flip') {
    for (const [i, f] of [660, 830, 990].entries()) synth.tone('triangle', f, f, i * 0.05, 0.1, 0.14)
  } else if (sound === 'place') {
    synth.tone('triangle', 1250, 1180, 0, 0.07, 0.13)
    synth.tone('sine', 300, 240, 0, 0.09, 0.2)
  } else if (sound === 'eat' || sound === 'ouch') {
    for (let i = 0; i < 3; i++) synth.tone('sine', 300 - i * 45, 120, i * 0.13, 0.13, 0.3)
    if (sound === 'ouch') synth.tone('sawtooth', 220, 82, 0.42, 0.4, 0.09)
  } else {
    const notes = sound === 'win' ? [523, 659, 784, 1047] : [392, 349, 311, 262]
    for (const [i, f] of notes.entries()) synth.tone('triangle', f, f, i * 0.12, 0.24, 0.2)
  }
}

/** 吃不下了：規則都在伺服器（backend/src/buffet.rs），這裡只畫自己的 view、送動作 */
export default function Buffet() {
  const party = useParty<BuffetParty>('buffet')
  const sfx = useSfx<Sound>('buffet:sfx', 0.5, render)
  return (
    <PartyGame
      party={party}
      className="bf"
      shareTitle="一起來吃到飽：吃不下了"
      intro={
        <>
          吃到飽餐廳的出菜遊戲：大家同時蓋一盤菜，掀開後照編號上桌。輪到你上第六盤，前面五盤就全部歸你吃。
          <strong>熱量最少的人贏。</strong>2～10 人，人不夠可以加電腦。
        </>
      }
      hint="2～10 人，人越多越混亂越好玩。電腦有小鳥胃、大胃王、熱量警察、隨便都好四種個性。"
      rules={(o) => <Rules options={o} />}
      options={<Options party={party} />}
      extra={<SfxButton sfx={sfx} />}
      side={(view) => <Score party={party} view={view} />}
    >
      {(view) => <Board party={party} view={view} play={sfx.play} />}
    </PartyGame>
  )
}

function Rules({ options: o }: { options: BuffetOptions | null }) {
  return (
    <>
      <strong>怎麼玩</strong>
      <ul>
        <li>104 道菜，編號 1～104。每人手上 10 盤，桌上四桌各先放一盤。</li>
        <li>大家同時蓋一盤，掀開後從編號小的開始上桌，放到「最後一盤比它小、而且最接近」的那一桌。</li>
        <li>一桌最多五盤。輪到你上第六盤，就要把前面五盤吃光，你的那盤變成這桌的第一盤。</li>
        <li>比四桌的最後一盤都小：自己選一桌吃光，再把這盤放上去。</li>
        <li>熱量：一般 1、5 的倍數 2、10 的倍數 3、11 的倍數 5，55 號三層奶油蛋糕 7。</li>
        <li>
          十輪上完是一攤。
          {!o || o.deals > 0 ? `打 ${o?.deals ?? 2} 攤` : `打到有人吃滿 ${FULL}`}
          ，熱量最少的人贏。
        </li>
        {o?.tight && <li>這局只用剛好夠的編號，每一盤都在場上，可以算牌。</li>}
        <li>{o && o.thinkSecs > 0 ? `每輪 ${o.thinkSecs} 秒，` : ''}時間到或斷線由服務生代選。</li>
      </ul>
    </>
  )
}

function Options({ party }: { party: BParty }) {
  return (
    <PartyOptions party={party}>
      {(o, set, disabled) => (
        <>
          <Segmented
            label="打多久"
            value={o.deals}
            options={[
              ...[1, 2, 3, 5].map((d) => ({ value: d, label: `${d} 攤` })),
              { value: 0, label: `有人滿 ${FULL}` },
            ]}
            onChange={(deals) => set({ deals })}
            disabled={disabled}
          />
          <Segmented
            label="用哪些菜"
            value={o.tight ? 1 : 0}
            options={[
              { value: 0, label: '全部 104 道' },
              { value: 1, label: '剛好夠（可以算牌）' },
            ]}
            onChange={(v) => set({ tight: v === 1 })}
            disabled={disabled}
          />
          <Segmented
            label="選菜時間（每輪）"
            value={o.thinkSecs}
            options={[{ value: 0, label: '不限' }, ...[15, 30, 60].map((s) => ({ value: s, label: `${s} 秒` }))]}
            onChange={(thinkSecs) => set({ thinkSecs })}
            disabled={disabled}
          />
        </>
      )}
    </PartyOptions>
  )
}

/** 一盤菜：編號、菜、熱量；顏色照熱量 */
function Dish({ n, className, style }: { n: number; className?: string; style?: CSSProperties }) {
  const [icon, name] = dishOf(n)
  const cal = calories(n)
  return (
    <span
      className={`bf-dish c${cal}${className ? ` ${className}` : ''}`}
      style={style}
      role="img"
      aria-label={`${n} 號${name}，熱量 ${cal}`}
      title={`${n} 號 ${name}（熱量 ${cal}）`}
    >
      <span className="bf-no">{n}</span>
      <span className="bf-food" aria-hidden>
        {icon}
      </span>
      <span className="bf-cal" aria-hidden>
        {cal}
      </span>
    </span>
  )
}

function Score({ party, view }: { party: BParty; view: BuffetView }) {
  return (
    <section>
      <h3 className="bf-side-title">吃進去的熱量</h3>
      <Ranks
        party={party}
        low
        winners={view.winners}
        rows={view.seats.map((s, seat) => ({
          seat,
          value: s.total,
          note: (
            <>
              {s.wins > 0 && `贏 ${s.wins} 局 `}
              {!s.online && '離線'}
            </>
          ),
        }))}
      />
    </section>
  )
}

function Board({ party, view, play }: { party: BParty; view: BuffetView; play: (s: Sound) => void }) {
  const me = view.you
  const name: NameOf = (seat) => (seat === me ? '你' : (party.playerAt(seat)?.name ?? `座位 ${seat + 1}`))
  const [chosen, setChosen] = useState<number | null>(null)
  // 換一輪就把還沒送出的選擇清掉；別人選好（view 更新）不影響
  const turnKey = `${view.game}-${view.deal}-${view.turn}`
  const [key, setKey] = useState(turnKey)
  if (key !== turnKey) {
    setKey(turnKey)
    setChosen(null)
  }
  const choosing = view.stage === 'choose' && me !== null
  const pending = choosing && chosen !== null && view.hand?.includes(chosen) ? chosen : null
  const shown = pending ?? view.picked
  const target = choosing && shown !== null ? rowFor(view.rows, shown) : null

  useSounds(view, play)

  const summary = view.stage === 'dealEnd' || view.stage === 'end'
  return (
    <div className="bf-board" ref={fitBox}>
      <Status view={view} name={name} pending={pending} />
      <Table party={party} view={view} name={name} target={shown === null ? undefined : target} />
      {summary ? (
        <Summary party={party} view={view} />
      ) : (
        <>
          <Players party={party} view={view} />
          {view.hand && (
            <Hand
              view={view}
              pending={pending}
              onChoose={(dish) => {
                play('pick')
                if (dish === pending) party.act({ type: 'pick', dish })
                setChosen(dish === pending ? null : dish)
              }}
              onSend={() => {
                if (pending === null) return
                party.act({ type: 'pick', dish: pending })
                setChosen(null)
              }}
            />
          )}
        </>
      )}
    </div>
  )
}

/** 掀開、上桌、吃光、輸贏各播一次 */
function useSounds(view: BuffetView, play: (s: Sound) => void) {
  const { stage, last, you, winners, served, step } = view
  const seen = useRef('')
  useEffect(() => {
    const key = `${stage}:${view.deal}:${view.turn}:${step}`
    if (seen.current === key) return
    const first = seen.current === ''
    seen.current = key
    if (first) return
    if (stage === 'end') play(you !== null && winners.includes(you) ? 'win' : 'lose')
    else if (stage === 'serve' && step === 0 && served.length > 0) play('flip')
    else if (stage === 'serve' && last) play(last.eaten.length === 0 ? 'place' : last.seat === you ? 'ouch' : 'eat')
  }, [stage, step, last, you, winners, served, view.deal, view.turn, play])
}

function Status({ view, name, pending }: { view: BuffetView; name: NameOf; pending: number | null }) {
  const me = view.you
  let text = ''
  let tone: 'ok' | 'danger' | 'accent' | undefined
  if (view.stage === 'choose') {
    const left = view.seats.filter((s) => !s.chosen).length
    if (me === null) text = `大家選菜中，還有 ${left} 人`
    else if (view.picked === null) {
      text = pending === null ? '選一盤菜蓋上' : '再按一次，或按「上這盤」'
      tone = 'accent'
    } else text = `選好了，等其他 ${left} 人（還可以改）`
  } else if (view.stage === 'serve') {
    const p = view.last
    if (!p) text = '掀開！從編號小的開始上桌'
    else if (p.eaten.length === 0) text = `${name(p.seat)}的 ${p.dish} 號${dishOf(p.dish)[1]}，上第 ${p.row + 1} 桌`
    else {
      text = `${name(p.seat)}把第 ${p.row + 1} 桌吃光了，熱量 +${p.calories}！`
      tone = p.seat === me ? 'danger' : 'accent'
    }
  } else if (view.stage === 'take' && view.taker !== null) {
    const dish = view.served[view.step]?.dish
    const mine = view.taker === me
    text = mine ? `你的 ${dish} 號比每一桌都小，選一桌吃光` : `${name(view.taker)}的 ${dish} 號太小了，正在選要吃哪一桌…`
    tone = mine ? 'danger' : undefined
  } else if (view.stage === 'dealEnd') text = `第 ${view.deal} 攤吃完了`
  else {
    const won = me !== null && view.winners.includes(me)
    text = `${view.winners.map(name).join('、')}吃得最少，贏了這局！`
    tone = won || me === null ? 'ok' : 'danger'
  }
  const deals = view.options.deals > 0 ? `／${view.options.deals}` : ''
  return (
    <div className="bf-status">
      <StatusLine tone={tone}>
        {text} {view.endsIn !== null && <Countdown ms={view.endsIn} stamp={view} />}
      </StatusLine>
      <p className="muted">
        第 {view.deal}
        {deals} 攤・第 {view.turn}／{HAND} 輪
      </p>
    </div>
  )
}

/** 四張桌子；`target` 是選的那盤現在會放哪一桌（null 是哪桌都不行），undefined 是還沒選 */
function Table({
  party,
  view,
  name,
  target,
}: {
  party: BParty
  view: BuffetView
  name: NameOf
  target: number | null | undefined
}) {
  const taking = view.stage === 'take' && view.taker !== null && view.taker === view.you
  return (
    <div className="bf-table party-wide fit-grow">
      {target === null && <p className="bf-warn">比四桌都小：會要你選一桌吃光</p>}
      {view.rows.map((row, r) => {
        const last = view.stage === 'serve' && view.last?.row === r ? view.last : null
        const full = row.length >= ROW_MAX
        const cls = ['bf-row', target === r && 'target', full && 'full', taking && 'taking', last && 'hit']
        return (
          <div key={r} className={cls.filter(Boolean).join(' ')} role="group" aria-label={`第 ${r + 1} 桌`}>
            <span className="bf-row-cal" title="吃光這桌的熱量">
              <b>{rowCalories(row)}</b>
              <span>熱量</span>
            </span>
            {Array.from({ length: ROW_MAX + 1 }, (_, i) => (
              <span key={i} className={`bf-slot${i === ROW_MAX ? ' last' : ''}`}>
                {row[i] !== undefined ? (
                  <Dish key={row[i]} n={row[i]} className={last?.dish === row[i] ? 'new' : undefined} />
                ) : (
                  i === ROW_MAX && <span aria-hidden>{full ? '😱' : '吃光'}</span>
                )}
              </span>
            ))}
            {last && last.eaten.length > 0 && (
              <span className="bf-eaten" key={`${last.seat}-${last.dish}`}>
                {last.eaten.map((d, i) => (
                  <Dish key={d} n={d} style={{ '--i': i } as CSSProperties} />
                ))}
                <b className={last.seat === view.you ? 'mine' : undefined}>
                  {name(last.seat)} +{last.calories}
                </b>
              </span>
            )}
            {taking && (
              <button type="button" className="bf-take" onClick={() => party.act({ type: 'take', row: r })}>
                吃這桌（{rowCalories(row)}）
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}

/** 每個人面前的盤子：選好了是蓋著的，掀開後照編號排 */
function Players({ party, view }: { party: BParty; view: BuffetView }) {
  const order =
    view.served.length > 0
      ? view.served.map((s) => ({ seat: s.seat, dish: s.dish as number | null }))
      : view.seats.map((_, seat) => ({ seat, dish: null }))
  return (
    <ul className="bf-players" aria-label="玩家">
      {order.map(({ seat, dish }, i) => {
        const s = view.seats[seat]
        const cls = [
          seat === view.you && 'me',
          dish !== null && i < view.step && 'done',
          dish !== null && i === view.step && 'next',
          !s.online && 'offline',
        ]
        return (
          <li key={seat} className={cls.filter(Boolean).join(' ') || undefined}>
            {dish !== null ? (
              <Dish n={dish} className="flip" style={{ '--i': i } as CSSProperties} />
            ) : (
              <span className={`bf-cloche${s.chosen ? ' on' : ''}`} aria-label={s.chosen ? '選好了' : '還在選'} />
            )}
            <span className="bf-player-name">{party.playerAt(seat)?.name ?? `座位 ${seat + 1}`}</span>
            <span className="bf-player-cal">{s.total}</span>
          </li>
        )
      })}
    </ul>
  )
}

function Hand({
  view,
  pending,
  onChoose,
  onSend,
}: {
  view: BuffetView
  pending: number | null
  onChoose: (dish: number) => void
  onSend: () => void
}) {
  const choosing = view.stage === 'choose'
  return (
    <div className="bf-mine">
      <div className={`bf-hand${choosing ? '' : ' wait'}`} role="group" aria-label="你的菜">
        {view.hand!.map((dish) => (
          <button
            key={dish}
            type="button"
            className={dish === pending ? 'pending' : dish === view.picked ? 'picked' : undefined}
            aria-pressed={dish === pending || dish === view.picked}
            disabled={!choosing}
            onClick={() => onChoose(dish)}
          >
            <Dish n={dish} />
          </button>
        ))}
      </div>
      <button type="button" className="bf-send" onClick={onSend} disabled={!choosing || pending === null}>
        {pending !== null
          ? `上這盤：${pending} 號${dishOf(pending)[1]}`
          : view.picked !== null && choosing
            ? `蓋好了：${view.picked} 號${dishOf(view.picked)[1]}`
            : choosing
              ? '先選一盤'
              : '上菜中…'}
      </button>
    </div>
  )
}

function Summary({ party, view }: { party: BParty; view: BuffetView }) {
  const me = view.you
  const waiting = view.stage === 'dealEnd'
  return (
    <section className="bf-summary">
      <Ranks
        party={party}
        low
        winners={view.winners}
        rows={view.seats.map((s, seat) => ({
          seat,
          value: s.total,
          note: view.history.length > 1 ? view.history.map((d) => d[seat]).join(' + ') : undefined,
          text: `${s.total} 熱量`,
        }))}
      />
      {waiting && (
        <p className="bf-next">
          {me !== null && (
            <button type="button" onClick={() => party.act({ type: 'ready' })} disabled={view.seats[me].ready}>
              {view.seats[me].ready ? '等其他人…' : '下一攤'}
            </button>
          )}
          <Countdown ms={view.nextIn} stamp={view} />
        </p>
      )}
    </section>
  )
}
