import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { CodeLine } from '../CodeLine'
import { changedRanges, type DiffRow } from '../code'
import type { FileChange } from './edits'
import { Icon } from './icons'

/** 所有改過的檔案，一個接一個；有新的修改就捲過去 */
export default function Changes({ files }: { files: FileChange[] }) {
  /** 收起來的檔案 */
  const [folded, setFolded] = useState<string[]>([])
  const box = useRef<HTMLDivElement>(null)
  const newest = files.at(-1)?.hunks.at(-1)?.id
  const count = files.reduce((n, f) => n + f.hunks.length, 0)
  const all = files.length > 0 && folded.length >= files.length

  useEffect(() => {
    const el = box.current
    const hunk = el?.querySelector<HTMLElement>('.or-hunk.new')
    // 使用者正在看的時候不要把畫面拉走
    if (el && hunk && !el.matches(':hover')) el.scrollTo({ top: hunk.offsetTop - 60, behavior: 'smooth' })
  }, [newest, count])

  const toggle = (path: string) => setFolded((f) => (f.includes(path) ? f.filter((p) => p !== path) : [...f, path]))
  return (
    <div className="or-changes">
      <header>
        <p>
          <Icon name="panel" />
          {files.length === 0 ? 'No changes yet' : `${files.length} changed file${files.length === 1 ? '' : 's'} vs origin/main`}
        </p>
        <div>
          <button type="button" onClick={() => setFolded(all ? [] : files.map((f) => f.path))}>
            {all ? 'Expand All' : 'Collapse All'}
          </button>
          <span aria-hidden="true">
            <Icon name="columns" />
          </span>
          <span aria-hidden="true">
            <Icon name="wrap" />
          </span>
          <span aria-hidden="true">
            <Icon name="under" />
          </span>
        </div>
      </header>
      <div ref={box} className="or-files" tabIndex={0} role="region" aria-label="改過的檔案">
        {files.map((f) => (
          <section key={f.path}>
            <button type="button" className="or-file" onClick={() => toggle(f.path)} aria-expanded={!folded.includes(f.path)}>
              <span>{f.path}</span>
              <PlusMinus added={f.added} removed={f.removed} />
              <Icon name="open" />
              <Icon name={folded.includes(f.path) ? 'next' : 'down'} />
            </button>
            {!folded.includes(f.path) &&
              f.hunks
                .toSorted((a, b) => a.rows[0].no - b.rows[0].no)
                .map((h, i, list) => {
                  const before = i === 0 ? 0 : (list[i - 1].rows.at(-1)?.no ?? 0)
                  return (
                    <Fragment key={h.id}>
                      <Hidden lines={h.rows[0].no - before - 1} />
                      <Hunk rows={h.rows} fresh={h.id === newest} />
                      <Hidden lines={h.rest} />
                    </Fragment>
                  )
                })}
          </section>
        ))}
      </div>
    </div>
  )
}

export const PlusMinus = ({ added, removed }: { added: number; removed: number }) => (
  <span className="or-count">
    {added > 0 && <ins>+{added}</ins>} {removed > 0 && <del>-{removed}</del>}
  </span>
)

const Hidden = ({ lines }: { lines: number }) =>
  lines > 0 ? (
    <p className="or-hidden">
      <Icon name="fold" size={14} />
      {lines} hidden lines
    </p>
  ) : null

function Hunk({ rows, fresh }: { rows: readonly DiffRow[]; fresh: boolean }) {
  const marks = useMemo(() => changedRanges(rows), [rows])
  return (
    <div className={`or-hunk${fresh ? ' new' : ''}`}>
      {rows.map((r, i) => (
        <div key={i} className={r.kind === '+' ? 'add' : r.kind === '-' ? 'del' : undefined}>
          <span>{r.kind === '-' ? '' : r.no}</span>
          <span>{r.kind === '-' ? '–' : r.kind}</span>
          <code>
            <CodeLine text={r.text} mark={marks[i]} />
          </code>
        </div>
      ))}
    </div>
  )
}
