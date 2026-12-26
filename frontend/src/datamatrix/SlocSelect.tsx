import { useRef, useState } from 'react'

/**
 * 自製下拉選單：長按選項可移動順序或刪除，最下面可新增。
 * 按鈕上的字是 SLOC 代碼，要加 data-track，不然代碼會被送進頁面訪客紀錄。
 */
export function SlocSelect({ value, list, onPick, onList }: {
  value: string
  list: string[]
  onPick: (v: string) => void
  onList: (list: string[]) => void
}) {
  const [open, setOpen] = useState(false)
  const [held, setHeld] = useState('')
  const press = useRef({ timer: 0, long: false, x: 0, y: 0 })
  const cancel = () => clearTimeout(press.current.timer)
  const hold = (v: string) => {
    cancel()
    press.current.long = true
    setHeld(v)
  }
  const move = (i: number, d: number) => {
    const next = [...list]
    ;[next[i], next[i + d]] = [next[i + d], next[i]]
    onList(next)
  }
  function add() {
    const v = (prompt('輸入新的 SLOC（英數）') ?? '').trim().toUpperCase()
    if (!v) return
    if (!/^[A-Z0-9_-]+$/.test(v)) return alert('只能輸入英文、數字、- 或 _')
    if (!list.includes(v)) onList([...list, v])
    onPick(v)
    setOpen(false)
  }
  return (
    <>
      <button type="button" className="dmx-select" data-track="sloc" onClick={() => { setOpen(!open); setHeld('') }}>
        {value || '請選擇'}
      </button>
      {open && (
        <div className="dmx-menu">
          <small>長按選項可移動順序或刪除</small>
          {list.map((v, i) => (
            <div key={v}>
              <button
                type="button"
                className="opt"
                data-track="sloc-option"
                onClick={() => {
                  if (press.current.long) return void (press.current.long = false)
                  onPick(v)
                  setOpen(false)
                }}
                onPointerDown={(e) => {
                  press.current = { long: false, x: e.clientX, y: e.clientY, timer: window.setTimeout(() => hold(v), 500) }
                }}
                onPointerMove={(e) => {
                  if (Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 10) cancel()
                }}
                onPointerUp={cancel}
                onPointerLeave={cancel}
                onPointerCancel={cancel}
                onContextMenu={(e) => { e.preventDefault(); hold(v) }}
              >
                {v}
              </button>
              {held === v && (
                <div className="acts">
                  <button type="button" disabled={i === 0} onClick={() => move(i, -1)}>↑ 上移</button>
                  <button type="button" disabled={i === list.length - 1} onClick={() => move(i, 1)}>↓ 下移</button>
                  <button type="button" className="del" onClick={() => {
                    if (!confirm(`從選單刪除 ${v}？`)) return
                    onList(list.filter((s) => s !== v))
                    if (value === v) onPick('')
                    setHeld('')
                  }}>刪除</button>
                </div>
              )}
            </div>
          ))}
          <button type="button" className="opt" onClick={add}>＋ 新增…</button>
        </div>
      )}
    </>
  )
}
