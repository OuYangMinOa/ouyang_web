import { useCallback, useEffect, useState } from 'react'
import { cells } from '../cells'
import { freshRng } from '../../kit/random'
import { REQUESTS, SERVER_START, type ServerLine } from './data'

/** 開發伺服器的紀錄，一直有人在連（沒有） */
export default function ServerLog({ files }: { files: string[] }) {
  const [rng] = useState(freshRng)
  const [lines, setLines] = useState<ServerLine[]>(() => SERVER_START.map((l, id) => ({ ...l, id })))
  const [latest] = files.slice(-1)

  const add = useCallback((l: Omit<ServerLine, 'id'>) => setLines((all) => [...all, { ...l, id: all[all.length - 1].id + 1 }].slice(-60)), [])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const tick = () => {
      const request = rng.pick(REQUESTS)
      const code = Number(/ (\d{3})/.exec(request)?.[1])
      add({ kind: code >= 500 ? 'bad' : code >= 400 ? 'warn' : 'dim', text: request.replace(/( \d{3})/, `$1 in ${1 + rng.int(rng.chance(0.1) ? 900 : 60)}ms`) })
      timer = setTimeout(tick, rng.chance(0.3) ? 120 : rng.range(500, 3200))
    }
    timer = setTimeout(tick, 700)
    return () => clearTimeout(timer)
  }, [rng, add])
  // 代理改了檔案，伺服器過一下就重新編譯
  useEffect(() => {
    if (!latest) return
    const took = 200 + latest.length * 31
    const timers = [setTimeout(() => add({ kind: '', text: `○ Compiling ${latest} ...` }), 120), setTimeout(() => add({ kind: 'ok', text: `✓ Compiled in ${took}ms` }), 120 + took)]
    return () => timers.forEach(clearTimeout)
  }, [latest, files.length, add])

  return (
    <div className="or-server" role="log" aria-label="開發伺服器的紀錄" aria-live="off">
      <div>
        <p>
          <i>~/final-final-v3</i> $ pnpm dev
        </p>
        {lines.map((l) => (
          <p key={l.id} className={l.kind}>
            {cells(l.text)}
          </p>
        ))}
      </div>
    </div>
  )
}
