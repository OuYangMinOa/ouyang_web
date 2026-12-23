import { useState } from 'react'
import { cells } from '../cells'
import { ChevronIcon, CloseIcon, MaximizeIcon, MinimizeIcon } from '../windows/icons'
import { TitleMark } from './glyphs'
import { createSession, useRunning, useSession } from './session'
import Terminal from './Terminal'

/** 整個螢幕是一個 Windows 終端機，裡面開著 Claude Code */
export default function ClaudeCode({ onExit }: { onExit: () => void }) {
  const [session] = useState(() => createSession())
  const view = useSession(session)
  useRunning(session)

  return (
    <div className="busy-sham cl-window">
      <header className="cl-tabs">
        <span className="cl-tab">
          <TitleMark busy={view.busy !== null} />
          <span className="cl-tab-title">{cells(view.title)}</span>
          <CloseIcon />
        </span>
        <span className="cl-tab-add" aria-hidden="true">
          +
          <ChevronIcon />
        </span>
        <span className="cl-controls">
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
      </header>
      <Terminal session={session} cwd="~\projects\最終版_真的最終" autoFocus onExit={onExit} />
    </div>
  )
}
