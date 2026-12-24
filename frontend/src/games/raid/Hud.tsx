import { useEffect, useRef } from 'react'
import type { HudFrame, HudMark } from './game'
import { ATTACKS, CLASSES, FOES, formatTime, type ClassId, type Foe } from './spec'

/**
 * 對戰中的儀表：首領的血和韌性、正在出的招、隊伍的血量、自己的血、衝刺次數、四招的冷卻、準星、
 * 「跳！」「躲進結界！」這類警告、救人的提示，還有跟著場景的標記（隊友的名字、倒下的人、安全結界）。
 * 每一格直接改 DOM，不經過 React。
 */

const STATUS = [
  { icon: '🔥', label: '灼燒' },
  { icon: '❄️', label: '冰霜' },
  { icon: '⚡', label: '感電' },
  { icon: '💢', label: '易傷' },
  { icon: '🐌', label: '遲緩' },
  { icon: '🎯', label: '雷印' },
]
const ALERTS = {
  jump: '跳！',
  move: '離開紅圈！',
  shelter: '快躲進結界！',
  lamp: '擠到燈下！',
  palm: '往掌心衝！',
  mid: '站到祂們中間！',
  out: '衝出去！',
  run: '一直跑，別停！',
  eye: '打碎那隻眼睛！',
} as const
const MARK_ICON = { ally: '', down: '🕯️', safe: '🛡️', lamp: '🏮', add: '💠', dew: '💧', weak: '', eye: '' } as const
const MARK_LABEL = { ally: '', down: '', safe: '結界', lamp: '燈下', add: '星屑', dew: '', weak: '', eye: '眼睛' } as const
const KEYS = ['左鍵', 'Q', 'E', 'R']
const MARKS = 12
const whole = (n: number) => Math.round(n).toLocaleString('en-US')

export function Hud({
  register,
  names,
  foe,
  touch,
  watching,
  dummy,
}: {
  /** 登記每一格要呼叫的函式 */
  register: (draw: ((f: HudFrame) => void) | null) => void
  names: string[]
  /** 打的是哪一隻 */
  foe: Foe
  touch: boolean
  /** 觀戰中（沒有自己的角色） */
  watching: boolean
  /** 木樁練習：右上多一塊自己打了多少的統計，首領的階段那一格改寫「木樁」 */
  dummy: boolean
}) {
  const root = useRef<HTMLDivElement>(null)
  const def = FOES[foe]
  const namesRef = useRef(names)
  useEffect(() => {
    namesRef.current = names
  }, [names])

  useEffect(() => {
    const el = root.current
    if (!el) return
    const q = <T extends HTMLElement>(sel: string) => el.querySelector<T>(sel)
    const all = <T extends HTMLElement>(sel: string) => Array.from(el.querySelectorAll<T>(sel))
    const boss = q('.raid-boss')
    const bossHp = q('.raid-boss-hp > i')
    const bossLag = q('.raid-boss-hp > b')
    const bossText = q('.raid-boss-num')
    const bossPhase = q('.raid-boss-phase')
    const stagger = q('.raid-stagger')
    const staggerFill = q('.raid-stagger > i')
    const staggerText = q('.raid-stagger > span')
    const statuses = all('.raid-status > span')
    const stars = q('.raid-stars')
    const starFills = all('.raid-stars b')
    const atk = q('.raid-atk')
    const atkName = q('.raid-atk strong')
    const atkHint = q('.raid-atk span')
    const atkFill = q('.raid-atk > i')
    const clock = q('.raid-time')
    const party = all('.raid-party > li')
    const me = q('.raid-me')
    const meHp = q('.raid-me-hp > i')
    const meShield = q('.raid-me-hp > b')
    const meText = q('.raid-me-hp > span')
    const dashes = all('.raid-dashes > i')
    const slots = all('.raid-slot')
    const cross = q('.raid-cross')
    const alert = q('.raid-alert')
    const revive = q('.raid-revive')
    const reviveText = q('.raid-revive span')
    const reviveFill = q('.raid-revive i')
    const fallen = q('.raid-fallen')
    const fallenText = q('.raid-fallen span')
    const fallenFill = q('.raid-fallen i')
    const marks = all('.raid-mark')
    const tally = q('.raid-tally')
    const tallyTotal = q('.raid-tally-total')
    const tallyDps = q('.raid-tally-dps')
    const tallyTop = q('.raid-tally-top')
    const tallyNote = q('.raid-tally-note')

    // 只在值變了才動 DOM
    const last = new Map<string, string>()
    const put = (key: string, value: string, apply: (v: string) => void) => {
      if (last.get(key) === value) return
      last.set(key, value)
      apply(value)
    }
    const text = (node: HTMLElement | null, key: string, value: string) => node && put(key, value, (v) => (node.textContent = v))
    const cls = (node: HTMLElement | null, key: string, value: string) => node && put(key, value, (v) => (node.className = v))
    const scale = (node: HTMLElement | null, key: string, k: number) =>
      node && put(key, Math.max(0, Math.min(1, k)).toFixed(3), (v) => (node.style.transform = `scaleX(${v})`))
    const show = (node: HTMLElement | null, key: string, on: boolean) => node && put(key, on ? '1' : '0', (v) => (node.hidden = v === '0'))

    let lag = 1
    let lagAt = 0
    /** 招式提示的下緣（從畫面最上面算） */
    let under = 0

    const draw = (f: HudFrame) => {
      const fighting = f.phase === 'battle' || f.phase === 'countdown'
      show(el, 'root', fighting)
      if (!fighting) return
      const b = f.boss
      const hp = b.hp / Math.max(1, b.maxHp)
      // 白色的殘影慢慢追上紅色的血條
      const now = performance.now()
      if (hp > lag) lag = hp
      else if (now - lagAt > 16) lag += (hp - lag) * 0.04
      lagAt = now
      scale(bossHp, 'bossHp', hp)
      scale(bossLag, 'bossLag', lag)
      text(bossText, 'bossText', `${Math.ceil(hp * 100)}%`)
      text(bossPhase, 'bossPhase', dummy ? '木樁' : (def.phases[b.phase - 1] ?? ''))
      cls(boss, 'boss', `raid-boss p${b.phase}${b.immune ? ' immune' : ''}${b.exposed ? ' exposed' : ''}${b.staggerLeft > 0 ? ' staggered' : ''}`)
      scale(staggerFill, 'stagger', b.staggerLeft > 0 ? b.staggerLeft / 6.5 : b.stagger / Math.max(1, b.staggerMax))
      text(staggerText, 'staggerText', b.staggerLeft > 0 ? `${def.stagger[2]} ${b.staggerLeft.toFixed(1)}` : b.open !== '' ? b.open : b.immune ? '無法傷害' : '韌性')
      cls(stagger, 'staggerCls', `raid-stagger${b.staggerLeft > 0 ? ' broken' : ''}`)
      // 參環上的三顆星：碎了的是空的；打得痛的時候亮起來
      show(stars, 'stars', b.stars !== null)
      if (b.stars) {
        cls(stars, 'starsCls', `raid-stars${b.starsOpen ? ' open' : ''}`)
        for (let i = 0; i < starFills.length; i++) put(`star${i}`, Math.max(0, Math.min(1, b.stars[i] ?? 0)).toFixed(2), (v) => (starFills[i].style.transform = `scale(${v})`))
      }
      for (let i = 0; i < statuses.length; i++) {
        const left = b.status[i]
        show(statuses[i], `st${i}`, left > 0)
        if (left > 0) text(statuses[i].lastElementChild as HTMLElement, `stn${i}`, String(Math.ceil(left)))
      }
      show(atk, 'atk', b.atk !== null)
      if (b.atk) {
        text(atkName, 'atkName', ATTACKS[b.atk].name)
        text(atkHint, 'atkHint', b.left >= 0 ? `${ATTACKS[b.atk].hint} ${b.left.toFixed(1)} 秒` : ATTACKS[b.atk].hint)
        scale(atkFill, 'atkFill', b.atkK)
        cls(atk, 'atkCls', `raid-atk${b.atk === 'nova' || b.atk === 'night' || b.atk === 'dawn' ? ' nova' : ''}`)
        put('under', `${atk?.className} ${b.status.some((s) => s > 0)} ${innerWidth} ${innerHeight}`, () => (under = (atk?.getBoundingClientRect().bottom ?? 0) - el.getBoundingClientRect().top))
      }
      text(clock, 'clock', f.clock < 0 ? '準備' : formatTime(f.clock))

      // 隊伍
      for (let i = 0; i < party.length; i++) {
        const s = f.seats[i]
        const li = party[i]
        show(li, `p${i}`, s !== undefined)
        if (!s) continue
        cls(li, `pc${i}`, `${s.cls}${s.down ? ' down' : ''}${i === f.me ? ' me' : ''}${s.ult >= 100 ? ' ult' : ''}`)
        text(li.querySelector('.raid-party-icon'), `pi${i}`, s.down ? '🕯️' : CLASSES[s.cls].icon)
        text(li.querySelector('.raid-party-name'), `pn${i}`, namesRef.current[i] ?? `法師 ${i + 1}`)
        scale(li.querySelector('.raid-party-hp > i'), `ph${i}`, s.hp / Math.max(1, s.maxHp))
        scale(li.querySelector('.raid-party-hp > b'), `ps${i}`, s.shield / 60)
        scale(li.querySelector('.raid-party-ult > i'), `pu${i}`, s.down ? s.revive : s.ult / 100)
      }

      // 自己
      const mine = f.me !== null ? f.seats[f.me] : undefined
      show(me, 'me', mine !== undefined)
      if (mine) {
        cls(me, 'meCls', `raid-me ${f.cls}${f.down ? ' down' : ''}${mine.hp / Math.max(1, mine.maxHp) < 0.3 ? ' low' : ''}`)
        scale(meHp, 'meHp', mine.hp / Math.max(1, mine.maxHp))
        scale(meShield, 'meShield', mine.shield / 60)
        text(meText, 'meText', mine.shield > 0 ? `${Math.max(0, Math.round(mine.hp))} +${Math.round(mine.shield)}` : `${Math.max(0, Math.round(mine.hp))} / ${mine.maxHp}`)
        for (let i = 0; i < dashes.length; i++) scale(dashes[i], `d${i}`, f.dashes - i)
        const spells = CLASSES[f.cls].spells
        for (let i = 0; i < slots.length; i++) {
          const slot = slots[i]
          const ult = i === 3
          const left = f.cd[i]
          const ready = left <= 0
          cls(slot, `sc${i}`, `raid-slot${ready ? ' ready' : ''}${ult ? ' ult' : ''}`)
          text(slot.querySelector('.raid-slot-icon'), `si${i}`, spells[i].icon)
          text(slot.querySelector('.raid-slot-name'), `sn${i}`, spells[i].name)
          // 遮罩：冷卻還剩多少
          const k = f.cdMax[i] > 0 ? left / f.cdMax[i] : 0
          put(`sk${i}`, Math.max(0, Math.min(1, k)).toFixed(2), (v) => slot.style.setProperty('--k', v))
          // 左鍵那一招一秒左右就好，只轉遮罩、不跳數字
          text(slot.querySelector('.raid-slot-cd'), `scd${i}`, i > 0 && left > 0.05 ? (left >= 10 ? String(Math.ceil(left)) : left.toFixed(1)) : '')
        }
      }

      // 木樁練習的統計
      const d = f.dummy
      show(tally, 'tally', d.on)
      if (d.on) {
        cls(tally, 'tallyCls', `raid-tally ${f.cls}${d.live ? ' live' : ''}`)
        text(tallyTotal, 'tallyTotal', whole(d.total))
        text(tallyDps, 'tallyDps', whole(d.dps))
        text(tallyTop, 'tallyTop', whole(d.top))
        const secs = Math.round(d.secs)
        text(tallyNote, 'tallyNote', d.secs <= 0 ? '打下去就開始算' : d.live ? `這一輪 ${secs} 秒` : `這一輪 ${secs} 秒・下一下從頭算`)
      }

      // 準星
      show(cross, 'cross', mine !== undefined && !f.down && f.phase === 'battle')
      cls(cross, 'crossCls', `raid-cross on${f.aimOn}${f.hit > 0.05 ? (f.crit ? ' hit crit' : ' hit') : ''}`)

      // 警告、救人、倒下
      show(alert, 'alert', f.alert !== null && !f.down)
      if (f.alert) {
        text(alert, 'alertText', ALERTS[f.alert])
        cls(alert, 'alertCls', `raid-alert ${f.alert}`)
      }
      show(revive, 'revive', f.reviveSeat >= 0 && !f.down)
      if (f.reviveSeat >= 0) {
        const who = namesRef.current[f.reviveSeat] ?? '隊友'
        text(reviveText, 'reviveText', f.reviveK > 0.01 ? `正在救 ${who}…` : `${touch ? '按住「救人」' : '按住 F '}救 ${who}`)
        scale(reviveFill, 'reviveFill', f.reviveK)
      }
      show(fallen, 'fallen', f.down)
      if (f.down) {
        text(fallenText, 'fallenText', f.reviveK > 0.01 ? '隊友正在救你…' : f.riseIn >= 0 ? `魂火 ${Math.ceil(f.riseIn)} 秒後讓你站起來` : '等隊友靠過來救你')
        scale(fallenFill, 'fallenFill', f.reviveK)
      }

      // 跟著場景的標記
      for (let i = 0; i < marks.length; i++) {
        const m: HudMark | undefined = f.marks[i]
        const node = marks[i]
        show(node, `m${i}`, m !== undefined && m.on)
        if (!m || !m.on) continue
        // 要去的地方在畫面上面外頭：標記排在招式提示下面，不要躲在血條後面
        const y = m.off ? Math.max(m.y, under + 44) : m.y
        node.style.transform = `translate(${m.x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`
        const seat = f.seats[m.seat]
        const tone: ClassId | '' = (m.kind === 'ally' || m.kind === 'down') && seat ? seat.cls : ''
        cls(node, `mc${i}`, `raid-mark ${m.kind}${m.off ? ' off' : ''} ${tone}`)
        const label = m.kind === 'ally' || m.kind === 'down' ? (namesRef.current[m.seat] ?? '') : MARK_LABEL[m.kind]
        text(node.querySelector('.raid-mark-icon'), `mi${i}`, MARK_ICON[m.kind])
        text(node.querySelector('.raid-mark-name'), `mn${i}`, m.off && m.kind === 'ally' ? '' : label)
        scale(node.querySelector('.raid-mark-bar > i'), `mk${i}`, m.k)
        const arrow = node.querySelector<HTMLElement>('.raid-mark-arrow')
        if (arrow) put(`ma${i}`, m.off ? m.angle.toFixed(2) : 'x', (v) => (arrow.style.transform = v === 'x' ? '' : `rotate(${v}rad) translateX(26px)`))
      }
    }
    register(draw)
    return () => register(null)
  }, [register, touch, dummy, def])

  return (
    <div className={`raid-hud${watching ? ' watching' : ''}`} ref={root} hidden aria-hidden="true">
      <div className="raid-boss p1">
        <div className="raid-boss-head">
          <strong>{def.name}</strong>
          <span className="raid-boss-phase" />
          <span className="raid-stars" hidden>
            {[0, 1, 2].map((i) => (
              <i key={i}>
                <b />
              </i>
            ))}
          </span>
          <span className="raid-boss-num" />
          <span className="raid-time" />
        </div>
        <div className="raid-boss-hp">
          <b />
          <i />
          {def.ticks.map((k) => (
            <em key={k} style={{ left: `${k * 100}%` }} />
          ))}
        </div>
        <div className="raid-stagger">
          <i />
          <span>韌性</span>
        </div>
        <div className="raid-status">
          {STATUS.map((s) => (
            <span key={s.label} title={s.label} hidden>
              {s.icon}
              <small />
            </span>
          ))}
        </div>
        <div className="raid-atk" hidden>
          <i />
          <strong />
          <span />
        </div>
      </div>

      <ul className="raid-party">
        {[0, 1, 2, 3].map((i) => (
          <li key={i} hidden>
            <span className="raid-party-icon" />
            <span className="raid-party-body">
              <span className="raid-party-name" />
              <span className="raid-party-hp">
                <i />
                <b />
              </span>
              <span className="raid-party-ult">
                <i />
              </span>
            </span>
          </li>
        ))}
      </ul>

      {dummy && !watching && (
        <div className="raid-tally" hidden>
          <strong>木樁練習</strong>
          <dl>
            <div>
              <dt>
                累計<span>傷害</span>
              </dt>
              <dd className="raid-tally-total">0</dd>
            </div>
            <div>
              <dt>
                每秒<span>傷害</span>
              </dt>
              <dd className="raid-tally-dps">0</dd>
            </div>
            <div>
              <dt>
                最重<span>一擊</span>
              </dt>
              <dd className="raid-tally-top">0</dd>
            </div>
          </dl>
          <span className="raid-tally-note" />
          {!touch && <small>T 冷卻歸零・1～4 換流派</small>}
        </div>
      )}

      <div className="raid-cross on0" hidden>
        <i />
        <b />
      </div>
      <div className="raid-alert" hidden />

      <div className="raid-revive" hidden>
        <span />
        <b>
          <i />
        </b>
      </div>
      <div className="raid-fallen" hidden>
        <strong>你倒下了</strong>
        <span />
        <b>
          <i />
        </b>
      </div>

      <div className="raid-me" hidden>
        <div className="raid-dashes" title="衝刺次數">
          <i />
          <i />
          <i />
        </div>
        <div className="raid-me-hp">
          <i />
          <b />
          <span />
        </div>
        <div className="raid-slots">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="raid-slot">
              <span className="raid-slot-icon" />
              <span className="raid-slot-cd" />
              {!touch && <kbd>{KEYS[i]}</kbd>}
              <span className="raid-slot-name" />
            </div>
          ))}
        </div>
      </div>

      {Array.from({ length: MARKS }, (_, i) => (
        <div key={i} className="raid-mark" hidden>
          <span className="raid-mark-arrow" />
          <span className="raid-mark-icon" />
          <span className="raid-mark-name" />
          <span className="raid-mark-bar">
            <i />
          </span>
        </div>
      ))}
    </div>
  )
}
