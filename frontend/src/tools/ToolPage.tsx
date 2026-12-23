import { Suspense, useEffect, type MouseEvent } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { hubPath, isFromHub } from './hubLink'
import { rememberTool } from './recent'
import { findTool } from './registry'
import ToolBoundary from './ToolBoundary'
import './tools.css'

export default function ToolPage() {
  const { id } = useParams()
  const { state } = useLocation()
  const navigate = useNavigate()
  const tool = findTool(id)

  useEffect(() => {
    if (tool) rememberTool(tool.id)
  }, [tool])

  if (!tool) {
    return (
      <>
        <p className="muted">找不到這個工具。</p>
        <Link to={hubPath()}>← 回到小工具</Link>
      </>
    )
  }

  // 從大廳點進來的，退一步就是剛才的畫面；其他情況（開新分頁、從側邊欄換過工具）照連結走
  function goBack(e: MouseEvent) {
    if (!isFromHub(state) || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    navigate(-1)
  }

  const Tool = tool.component
  return (
    <>
      <div className="tool-title">
        <Link to={hubPath()} onClick={goBack} className="tool-back" aria-label="回到小工具">
          ←
        </Link>
        <h1>
          <span aria-hidden="true">{tool.icon}</span> {tool.name}
        </h1>
      </div>
      {/* key：從一個工具切到另一個時整個重來，不沿用狀態 */}
      <ToolBoundary key={tool.id}>
        <Suspense fallback={<p className="muted">載入中…</p>}>
          <Tool />
        </Suspense>
      </ToolBoundary>
    </>
  )
}
