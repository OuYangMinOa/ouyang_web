import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { fitBox } from '../shared/fit'
import { Countdown } from '../shared/Party'
import { PartyGame, PartyOptions, Ranks } from '../shared/PartyGame'
import { useSfx, type Synth } from '../shared/sfx'
import { load, save } from '../shared/storage'
import { Segmented, SfxButton, StatusLine } from '../shared/ui'
import { useParty, type Party } from '../shared/useParty'
import { Tile, TileFace, TileSprite } from './tiles'
import {
  placeName,
  signed,
  STAKES,
  tileName,
  WINDS,
  type Call,
  type Kind,
  type MeldWire,
  type MjAction,
  type MjOptions,
  type MjParty,
  type MjView,
  type Wait,
} from './types'
import './mahjong.css'

type MParty = Party<MjParty>
type Sound = 'deal' | 'draw' | 'discard' | 'turn' | 'offer' | 'call' | 'flower' | 'hu' | 'lose' | 'washout'

function render(synth: Synth, sound: Sound) {
  const t = synth.tone.bind(synth)
  /** 牌敲在桌上 */
  const clack = (at: number, pitch: number, volume: number) => {
    synth.noise(pitch * 2.4, pitch, at, 0.035, volume, 2.2)
    t('triangle', pitch, pitch * 0.55, at, 0.05, volume * 0.6)
  }
  if (sound === 'discard') clack(0, 1150, 0.5)
  else if (sound === 'draw') clack(0, 1700, 0.16)
  else if (sound === 'deal') for (let i = 0; i < 14; i++) clack(i * 0.055 + Math.random() * 0.02, 900 + Math.random() * 900, 0.24)
  else if (sound === 'turn') for (const [i, f] of [660, 880].entries()) t('sine', f, f, i * 0.09, 0.16, 0.16)
  else if (sound === 'offer') for (const [i, f] of [880, 1175, 880].entries()) t('triangle', f, f, i * 0.08, 0.12, 0.18)
  else if (sound === 'call') {
    clack(0, 1000, 0.5)
    clack(0.07, 1200, 0.4)
    t('triangle', 523, 784, 0, 0.16, 0.2)
  } else if (sound === 'flower') for (const [i, f] of [1047, 1319, 1568].entries()) t('sine', f, f, i * 0.05, 0.12, 0.12)
  else if (sound === 'washout') for (const [i, f] of [440, 392, 330].entries()) t('triangle', f, f, i * 0.16, 0.26, 0.16)
  else {
    const notes = sound === 'hu' ? [523, 659, 784, 1047, 1319] : [440, 370, 294]
    for (const [i, f] of notes.entries()) t('triangle', f, f, i * 0.11, 0.3, 0.2)
    if (sound === 'hu') clack(0, 800, 0.6)
  }
}

/** 台灣麻將：規則、算台、電腦都在伺服器（backend/src/mahjong.rs），這裡畫牌桌、送要打哪張、要不要吃碰胡 */
export default function Mahjong() {
  const party = useParty<MjParty>('mahjong')
  const sfx = useSfx<Sound>('mahjong:sfx', 0.5, render)
  // 滑鼠點得準，預設點一下就打；手機要點兩下，免得打錯
  const [quick, setQuick] = useState(() => load('mahjong:quick', window.matchMedia('(pointer: fine)').matches))
  return (
    <PartyGame
      party={party}
      className="mj"
      shareTitle="三缺一！來打麻將"
      intro={
        <>
          十六張台灣麻將：先湊齊<strong>五組加一對</strong>
          的人胡牌。吃、碰、槓、補花、連莊拉莊都有，胡了自動算台，列出每一台怎麼來的。只用遊戲籌碼，不會算台也能玩。
        </>
      }
      hint="4 人一桌，少的用電腦補：隔壁阿嬤很穩、碰碰狂看到就碰、一條龍叔想做清一色、急驚風只求快。"
      rules={(o) => <Rules options={o} />}
      options={<Options party={party} />}
      extra={<SfxButton sfx={sfx} />}
      side={(view) => (
        <Score
          party={party}
          view={view}
          quick={quick}
          onQuick={(on) => {
            setQuick(on)
            save('mahjong:quick', on)
          }}
        />
      )}
    >
      {(view) => <Board party={party} view={view} quick={quick} play={sfx.play} />}
    </PartyGame>
  )
}

const TAI: [tai: string, names: string][] = [
  ['1', '莊家、自摸、門清、獨聽、圈風、門風、紅中／青發／白板、正花、搶槓、槓上開花、海底撈月、河底撈魚、半求人'],
  ['2', '平胡、全求人、三暗刻、花槓（春夏秋冬或梅蘭竹菊一套）；連 N 莊再加 2N'],
  ['3', '門清自摸'],
  ['4', '碰碰胡、混一色、小三元'],
  ['5', '四暗刻'],
  ['8', '清一色、大三元、小四喜、五暗刻、八仙過海、七搶一、人胡'],
  ['16', '字一色、大四喜、地胡'],
  ['24', '天胡'],
]

function Rules({ options: o }: { options: MjOptions | null }) {
  const [base, tai] = STAKES[o?.stake ?? 1]
  return (
    <>
      <strong>怎麼玩</strong>
      <ul>
        <li>每人 16 張，輪流摸一張、打一張。湊成五組加一對就胡牌：一組是三張連號（順子）或三張一樣（刻子）。</li>
        <li>別人打的牌可以拿：上家打的可以吃（湊順子），誰打的都可以碰、槓；能胡的最優先，再來是碰和槓，最後才是吃。</li>
        <li>花牌會自動補。打出去就聽牌的那幾張，上面會標「聽」。</li>
        <li>
          胡別人的牌由放槍的人付，自摸三家都付。每次付底 {base} 加每台 {tai}。
          {o?.multi === false ? '同一張牌只有順序最前面的人能胡。' : '同一張牌可以好幾個人一起胡（一炮多響）。'}
        </li>
        <li>放過能胡的牌，要等自己下次摸牌才能再胡別人的（過水）。</li>
        <li>莊家胡牌或流局（剩 16 張）就連莊，不然換下一家當莊。四家都當過莊是一圈。</li>
        <li>太久沒動作會由電腦代打，隨時可以拿回來。</li>
      </ul>
      <details className="mj-tai-table">
        <summary>台數表</summary>
        <dl>
          {TAI.map(([n, names]) => (
            <div key={n}>
              <dt>{n} 台</dt>
              <dd>{names}</dd>
            </div>
          ))}
        </dl>
      </details>
    </>
  )
}

function Options({ party }: { party: MParty }) {
  return (
    <PartyOptions party={party}>
      {(o, set, disabled) => (
        <>
          <Segmented
            label="打多久"
            value={o.rounds}
            options={[
              { value: 0, label: '一把' },
              { value: 1, label: '一圈' },
              { value: 2, label: '兩圈' },
              { value: 4, label: '四圈' },
            ]}
            onChange={(rounds) => set({ rounds })}
            disabled={disabled}
          />
          <Segmented
            label="底／台"
            value={o.stake}
            options={STAKES.map(([base, tai], value) => ({ value, label: `${base}/${tai}` }))}
            onChange={(stake) => set({ stake })}
            disabled={disabled}
          />
          <Segmented
            label="想多久"
            value={o.pace}
            options={[
              { value: 'fast', label: '10 秒' },
              { value: 'normal', label: '20 秒' },
              { value: 'slow', label: '45 秒' },
            ]}
            onChange={(pace) => set({ pace })}
            disabled={disabled}
          />
          <Segmented
            label="一炮多響"
            value={o.multi ? 'on' : 'off'}
            options={[
              { value: 'on', label: '可以' },
              { value: 'off', label: '只有一家' },
            ]}
            onChange={(v) => set({ multi: v === 'on' })}
            disabled={disabled}
          />
        </>
      )}
    </PartyOptions>
  )
}

const nameOf = (party: MParty, seat: number) => party.playerAt(seat)?.name ?? `座位 ${seat + 1}`

function Score({
  party,
  view,
  quick,
  onQuick,
}: {
  party: MParty
  view: MjView
  quick: boolean
  onQuick: (on: boolean) => void
}) {
  const [base, tai] = STAKES[view.options.stake]
  return (
    <section>
      <h3 className="party-side-title">
        籌碼（底 {base}、一台 {tai}）
      </h3>
      <Ranks
        party={party}
        winners={view.winners}
        rows={view.seats.map((s, seat) => ({
          seat,
          value: s.chips,
          text: signed(s.chips),
          note: (
            <>
              {s.wins > 0 && `贏 ${s.wins} 局 `}
              {!s.online && '離線'}
            </>
          ),
        }))}
      />
      {view.you !== null && (
        <label className="mj-quick">
          <input type="checkbox" checked={quick} onChange={(e) => onQuick(e.target.checked)} />
          點一下就打出去
        </label>
      )}
      {view.log.length > 0 && (
        <details className="mj-log">
          <summary>打過的 {view.log.length} 把</summary>
          <ol>
            {view.log.map((hand, i) => (
              <li key={i}>
                <span>{placeName(hand.place)}</span>
                {hand.winners.length === 0
                  ? '流局'
                  : hand.winners
                      .map((w) => `${nameOf(party, w.seat)} ${hand.from === null ? '自摸' : '胡'} ${w.total} 台 +${hand.delta[w.seat]}`)
                      .join('、')}
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  )
}

const CALLS: Record<Call, string> = { chi: '吃！', pon: '碰！', kong: '槓！', hu: '胡！', zimo: '自摸！', flower: '補花' }
type Shout = { id: number; seat: number; what: Call }

function Board({ party, view, quick, play }: { party: MParty; view: MjView; quick: boolean; play: (s: Sound) => void }) {
  const { subscribe } = party
  const me = view.you ?? 0
  /** 0 自己（觀戰時是第一個座位）、1 下家、2 對家、3 上家 */
  const at = (i: number) => (me + i) % 4
  const [shouts, setShouts] = useState<Shout[]>([])
  const count = useRef(0)
  /** 正在看哪種牌：桌上一樣的會亮起來 */
  const [focus, setFocus] = useState<Kind | null>(null)
  /** 這一把的結果關掉過沒有、現在是不是關著 */
  const [peek, setPeek] = useState<{ deal: number; closed: boolean } | null>(null)
  const closed = peek?.deal === view.deal && peek.closed
  const you = view.you

  useEffect(
    () =>
      subscribe((e) => {
        if (e.type === 'deal') play('deal')
        else if (e.type === 'discard') play('discard')
        else if (e.type === 'draw') {
          if (e.seat === you) play('draw')
        } else if (e.type === 'washout') play('washout')
        else {
          const id = ++count.current
          setShouts((list) => [...list, { id, seat: e.seat, what: e.what }])
          window.setTimeout(() => setShouts((list) => list.filter((s) => s.id !== id)), 1300)
          const won = e.what === 'hu' || e.what === 'zimo'
          play(won ? 'hu' : e.what === 'flower' ? 'flower' : 'call')
        }
      }),
    [subscribe, play, you],
  )
  const myTurn = view.stage === 'turn' && view.turn === you
  const asked = view.offer !== undefined
  useEffect(() => {
    if (myTurn) play('turn')
  }, [myTurn, play])
  useEffect(() => {
    if (asked) play('offer')
  }, [asked, play])

  const over = view.stage === 'result' || view.stage === 'end'
  return (
    <div className="mj-board" ref={fitBox}>
      <TileSprite />
      <Status party={party} view={view} />
      <div className="mj-table party-wide fit-grow">
        <div className={you === null ? 'mj-felt watching' : 'mj-felt'}>
          {[3, 2, 1].map((i) => (
            <Opponent key={i} party={party} view={view} seat={at(i)} place={i} />
          ))}
          <div className="mj-center">
            <div className="mj-ponds">
              {[2, 3, 1, 0].map((i) => (
                <Pond key={i} view={view} seat={at(i)} place={i} focus={focus} />
              ))}
              <Info view={view} at={at} />
            </div>
            {over && closed && (
              <button type="button" className="mj-reopen" onClick={() => setPeek({ deal: view.deal, closed: false })}>
                看結果
              </button>
            )}
          </div>
          {you === null && <Opponent party={party} view={view} seat={0} place={0} />}
          {shouts.map((s) => (
            <strong key={s.id} className={`mj-shout p${(s.seat - me + 4) % 4} ${s.what}`} aria-live="polite">
              {CALLS[s.what]}
            </strong>
          ))}
        </div>
      </div>
      {you !== null && <Mine key={view.deal} party={party} view={view} seat={you} quick={quick} onFocus={setFocus} focus={focus} />}
      {over && view.result && !closed && (
        <Result party={party} view={view} again={peek?.deal === view.deal} onClose={() => setPeek({ deal: view.deal, closed: true })} />
      )}
    </div>
  )
}

function Status({ party, view }: { party: MParty; view: MjView }) {
  const name = (seat: number) => (seat === view.you ? '你' : nameOf(party, seat))
  /** 名字和動詞之間：「你胡了」、「阿嬤 胡了」 */
  const space = (seats: number[]) => (seats.at(-1) === view.you ? '' : ' ')
  /** 接動詞用的：「你打了」、「阿嬤 打了」 */
  const who = (seat: number) => (seat === view.you ? '你' : `${nameOf(party, seat)} `)
  const { stage } = view
  let text: ReactNode = `第 ${view.deal} 把：${placeName(view.place)}`
  let tone: 'ok' | 'danger' | 'accent' | undefined
  if (stage === 'turn') {
    text = view.turn === view.you ? '輪到你，打一張牌' : `輪到 ${name(view.turn)}`
    if (view.turn === view.you) tone = 'accent'
  } else if (stage === 'claim' || stage === 'pause') {
    text = view.last ? `${who(view.last.seat)}打了${tileName(view.last.tile)}` : text
    if (view.offer) {
      text = `${who(view.last?.seat ?? 0)}打了${tileName(view.last?.tile ?? 0)}，要拿嗎？`
      tone = 'accent'
    }
  } else if (stage === 'end') {
    text = view.winners.length === 0 ? '打完了，四家平手' : `打完了，${view.winners.map(name).join('、')}${space(view.winners)}贏最多`
    tone = view.you === null || view.winners.includes(view.you) ? 'ok' : undefined
  } else if (stage === 'result') {
    const r = view.result
    const mine = view.you === null ? 0 : (r?.delta[view.you] ?? 0)
    text = r?.winners.length ? `${r.winners.map((w) => name(w.seat)).join('、')}${space(r.winners.map((w) => w.seat))}胡了` : '流局，莊家連莊'
    tone = mine > 0 ? 'ok' : mine < 0 ? 'danger' : undefined
  }
  const timed = stage === 'turn' || view.offer !== undefined
  return (
    <StatusLine tone={tone}>
      {text}
      {timed && (
        <>
          ・<Countdown ms={view.endsIn} stamp={view} />
        </>
      )}
    </StatusLine>
  )
}

/** 桌子中間：第幾局、剩幾張，四邊是各家的風，亮的是現在輪到的人 */
function Info({ view, at }: { view: MjView; at: (i: number) => number }) {
  const [round, hand, streak] = view.place
  const active = view.stage === 'turn' ? view.turn : null
  return (
    <div className="mj-info">
      <strong>
        {WINDS[round]}風{WINDS[hand]}局
      </strong>
      <span className="mj-left">
        剩 <b>{view.left}</b> 張
      </span>
      {streak > 0 && <span className="mj-streak">連 {streak}</span>}
      {[0, 1, 2, 3].map((i) => (
        <i key={i} className={`p${i}${active === at(i) ? ' on' : ''}`}>
          {WINDS[view.seats[at(i)].wind]}
        </i>
      ))}
    </div>
  )
}

function Chip({ party, view, seat }: { party: MParty; view: MjView; seat: number }) {
  const s = view.seats[seat]
  const on = view.stage === 'turn' && view.turn === seat
  return (
    <div className={on ? 'mj-chip on' : 'mj-chip'}>
      <b className={seat === view.dealer ? 'mj-wind dealer' : 'mj-wind'} title={seat === view.dealer ? '莊家' : undefined}>
        {seat === view.dealer ? '莊' : WINDS[s.wind]}
      </b>
      <span className="mj-name">{seat === view.you ? '你' : nameOf(party, seat)}</span>
      {(s.away || !s.online) && (
        <span title="電腦代打中" aria-label="電腦代打中">
          🤖
        </span>
      )}
      <span className="mj-chips">{signed(s.chips)}</span>
    </div>
  )
}

function Melds({ melds, flowers, own }: { melds: MeldWire[]; flowers: Kind[]; own?: boolean }) {
  if (melds.length + flowers.length === 0) return null
  return (
    <div className="mj-melds">
      {melds.map((m, i) => {
        const tiles = m.tiles ?? [null, null, null, null]
        // 暗槓：自己的看得到最上面那張，其他蓋著
        const hidden = m.kind === 'hidden' && own
        return (
          <span key={i} className="mj-meld">
            {tiles.slice(0, 3).map((k, j) => (
              <Tile key={j} kind={hidden ? null : k} />
            ))}
            {tiles.length > 3 && <Tile kind={tiles[3]} className="over" />}
          </span>
        )
      })}
      {flowers.length > 0 && (
        <span className="mj-meld flowers">
          {flowers.map((k) => (
            <Tile key={k} kind={k} />
          ))}
        </span>
      )}
    </div>
  )
}

function Opponent({ party, view, seat, place }: { party: MParty; view: MjView; seat: number; place: number }) {
  const s = view.seats[seat]
  return (
    <div className={`mj-opponent p${place}`}>
      <Chip party={party} view={view} seat={seat} />
      <div className="mj-backs" role="img" aria-label={`手上 ${s.count} 張`}>
        {Array.from({ length: s.count }, (_, i) =>
          s.hand ? <Tile key={i} kind={s.hand[i]} /> : <i key={i} className={i === s.count - 1 && s.count % 3 === 2 ? 'new' : undefined} />,
        )}
      </div>
      <Melds melds={s.melds} flowers={s.flowers} />
    </div>
  )
}

function Pond({ view, seat, place, focus }: { view: MjView; seat: number; place: number; focus: Kind | null }) {
  const s = view.seats[seat]
  const last = view.last?.seat === seat && view.last.tile === s.discards.at(-1) ? s.discards.length - 1 : -1
  return (
    <div className={`mj-pond p${place}`} aria-label={`打出 ${s.discards.length} 張`}>
      {s.discards.map((k, i) => (
        <Tile key={i} kind={k} className={[i === last && 'last', k === focus && 'same'].filter(Boolean).join(' ')} />
      ))}
    </div>
  )
}

function Waits({ waits, label }: { waits: Wait[]; label: string }) {
  return (
    <p className="mj-waits">
      <strong>{label}</strong>
      {waits.map(([kind, left, tai]) => (
        <span key={kind} className={left === 0 ? 'none' : undefined}>
          <Tile kind={kind} />
          <small>
            剩 {left} 張
            <br />
            {tai} 台
          </small>
        </span>
      ))}
    </p>
  )
}

/** 自己這邊：吃碰的牌、可以做的事、手牌 */
function Mine({
  party,
  view,
  seat,
  quick,
  focus,
  onFocus,
}: {
  party: MParty
  view: MjView
  seat: number
  quick: boolean
  focus: Kind | null
  onFocus: (kind: Kind | null) => void
}) {
  const { act } = party
  const s = view.seats[seat]
  const hand = view.hand ?? []
  const drawn = view.drawn ?? null
  const myTurn = view.stage === 'turn' && view.turn === seat
  /** 剛摸的那張放在最右邊，其他由小到大 */
  const tiles = [...hand]
  if (drawn !== null) tiles.splice(tiles.lastIndexOf(drawn), 1)
  if (drawn !== null) tiles.push(drawn)
  const stamp = `${view.deal}-${tiles.join()}`
  const [picked, setPicked] = useState<{ stamp: string; index: number } | null>(null)
  const index = picked?.stamp === stamp ? picked.index : null
  // 連點兩下不要送兩次
  const sentAt = useRef(0)
  const send = useCallback(
    (action: MjAction) => {
      const now = performance.now()
      if (now - sentAt.current < 350) return
      sentAt.current = now
      act(action)
    },
    [act],
  )
  const discard = (kind: Kind) => {
    setPicked(null)
    onFocus(null)
    send({ type: 'discard', tile: kind })
  }
  const ready = new Map(view.own?.ready)
  const looking = index === null ? focus : tiles[index]
  const canWin = myTurn && !!view.own?.hu
  const waits = canWin ? undefined : myTurn ? (looking === null ? undefined : ready.get(looking)) : view.waits
  let hint = ''
  if (canWin) hint = '不想胡就打一張'
  else if (myTurn) hint = ready.size > 0 ? '有標「聽」的，打出去就聽牌' : quick ? '點一張牌打出去' : '點兩下打出去'
  else if (view.stage === 'deal') hint = '發牌、補花…'
  else if (view.stage === 'claim') hint = '等大家決定要不要拿'

  return (
    <div className="mj-mine">
      <div className="mj-mine-top">
        <Chip party={party} view={view} seat={seat} />
        <Melds melds={s.melds} flowers={s.flowers} own />
      </div>
      <div className="mj-actions">
        {s.away ? (
          <>
            <span>電腦正在幫你打</span>
            <button type="button" onClick={() => send({ type: 'back' })}>
              我回來了
            </button>
          </>
        ) : view.offer && view.last ? (
          <Offer key={`${view.last.seat}-${view.last.tile}-${view.left}`} view={view} tile={view.last.tile} send={send} />
        ) : (
          <>
            {canWin && (
              <button type="button" className="mj-hu" onClick={() => send({ type: 'hu' })}>
                自摸
              </button>
            )}
            {view.own?.kongs.map((k) => (
              <button key={k} type="button" className="secondary" onClick={() => send({ type: 'kong', tile: k })}>
                槓 <Tile kind={k} />
              </button>
            ))}
            {myTurn && index !== null && !quick && (
              <button type="button" onClick={() => discard(tiles[index])}>
                打 <Tile kind={tiles[index]} />
              </button>
            )}
            {waits && waits.length > 0 ? (
              <Waits waits={waits} label={myTurn ? '打了聽' : '聽'} />
            ) : (
              <span className="muted">{hint}</span>
            )}
          </>
        )}
        {(myTurn || view.offer) && view.endsIn !== null && <TimeBar key={`${view.stage}-${view.left}-${s.melds.length}`} ms={view.endsIn} total={view.time} />}
      </div>
      <div className="mj-hand" role="group" aria-label="你的手牌">
        {tiles.map((kind, i) => {
          const cls = [
            'mj-tile',
            i === index && 'picked',
            drawn !== null && i === tiles.length - 1 && 'drawn',
            myTurn && !canWin && ready.has(kind) && 'ready',
            i !== index && kind === looking && 'same',
          ]
          return (
            <button
              key={i}
              type="button"
              className={cls.filter(Boolean).join(' ')}
              aria-label={tileName(kind)}
              aria-pressed={i === index}
              onPointerEnter={(e) => e.pointerType === 'mouse' && onFocus(kind)}
              onPointerLeave={(e) => e.pointerType === 'mouse' && onFocus(null)}
              onClick={() => {
                if (myTurn && (quick || i === index)) discard(kind)
                else {
                  setPicked(i === index ? null : { stamp, index: i })
                  onFocus(i === index ? null : kind)
                }
              }}
            >
              <TileFace kind={kind} />
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** 還剩多少時間的細條 */
function TimeBar({ ms, total }: { ms: number; total: number }) {
  return <i className="mj-time" style={{ '--from': ms / Math.max(1, total), '--ms': `${ms}ms` } as CSSProperties} aria-hidden />
}

/** 別人打的牌可以怎麼拿 */
function Offer({ view, tile, send }: { view: MjView; tile: Kind; send: (action: MjAction) => void }) {
  const offer = view.offer!
  const tai = view.waits?.find(([kind]) => kind === tile)?.[2]
  return (
    <div className="mj-offer" role="group" aria-label="要不要拿這張牌">
      {offer.hu && (
        <button type="button" className="mj-hu" onClick={() => send({ type: 'hu' })}>
          胡{tai !== undefined && <small>{tai} 台</small>}
        </button>
      )}
      {offer.kong && (
        <button type="button" onClick={() => send({ type: 'kong' })}>
          槓
        </button>
      )}
      {offer.pon && (
        <button type="button" onClick={() => send({ type: 'pon' })}>
          碰
        </button>
      )}
      {offer.chi.map((low) => (
        <button key={low} type="button" className="secondary mj-chi" onClick={() => send({ type: 'chi', low })}>
          吃
          {[low, low + 1, low + 2].map((k) => (
            <Tile key={k} kind={k} className={k === tile ? 'taken' : undefined} />
          ))}
        </button>
      ))}
      <button type="button" className="secondary" onClick={() => send({ type: 'pass' })}>
        過
      </button>
    </div>
  )
}

/** 手機上胡的牌一排放幾張：11 張以內放一排，再多就平分成兩排 */
const perRow = (n: number) => (n > 11 ? Math.ceil(n / 2) : n)

/** 一把結束：誰胡了、幾台怎麼來的、籌碼變化 */
function Result({ party, view, again, onClose }: { party: MParty; view: MjView; again: boolean; onClose: () => void }) {
  const r = view.result!
  const name = (seat: number) => (seat === view.you ? '你' : nameOf(party, seat))
  // 蓋好之後底下的牌桌可以縮小，讓「再來一局」那條也放得進畫面（CSS 的 .settled）
  const [settled, setSettled] = useState(again)
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(true), 1000)
    return () => window.clearTimeout(timer)
  }, [])
  const [base, unit] = STAKES[view.options.stake]
  const me = view.you === null ? null : view.seats[view.you]
  const waiting = view.seats.filter((s, i) => !s.ready && s.online && !s.away && !party.playerAt(i)?.bot).length
  return (
    <section className={`mj-result${again ? ' again' : ''}${settled ? ' settled' : ''}`} aria-label="這一把的結果">
      <div className="mj-result-body">
        {r.winners.length === 0 && (
          <>
            <h3>流局</h3>
            <p className="muted">剩 16 張沒有人胡，莊家連莊。</p>
          </>
        )}
        {r.winners.map((w) => {
          const s = view.seats[w.seat]
          const hand = [...(s.hand ?? [])]
          if (r.from === null && w.tile !== null) hand.splice(hand.lastIndexOf(w.tile), 1)
          return (
            <article key={w.seat}>
              <h3>
                {w.seat === view.you ? '你' : `${name(w.seat)} `}
                {r.from !== null && w.tile !== null ? (
                  <>
                    胡了{name(r.from)}的{tileName(w.tile)}
                  </>
                ) : w.tile !== null ? (
                  '自摸！'
                ) : (
                  w.tai[0]?.[0]
                )}
              </h3>
              <p className="mj-sum">
                共 <b>{w.total}</b> 台：底 {base}＋{w.total}×{unit}＝{base + w.total * unit}
                {r.from === null && (w.seat === view.dealer ? '，三家都付' : '，三家都付，莊家多付莊家的台')}
              </p>
              <div className="mj-win-hand">
                <Melds melds={s.melds} flowers={s.flowers} />
                <span className="mj-meld mj-win-tiles" style={{ '--row': perRow(hand.length + 1) } as CSSProperties}>
                  {hand.map((k, i) => (
                    <Tile key={i} kind={k} />
                  ))}
                  {w.tile !== null && <Tile kind={w.tile} className="last" />}
                </span>
              </div>
              <ul className="mj-tai">
                {w.tai.map(([what, n], i) => (
                  <li key={i}>
                    {what} <b>{n}</b>
                  </li>
                ))}
                {w.tai.length === 0 && <li>沒有台，只算底</li>}
              </ul>
            </article>
          )
        })}
        <ul className="mj-delta">
          {view.seats.map((s, seat) => (
            <li key={seat} className={seat === view.you ? 'me' : undefined}>
              <span>{name(seat)}</span>
              <b className={r.delta[seat] > 0 ? 'up' : r.delta[seat] < 0 ? 'down' : undefined}>{signed(r.delta[seat])}</b>
              <small>共 {signed(s.chips)}</small>
            </li>
          ))}
        </ul>
      </div>
      <div className="mj-result-buttons">
        <button type="button" className="secondary" onClick={onClose}>
          看牌桌
        </button>
        {view.stage === 'result' && me && (
          <button type="button" disabled={me.ready} onClick={() => party.act({ type: 'ready' })}>
            {me.ready ? `等 ${waiting} 個人` : '下一把'}（<Countdown ms={view.endsIn} stamp={view} />）
          </button>
        )}
      </div>
    </section>
  )
}
