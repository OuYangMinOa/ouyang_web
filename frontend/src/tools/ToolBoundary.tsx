import { Component, type ReactNode } from 'react'
import { Link } from 'react-router'

/** 一個工具出錯時只有它不能用，不會讓整個網站變成空白 */
export default class ToolBoundary extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false }

  static getDerivedStateFromError() {
    return { broken: true }
  }

  render() {
    if (!this.state.broken) return this.props.children
    return (
      <div className="tool-broken" role="alert">
        <p>這個工具出錯了，暫時不能用。</p>
        <p className="muted">
          先重新整理看看。還是不行的話，請幫忙 <Link to="/feedback">回報</Link>。
        </p>
        <button type="button" onClick={() => window.location.reload()}>
          重新整理
        </button>
      </div>
    )
  }
}
