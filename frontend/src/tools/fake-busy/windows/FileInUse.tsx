import { useState } from 'react'
import { ClockIcon, FileIcon, FolderIcon } from './icons'
import { WindowFrame, type FrameProps } from './WindowFrame'

const CULPRITS = ['老闆', '老闆的老闆', '隔壁部門', '三年前離職的同事', '另一個你', '印表機', '防毒軟體']

type Props = Pick<FrameProps, 'active' | 'hidden' | 'onActivate' | 'onMinimize' | 'onClose'> & { name: string }

/** 連按兩下桌面上的檔案：永遠都有人開著 */
export default function FileInUse({ name, onClose, ...frame }: Props) {
  const [tries, setTries] = useState(0)
  const dot = name.lastIndexOf('.')
  return (
    <WindowFrame {...frame} className="win-inuse" title="檔案使用中" icon={<ClockIcon />} onClose={onClose}>
      <div className="win-inuse-body" role="alertdialog" aria-label="檔案使用中">
        <p className="win-inuse-text">{CULPRITS[tries % CULPRITS.length]} 已開啟此檔案，所以無法完成動作。</p>
        <p>請關閉檔案，然後再試一次。</p>
        <div className="win-inuse-file">
          {dot > 0 ? <FileIcon ext={name.slice(dot + 1)} size={48} /> : <FolderIcon size={48} />}
          <span>
            {name}
            <small>已經重試 {tries} 次</small>
          </span>
        </div>
      </div>
      <div className="win-inuse-buttons">
        <button type="button" onClick={() => setTries((n) => n + 1)}>
          重試(R)
        </button>
        <button type="button" onClick={onClose}>
          取消
        </button>
      </div>
    </WindowFrame>
  )
}
