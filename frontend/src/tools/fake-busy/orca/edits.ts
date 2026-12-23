import { useCallback, useSyncExternalStore } from 'react'
import type { DiffRow } from '../code'
import type { Agent } from './data'

/** 一個檔案裡改到的一段；rest 是後面還有幾行沒列出來 */
export type Hunk = { id: string; rows: readonly DiffRow[]; rest: number }
export type FileChange = { path: string; status: 'M' | 'A'; added: number; removed: number; hunks: Hunk[] }

/** 這個工作樹的所有代理一共改了哪些檔案；同一段改了兩次只留最後一次 */
export function useChanges(agents: readonly Agent[]): FileChange[] {
  const subscribe = useCallback(
    (fn: () => void) => {
      const offs = agents.map((a) => a.session.subscribe(fn))
      return () => offs.forEach((off) => off())
    },
    [agents],
  )
  // 每改一次行數一定會變多，拿它當「有沒有新的修改」
  useSyncExternalStore(subscribe, () => agents.reduce((n, a) => n + a.session.view().added + a.session.view().removed, 0))

  const files = new Map<string, FileChange>()
  for (const edit of agents.flatMap((a) => a.session.view().edits)) {
    const file = files.get(edit.path) ?? { path: edit.path, status: edit.kind === 'write' ? 'A' : 'M', added: 0, removed: 0, hunks: [] }
    const id = `${edit.path}:${edit.rows[0].no}`
    const rest = edit.kind === 'write' ? edit.total - edit.rows.length : 0
    file.hunks = [...file.hunks.filter((h) => h.id !== id), { id, rows: edit.rows, rest }]
    files.set(edit.path, file)
  }
  for (const file of files.values()) {
    const rows = file.hunks.flatMap((h) => h.rows)
    file.added = rows.filter((r) => r.kind === '+').length + file.hunks.reduce((n, h) => n + h.rest, 0)
    file.removed = rows.filter((r) => r.kind === '-').length
  }
  return [...files.values()]
}

/** src/pages/Login.tsx → [Login.tsx, src/pages] */
export function splitPath(path: string): [name: string, folder: string] {
  const at = path.lastIndexOf('/')
  return [path.slice(at + 1), path.slice(0, Math.max(0, at))]
}
