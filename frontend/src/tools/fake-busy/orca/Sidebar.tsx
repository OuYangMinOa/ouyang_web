import { useEffect, useState } from 'react'
import { statusOf, useSessionValue, type Session } from '../claude/session'
import { PROJECTS, type Agent, type Bot, type Worktree } from './data'
import { AgentIcon, Avatar, Icon, StatusIcon, type IconName } from './icons'

type Props = {
  trees: Worktree[]
  bots: Bot[]
  /** 現在選的工作樹、打開的機器人 */
  treeId: string
  botId: string | null
  onTree: (id: string, agent?: number) => void
  onBot: (id: string) => void
  onAdd: () => void
  onToggle: () => void
}

const RAIL: IconName[] = ['layers', 'bell', 'list', 'calendar', 'blocks', 'more']

export default function Sidebar({ trees, bots, treeId, botId, onTree, onBot, onAdd, onToggle }: Props) {
  const [now, setNow] = useState(() => Date.now())
  const [query, setQuery] = useState('')
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 10_000)
    return () => clearInterval(timer)
  }, [])
  const hit = (...text: string[]) => text.some((t) => t.toLowerCase().includes(query.trim().toLowerCase()))

  return (
    <div className="or-side">
      <header className="or-bar or-brand">
        <b>Orca</b>
        <button type="button" className="or-icon" aria-label="收起側邊欄" onClick={onToggle}>
          <Icon name="panel" />
        </button>
        <span className="or-history" aria-hidden="true">
          <Icon name="left" />
          <Icon name="right" />
        </span>
      </header>
      <div className="or-rail" aria-hidden="true">
        {RAIL.map((name, i) => (
          <span key={name} data-on={i === 0 || undefined}>
            <Icon name={name} size={18} />
          </span>
        ))}
        <b>忙</b>
      </div>
      <div className="or-lists">
        <label className="or-search">
          <Icon name="search" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" aria-label="搜尋機器人和工作樹" />
        </label>
        <section>
          <h2>
            Bots
            <span aria-hidden="true">
              <Icon name="search" />
              <Icon name="plus" />
            </span>
          </h2>
          <ul>
            {bots
              .filter((b) => hit(b.name, b.line))
              .map((b) => (
                <li key={b.id}>
                  <BotRow bot={b} on={b.id === botId} onOpen={() => onBot(b.id)} />
                </li>
              ))}
          </ul>
        </section>
        <section>
          <h2>
            Projects
            <span>
              <i aria-hidden="true">
                <Icon name="sliders" />
              </i>
              <button type="button" className="or-icon" aria-label="新增一個工作樹" onClick={onAdd}>
                <Icon name="plus" />
              </button>
            </span>
          </h2>
          {PROJECTS.map((project, i) => (
            <div key={project}>
              <h3>
                <span className={`or-project p${i}`}>
                  <Icon name={i === 0 ? 'globe' : 'folder'} />
                </span>
                {project}
              </h3>
              <ul>
                {trees
                  .filter((t) => t.project === project && hit(t.name, t.branch, project))
                  .map((t) => (
                    <li key={t.id}>
                      <TreeCard tree={t} primary={t === trees[0]} on={t.id === treeId} now={now} onOpen={(agent) => onTree(t.id, agent)} />
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </section>
      </div>
    </div>
  )
}

/** 名字、最後一句、多久以前；忙的在轉圈，閒的在睡覺 */
function BotRow({ bot, on, onOpen }: { bot: Bot; on: boolean; onOpen: () => void }) {
  const status = useSessionValue(bot.session, statusOf)
  return (
    <button type="button" className="or-bot" data-on={on || undefined} onClick={onOpen}>
      <span className="or-face">
        <Avatar id={bot.id} />
        {status === 'done' && (
          <span>
            <Icon name="moon" size={11} />
          </span>
        )}
      </span>
      <span className="or-two">
        <b>{bot.name}</b>
        <small>{bot.line}</small>
      </span>
      <small>{bot.ago}</small>
      {status === 'busy' && <StatusIcon status="busy" />}
    </button>
  )
}

/** from 是 0 表示還沒開始過 */
const ago = (from: number, now: number) => {
  const minutes = from === 0 ? 0 : Math.floor(Math.max(0, now - from) / 60_000)
  return minutes < 1 ? 'now' : minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h`
}

function TreeCard({ tree, primary, on, now, onOpen }: { tree: Worktree; primary: boolean; on: boolean; now: number; onOpen: (agent: number) => void }) {
  // 只有第一個代理的狀態當成整張卡的狀態，跟真的一樣
  const status = useSessionValue(tree.agents[0].session, statusOf)
  if (tree.creating)
    return (
      <div className="or-card creating" data-on={on || undefined}>
        <StatusIcon status="busy" />
        <span className="or-two">
          <b>{tree.name}</b>
          <small>Creating worktree…</small>
        </span>
      </div>
    )
  return (
    <div className="or-card" data-on={on || undefined}>
      <button type="button" className="or-card-head" onClick={() => onOpen(0)}>
        <StatusIcon status={status} />
        <span>{tree.name}</span>
        {primary && <em>primary</em>}
        <code>{tree.branch}</code>
      </button>
      {tree.agents.map((a, i) => (
        <AgentRow key={a.id} agent={a} now={now} onOpen={() => onOpen(i)} />
      ))}
    </div>
  )
}

const startOf = (session: Session) => () => session.view().busy?.since ?? session.view().finished
function AgentRow({ agent, now, onOpen }: { agent: Agent; now: number; onOpen: () => void }) {
  const status = useSessionValue(agent.session, statusOf)
  const title = useSessionValue(agent.session, (v) => v.title)
  const since = useSessionValue(agent.session, startOf(agent.session))
  return (
    <button type="button" className="or-agent" onClick={onOpen}>
      <StatusIcon status={status} />
      <AgentIcon kind={agent.kind} size={14} />
      <span>{title}</span>
      <code>
        {agent.model} {ago(since, now)}
      </code>
    </button>
  )
}
