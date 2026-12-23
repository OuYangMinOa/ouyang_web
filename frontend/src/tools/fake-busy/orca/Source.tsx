import { useEffect, useState } from 'react'
import { PlusMinus } from './Changes'
import type { Worktree } from './data'
import { splitPath, type FileChange } from './edits'
import { Icon, StatusIcon, type IconName } from './icons'

const TABS: IconName[] = ['files', 'grid', 'branch', 'checks']
/** 開了 PR 之後要過的檢查和要跑幾秒 */
const CHECKS: [name: string, seconds: number][] = [
  ['lint', 6],
  ['build', 14],
  ['test (在我的電腦會過)', 23],
  ['vibes', 31],
  ['老闆看過了', Infinity],
]

/** 右邊的原始碼控制：改了哪些檔案、開 PR、檢查跑到哪 */
export default function Source({ tree, files }: { tree: Worktree; files: FileChange[] }) {
  /** 什麼時候開的 PR；沒開是 null */
  const [opened, setOpened] = useState<number | null>(null)
  const [now, setNow] = useState(0)
  useEffect(() => {
    if (opened === null) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [opened])
  const passed = opened === null ? 0 : Math.max(0, now - opened) / 1000
  const [added, removed] = [files.reduce((n, f) => n + f.added, 0), files.reduce((n, f) => n + f.removed, 0)]

  return (
    <aside className="or-source">
      <header className="or-bar" aria-hidden="true">
        {TABS.map((name) => (
          <span key={name} data-on={name === 'branch' || undefined}>
            <Icon name={name} />
          </span>
        ))}
      </header>
      <div className="or-branch">
        <p>
          <Icon name="branch" />
          <code>{tree.branch}</code>
          <Icon name="down" size={12} />
        </p>
        <p>
          <small>↑{Math.max(1, files.length)} → main</small>
          <PlusMinus added={added} removed={removed} />
        </p>
      </div>
      <button type="button" className="or-pr" disabled={opened !== null || files.length === 0} onClick={() => setOpened(Date.now())}>
        <Icon name="compare" size={15} />
        {opened === null ? 'Create PR' : `${tree.name} #${419 + tree.name.length}`}
      </button>
      {opened !== null && (
        <section>
          <h2>
            Checks <span>{CHECKS.filter((c) => passed > c[1]).length}/{CHECKS.length}</span>
          </h2>
          <ul>
            {CHECKS.map(([name, seconds]) => (
              <li key={name}>
                <StatusIcon status={passed > seconds ? 'done' : 'busy'} />
                <span>{name}</span>
                <small>{passed > seconds ? `${seconds}s` : seconds === Infinity ? 'Waiting' : ''}</small>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <h2>
          Files <span>{files.length}</span>
        </h2>
        <ul>
          {files.map((f) => {
            const [name, folder] = splitPath(f.path)
            return (
              <li key={f.path} className={f.status}>
                <Icon name="code" size={15} />
                <span>
                  {name} <small>{folder}</small>
                </span>
                <PlusMinus added={f.added} removed={f.removed} />
                <b>{f.status}</b>
              </li>
            )
          })}
        </ul>
      </section>
    </aside>
  )
}
