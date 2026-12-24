import { useEffect, useRef, type CSSProperties } from 'react'
import { fitBox } from '../shared/fit'
import { Countdown } from '../shared/Party'
import { PartyGame, PartyOptions, Ranks } from '../shared/PartyGame'
import { useSfx, type Synth } from '../shared/sfx'
import { Segmented, SfxButton, StatusLine } from '../shared/ui'
import { useParty, type Party } from '../shared/useParty'
import { Ghost, Ingot } from './art'
import { GHOSTS, RELICS, type HauntedOptions, type HauntedParty, type HauntedView, type Laid } from './types'
import './haunted.css'

type HParty = Party<HauntedParty>

type Sound = 'gold' | 'ghost' | 'relic' | 'bust' | 'leave' | 'door' | 'win' | 'lose'

function render(synth: Synth, sound: Sound) {
  const t = (type: OscillatorType, from: number, to: number, at: number, len: number, vol: number) =>
    synth.tone(type, from, to, at, len, vol)
  if (sound === 'gold') {
    for (const [i, f] of [1319, 1760, 2093].entries()) t('triangle', f, f, i * 0.06, 0.16, 0.14)
  } else if (sound === 'relic') {
    for (const [i, f] of [784, 988, 1319, 1568].entries()) t('sine', f, f, i * 0.09, 0.4, 0.16)
  } else if (sound === 'ghost') {
    // 飄忽的滑音，像鋸琴
    t('sine', 330, 495, 0, 0.5, 0.2)
    t('sine', 495, 294, 0.4, 0.7, 0.2)
    t('sine', 498, 298, 0.4, 0.7, 0.12)
  } else if (sound === 'bust') {
    t('sawtooth', 1400, 180, 0, 0.7, 0.14)
    t('square', 900, 110, 0.04, 0.8, 0.09)
    t('sine', 70, 40, 0, 0.9, 0.5)
  } else if (sound === 'door') {
    t('sawtooth', 110, 190, 0, 0.35, 0.06)
    t('sawtooth', 190, 120, 0.3, 0.4, 0.06)
    t('sine', 90, 50, 0.65, 0.3, 0.4)
  } else if (sound === 'leave') {
    for (let i = 0; i < 4; i++) t('triangle', 420 - i * 40, 300 - i * 30, i * 0.1, 0.08, 0.16)
  } else {
    const notes = sound === 'win' ? [440, 554, 659, 880] : [440, 415, 392, 330]
    for (const [i, f] of notes.entries()) t('triangle', f, f, i * 0.13, 0.28, 0.2)
  }
}

/** 鬼屋試膽：規則都在伺服器（backend/src/haunted.rs），這裡只畫自己的 view、送動作 */
export default function Haunted() {
  const party = useParty<HauntedParty>('haunted')
  const sfx = useSfx<Sound>('haunted:sfx', 0.5, render)
  return (
    <PartyGame
      party={party}
      className="ha"
      shareTitle="敢不敢一起來鬼屋試膽？"
      intro={
        <>
          一群人摸黑闖鬼屋撿元寶，每走一步，大家同時決定<strong>再走一步</strong>還是<strong>回家</strong>
          。第二次遇到同一種鬼，還在屋裡的人就全部丟光。2～10 人，可以加電腦。
        </>
      }
      hint="2～10 人，4 人以上最刺激。電腦有膽小鬼、不信邪、財迷、廟公四種個性。"
      rules={(o) => <Rules options={o} />}
      options={<Options party={party} />}
      extra={<SfxButton sfx={sfx} />}
      side={(view) => <Score party={party} view={view} />}
    >
      {(view) => <Board party={party} view={view} play={sfx.play} />}
    </PartyGame>
  )
}

function Rules({ options: o }: { options: HauntedOptions | null }) {
  return (
    <>
      <strong>怎麼玩</strong>
      <ul>
        <li>走 {o?.houses ?? 5} 間鬼屋。每走一步翻一張牌，翻完大家同時決定再走一步，還是回家。</li>
        <li>元寶：還在屋裡的人平分，分不完的留在走廊上。</li>
        <li>回家：把這間撿到的存起來，走廊上剩的由這一步回家的人平分。存起來的不會再丟。</li>
        <li>鬼：五種鬼各三張。第一次遇到沒事，第二次遇到同一種，還在屋裡的人這間撿的全部丟掉。</li>
        <li>嚇到人的那張鬼會拿掉，之後那種鬼比較少。</li>
        <li>傳家寶：每間混進一件，剛好只有一個人回家時才帶得走。前三件值 5，第四件起值 10。</li>
        <li>全部走完，元寶最多的人贏；一樣多比傳家寶。</li>
        <li>每一步 {o?.thinkSecs ?? 12} 秒，時間到或斷線由電腦代為決定。</li>
      </ul>
    </>
  )
}

function Options({ party }: { party: HParty }) {
  return (
    <PartyOptions party={party}>
      {(o, set, disabled) => (
        <>
          <Segmented
            label="走幾間"
            value={o.houses}
            options={[3, 4, 5].map((h) => ({ value: h, label: `${h} 間` }))}
            onChange={(houses) => set({ houses })}
            disabled={disabled}
          />
          <Segmented
            label="每一步想多久"
            value={o.thinkSecs}
            options={[8, 12, 20, 40].map((s) => ({ value: s, label: `${s} 秒` }))}
            onChange={(thinkSecs) => set({ thinkSecs })}
            disabled={disabled}
          />
          <Segmented
            label="下一張出事的機率"
            value={o.showOdds ? 1 : 0}
            options={[
              { value: 1, label: '算給大家看' },
              { value: 0, label: '自己記' },
            ]}
            onChange={(v) => set({ showOdds: v === 1 })}
            disabled={disabled}
          />
        </>
      )}
    </PartyOptions>
  )
}

const relicIcons = (relics: number[]) => relics.map((r) => RELICS[r][0]).join('')

function Score({ party, view }: { party: HParty; view: HauntedView }) {
  return (
    <section>
      <h3 className="ha-side-title">存好的元寶</h3>
      <Ranks
        party={party}
        winners={view.winners}
        rows={view.seats.map((s, seat) => ({
          seat,
          value: s.score,
          note: (
            <>
              {relicIcons(s.relics)}
              {s.wins > 0 && ` 贏 ${s.wins} 局`}
              {!s.online && ' 離線'}
            </>
          ),
        }))}
      />
    </section>
  )
}

function useSounds(view: HauntedView, play: (s: Sound) => void) {
  const seen = useRef('')
  useEffect(() => {
    const key = `${view.game}:${view.house}:${view.stage}:${view.path.length}`
    if (seen.current === key) return
    const first = seen.current === ''
    seen.current = key
    if (first) return
    const top = view.path[view.path.length - 1]
    if (view.stage === 'card' && top) play(top.kind)
    else if (view.stage === 'bust') play('bust')
    else if (view.stage === 'enter') play('door')
    else if (view.stage === 'choices' && view.seats.some((s) => s.choice === false)) play('leave')
    else if (view.stage === 'end') play(view.you !== null && view.winners.includes(view.you) ? 'win' : 'lose')
  }, [view, play])
}

function Board({ party, view, play }: { party: HParty; view: HauntedView; play: (s: Sound) => void }) {
  useSounds(view, play)
  const summary = view.stage === 'houseEnd' || view.stage === 'end'
  return (
    <div className="ha-board" ref={fitBox}>
      <Status party={party} view={view} />
      <House view={view} />
      {summary ? (
        <Summary party={party} view={view} />
      ) : (
        <>
          <Crew party={party} view={view} />
          <Choice party={party} view={view} />
        </>
      )}
    </div>
  )
}

function Status({ party, view }: { party: HParty; view: HauntedView }) {
  const name = (seat: number) => (seat === view.you ? '你' : (party.playerAt(seat)?.name ?? `座位 ${seat + 1}`))
  const mine = view.you === null ? null : view.seats[view.you]
  const top = view.path[view.path.length - 1]
  let text = ''
  let tone: 'ok' | 'danger' | 'accent' | undefined
  if (view.stage === 'enter') text = `走進第 ${view.house} 間：${view.houseName}`
  else if (view.stage === 'card' && top) {
    if (top.kind === 'gold') text = `找到 ${top.value} 個元寶！${mine?.inside && mine.gain > 0 ? `你分到 ${mine.gain} 個` : ''}`
    else if (top.kind === 'relic') text = `發現傳家寶「${RELICS[top.value][1]}」，一個人回家才帶得走`
    else {
      text = `${GHOSTS[top.value]}出現了！再遇到一次就完蛋`
      tone = 'danger'
    }
  } else if (view.stage === 'decide') {
    const left = view.seats.filter((s) => s.inside && !s.decided).length
    if (mine?.inside) {
      text = view.myChoice === null ? '再走一步，還是回家？' : `決定好了，等其他 ${left} 人（還可以改）`
      tone = 'accent'
    } else text = `${mine ? '你回家了，' : ''}屋裡還有 ${view.seats.filter((s) => s.inside).length} 個人…`
  } else if (view.stage === 'choices') {
    const home = view.seats.flatMap((s, i) => (s.choice === false ? [i] : []))
    text = home.length === 0 ? '沒有人要回家，繼續走！' : `${home.map(name).join('、')}回家了`
  } else if (view.stage === 'bust' && view.bust !== null) {
    text = mine?.inside ? `又是${GHOSTS[view.bust]}！你撿的全丟了` : `又是${GHOSTS[view.bust]}！屋裡的人全嚇跑了`
    tone = 'danger'
  } else if (view.stage === 'houseEnd') text = `${view.houseName}結束了`
  else if (view.stage === 'end') {
    const won = view.you !== null && view.winners.includes(view.you)
    text = `${view.winners.map(name).join('、')}帶回最多元寶，贏了這局！`
    tone = won || view.you === null ? 'ok' : 'danger'
  }
  return (
    <StatusLine tone={tone}>
      {text} {view.endsIn !== null && <Countdown ms={view.endsIn} stamp={view} />}
    </StatusLine>
  )
}

function LaidCard({ card, fresh, scary }: { card: Laid; fresh: boolean; scary: boolean }) {
  const cls = ['ha-card', card.kind, fresh && 'fresh', scary && 'scary', card.kind !== 'ghost' && !card.left && 'empty']
  const label =
    card.kind === 'gold'
      ? `${card.value} 個元寶，剩 ${card.left} 個`
      : card.kind === 'ghost'
        ? GHOSTS[card.value]
        : `傳家寶${RELICS[card.value][1]}${card.left ? '' : '（被帶走了）'}`
  return (
    <li className={cls.filter(Boolean).join(' ')} aria-label={label} title={label}>
      {card.kind === 'ghost' && <Ghost kind={card.value} />}
      {card.kind === 'relic' && <span className="ha-relic">{card.left ? RELICS[card.value][0] : '🕳️'}</span>}
      {card.kind === 'gold' && (
        <>
          <Ingot />
          <b>{card.value}</b>
          {card.left > 0 && <span className="ha-left">剩 {card.left}</span>}
        </>
      )}
    </li>
  )
}

/** 鬼屋裡面：走過的走廊，最後面是還沒開的門 */
function House({ view }: { view: HauntedView }) {
  const { path, stage } = view
  const ghosts = new Map<number, number>()
  for (const c of path) if (c.kind === 'ghost') ghosts.set(c.value, (ghosts.get(c.value) ?? 0) + 1)
  const floor = path.reduce((sum, c) => sum + (c.kind === 'gold' ? c.left : 0), 0)
  const n = path.length + 1
  const size = n <= 4 ? 'xl' : n <= 6 ? 'l' : n <= 12 ? 'm' : 's'
  const percent = view.danger !== null && view.cards > 0 ? Math.round((view.danger / view.cards) * 100) : null
  const over = stage === 'houseEnd' || stage === 'end'
  return (
    <div className={`ha-house party-wide fit-grow at-${stage}`}>
      <div className="ha-sign">
        <strong>
          {view.house}／{view.options.houses} {view.houseName}
        </strong>
        <span>
          走廊上剩 {floor} 個{!over && `・還有 ${view.cards} 張沒翻`}
        </span>
      </div>
      <ol className={`ha-path ${size}`} aria-label="走廊">
        {path.map((card, i) => (
          <LaidCard
            key={i}
            card={card}
            fresh={i === path.length - 1 && stage !== 'decide'}
            scary={card.kind === 'ghost' && stage === 'bust' && view.bust === card.value}
          />
        ))}
        {!over && stage !== 'bust' && (
          <li className={`ha-card door${stage === 'decide' ? ' ask' : ''}`} aria-label="下一步">
            ?
          </li>
        )}
      </ol>
      {!over && percent !== null && (
        <div className="ha-odds" role="img" aria-label={`下一張有 ${percent}% 的機率出事`}>
          <span style={{ width: `${percent}%` }} />
          <em>
            下一張出事：{view.danger}／{view.cards}（{percent}%）
          </em>
        </div>
      )}
      {stage === 'bust' && view.bust !== null && (
        <div className="ha-scare" aria-hidden>
          <Ghost kind={view.bust} />
        </div>
      )}
    </div>
  )
}

/** 每個人：在屋裡撿了多少、存了多少 */
function Crew({ party, view }: { party: HParty; view: HauntedView }) {
  return (
    <ul className="ha-crew" aria-label="玩家">
      {view.seats.map((s, seat) => {
        const cls = [seat === view.you && 'me', s.inside ? 'inside' : 'home', !s.online && 'offline']
        return (
          <li key={seat} className={cls.filter(Boolean).join(' ')}>
            <span className="ha-crew-name">{party.playerAt(seat)?.name ?? `座位 ${seat + 1}`}</span>
            <span className="ha-crew-carry" title="這間撿的">
              {s.inside ? `🔦 ${s.carry}` : `🏠 +${s.took}`}
            </span>
            <span className="ha-crew-bank" title="存好的">
              {s.score}
              <small>{relicIcons(s.relics)}</small>
            </span>
            {s.decided && (
              <span className="ha-tag done">
                <i aria-hidden>✓</i>
                <em>想好了</em>
              </span>
            )}
            {s.choice !== null && view.stage === 'choices' && (
              <span className={`ha-tag ${s.choice ? 'go' : 'leave'}`}>{s.choice ? '再走！' : '回家'}</span>
            )}
            {s.gain > 0 && (view.stage === 'card' || view.stage === 'choices') && (
              <span key={view.path.length} className="ha-gain">
                +{s.gain}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function Choice({ party, view }: { party: HParty; view: HauntedView }) {
  const mine = view.you === null ? null : view.seats[view.you]
  if (!mine) return null
  if (!mine.inside && view.stage !== 'choices') {
    return <p className="ha-home muted">你在外面吹風，這間帶走了 {mine.took} 個元寶。</p>
  }
  const open = view.stage === 'decide'
  const pick = (go: boolean) => party.act({ type: 'decide', go })
  return (
    <div className="ha-choice">
      <button
        type="button"
        className={`go${view.myChoice === true ? ' on' : ''}`}
        aria-pressed={view.myChoice === true}
        onClick={() => pick(true)}
        disabled={!open || !mine.inside}
      >
        🔦 再走一步
      </button>
      <button
        type="button"
        className={`leave${view.myChoice === false ? ' on' : ''}`}
        aria-pressed={view.myChoice === false}
        onClick={() => pick(false)}
        disabled={!open || !mine.inside}
      >
        🏠 回家{mine.inside ? `（帶走 ${mine.carry}＋）` : ''}
      </button>
    </div>
  )
}

function Summary({ party, view }: { party: HParty; view: HauntedView }) {
  const me = view.you
  return (
    <section className="ha-summary">
      <Ranks
        party={party}
        winners={view.winners}
        rows={view.seats.map((s, seat) => ({
          seat,
          value: s.score,
          text: `${s.score} 個`,
          note: (
            <span style={{ '--c': s.took > 0 ? 'var(--ok)' : 'var(--danger)' } as CSSProperties} className="ha-took">
              {relicIcons(s.relics)} {s.took > 0 ? `這間 +${s.took}` : '這間空手'}
            </span>
          ),
        }))}
      />
      {view.stage === 'houseEnd' && (
        <p className="ha-next">
          {me !== null && (
            <button type="button" onClick={() => party.act({ type: 'ready' })} disabled={view.seats[me].ready}>
              {view.seats[me].ready ? '等其他人…' : '去下一間'}
            </button>
          )}
          <Countdown ms={view.nextIn} stamp={view} />
        </p>
      )}
    </section>
  )
}
