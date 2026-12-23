import { useEffect, useRef, useState, type ReactNode } from 'react'
import { loadFont } from '../../kit/canvas'
import { statusOf, useRunning, useSessionValue, type Session } from '../claude/session'
import Terminal from '../claude/Terminal'
import { CloseIcon, MaximizeIcon, MinimizeIcon } from '../windows/icons'
import Changes from './Changes'
import Chat from './Chat'
import { createBots, createWorktree, createWorktrees, type Agent } from './data'
import { useChanges } from './edits'
import { AgentIcon, Avatar, Icon, StatusIcon } from './icons'
import ServerLog from './ServerLog'
import Sidebar from './Sidebar'
import Source from './Source'
import './orca.css'

/** 中間那一格在看什麼；窄螢幕沒有右邊的格子，差異和伺服器紀錄也放在這裡 */
type Pane = { kind: 'agent'; index: number } | { kind: 'bot' | 'changes' | 'server' }

/** 工作樹最多幾個，再多就把最舊的收掉 */
const MOST = 8

/** 一次開好幾個代理的 IDE：每個代理都真的一直在演，選哪個就看哪個 */
export default function Orca({ onExit }: { onExit: () => void }) {
  const [trees, setTrees] = useState(createWorktrees)
  const [bots] = useState(createBots)
  const [added, setAdded] = useState(0)
  const [treeId, setTreeId] = useState(() => trees[0].id)
  const [botId, setBotId] = useState<string | null>(null)
  const [pane, setPane] = useState<Pane>({ kind: 'agent', index: 0 })
  /** 使用者自己開關過側邊欄；null 是照螢幕寬度決定 */
  const [side, setSide] = useState<boolean | null>(null)

  const tree = trees.find((t) => t.id === treeId) ?? trees[0]
  const files = useChanges(tree.agents)
  const bot = bots.find((b) => b.id === botId)

  useEffect(() => {
    void loadFont("500 14px 'Geist'", 'Orca', 'Geist:wght@400..600')
  }, [])

  function addTree(select: boolean) {
    const fresh = createWorktree(added)
    setAdded(added + 1)
    const extra = trees.length >= MOST ? trees.find((t, i) => i > 0 && t.id !== treeId) : undefined
    setTrees([...trees.filter((t) => t !== extra), fresh])
    setTimeout(() => setTrees((all) => all.map((t) => (t.id === fresh.id ? { ...t, creating: false } : t))), 2600)
    if (select) openTree(fresh.id)
  }
  // 沒人動的時候，過一陣子自己多一個
  const grow = useRef(() => {})
  useEffect(() => {
    grow.current = () => {
      if (trees.length < 6) addTree(false)
    }
  })
  useEffect(() => {
    const timer = setInterval(() => grow.current(), 45_000)
    return () => clearInterval(timer)
  }, [])

  function openTree(id: string, index = 0) {
    setTreeId(id)
    setPane({ kind: 'agent', index })
    closeDrawer()
  }
  function openBot(id: string) {
    setBotId(id)
    setPane({ kind: 'bot' })
    closeDrawer()
  }
  const closeDrawer = () => setSide((s) => (s && !wide() ? null : s))
  const toggleSide = () => setSide((s) => !(s ?? wide()))

  const agent = tree.agents[pane.kind === 'agent' ? Math.min(pane.index, tree.agents.length - 1) : 0]
  const sessions: [string, Session][] = [...trees.filter((t) => !t.creating).flatMap((t) => t.agents), ...bots].map((x) => [x.id, x.session])

  return (
    <div className="busy-sham or-app" data-side={side === null ? undefined : side ? 'open' : 'closed'}>
      {sessions.map(([id, session]) => (
        <Run key={id} session={session} />
      ))}
      <Sidebar trees={trees} bots={bots} treeId={tree.id} botId={pane.kind === 'bot' ? botId : null} onTree={openTree} onBot={openBot} onAdd={() => addTree(true)} onToggle={toggleSide} />
      <button type="button" className="or-shade-off" tabIndex={-1} aria-label="關掉側邊欄" onClick={() => setSide(null)} />

      <div className="or-main">
        <div className="or-bar or-tabs">
          <button type="button" className="or-icon or-open-side" aria-label="打開側邊欄" onClick={toggleSide}>
            <Icon name="panel" />
          </button>
          {tree.agents.map((a, i) => (
            <AgentTab key={a.id} agent={a} on={a === agent && pane.kind === 'agent'} onOpen={() => setPane({ kind: 'agent', index: i })} />
          ))}
          {bot && (
            <Tab on={pane.kind === 'bot'} onOpen={() => setPane({ kind: 'bot' })} onClose={() => (setBotId(null), setPane({ kind: 'agent', index: 0 }))}>
              <Avatar id={bot.id} />
              <span>{bot.name}</span>
            </Tab>
          )}
          <Tab className="narrow" on={pane.kind === 'changes'} onOpen={() => setPane({ kind: 'changes' })}>
            <Icon name="compare" size={15} />
            <span>All Changes</span>
          </Tab>
          <Tab className="narrow" on={pane.kind === 'server'} onOpen={() => setPane({ kind: 'server' })}>
            <Icon name="terminal" size={15} />
            <span>Terminal</span>
          </Tab>
          <button type="button" className="or-icon" aria-label="新增一個工作樹" onClick={() => addTree(true)}>
            <Icon name="plus" />
          </button>
        </div>
        <div className="or-pane">
          {pane.kind === 'changes' ? (
            <Changes key={tree.id} files={files} />
          ) : pane.kind === 'server' ? (
            <ServerLog files={files.map((f) => f.path)} />
          ) : pane.kind === 'bot' && bot ? (
            <Chat key={bot.id} session={bot.session} model="opus-5.6" />
          ) : tree.creating ? (
            <p className="or-creating">
              <StatusIcon status="busy" />
              Creating worktree…
            </p>
          ) : agent.kind === 'claude' ? (
            <Terminal key={agent.id} session={agent.session} cwd={`~/orca/${tree.branch}`} autoFocus onExit={onExit} />
          ) : (
            <Chat key={agent.id} session={agent.session} model={agent.model} />
          )}
        </div>
        <div className="or-bar or-tabs or-lower">
          <Tab on>
            <Icon name="terminal" size={15} />
            <span>Terminal</span>
          </Tab>
          <span className="or-icon" aria-hidden="true">
            <Icon name="plus" />
          </span>
        </div>
        <div className="or-pane or-lower">
          <ServerLog key={tree.id} files={files.map((f) => f.path)} />
        </div>
      </div>

      <div className="or-main or-second">
        <div className="or-bar or-tabs">
          <Tab on>
            <Icon name="compare" size={15} />
            <span>All Changes</span>
          </Tab>
          <span className="or-icon" aria-hidden="true">
            <Icon name="plus" />
          </span>
        </div>
        <div className="or-pane">
          <Changes key={tree.id} files={files} />
        </div>
      </div>
      <Source key={tree.id} tree={tree} files={files} />
      <Usage />

      <span className="cl-controls or-controls">
        <span aria-hidden="true">
          <MinimizeIcon />
        </span>
        <span aria-hidden="true">
          <MaximizeIcon />
        </span>
        <button type="button" className="sham-exit" onClick={onExit} aria-label="離開">
          <CloseIcon />
        </button>
      </span>
    </div>
  )
}

/** 跟 orca.css 裡側邊欄會變成抽屜的寬度一樣 */
const wide = () => matchMedia('(min-width: 700px)').matches

function Run({ session }: { session: Session }) {
  useRunning(session)
  return null
}

function Tab({ on, onOpen, onClose, className = '', children }: { on: boolean; onOpen?: () => void; onClose?: () => void; className?: string; children: ReactNode }) {
  return (
    <span className={`or-tab ${className}`} data-on={on || undefined}>
      <button type="button" onClick={onOpen} aria-current={on || undefined}>
        {children}
      </button>
      {onClose ? (
        <button type="button" className="or-tab-close" aria-label="關掉" onClick={onClose}>
          <Icon name="close" size={13} />
        </button>
      ) : (
        on && (
          <i aria-hidden="true">
            <Icon name="close" size={13} />
          </i>
        )
      )}
    </span>
  )
}

function AgentTab({ agent, on, onOpen }: { agent: Agent; on: boolean; onOpen: () => void }) {
  const status = useSessionValue(agent.session, statusOf)
  const title = useSessionValue(agent.session, (v) => v.title)
  return (
    <Tab on={on} onOpen={onOpen}>
      <StatusIcon status={status} />
      <AgentIcon kind={agent.kind} size={15} />
      <span>{title}</span>
    </Tab>
  )
}

/** 最下面一排：額度用了多少，會慢慢變多 */
function Usage() {
  const [used, setUsed] = useState([59, 33, 21])
  useEffect(() => {
    const timer = setInterval(() => setUsed((all) => all.map((n) => (Math.random() < 0.3 ? (n >= 100 ? 1 : n + 1) : n))), 15_000)
    return () => clearInterval(timer)
  }, [])
  return (
    <footer className="or-usage" aria-hidden="true">
      Used
      {(['claude', 'duck', 'intern'] as const).map((kind, i) => (
        <span key={kind}>
          <AgentIcon kind={kind} size={14} />
          {used[i]}%
        </span>
      ))}
      <Icon name="refresh" size={13} />
    </footer>
  )
}
