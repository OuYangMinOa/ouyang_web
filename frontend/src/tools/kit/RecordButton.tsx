import type { Recorder } from './useRecorder'
import './kit.css'

/** 錄音按鈕：錄的時候外圈跟著音量變大 */
export function RecordButton({ recorder, label = '開始錄音', again }: { recorder: Recorder; label?: string; again?: boolean }) {
  return (
    <div className="kit-record">
      <button
        type="button"
        className={recorder.recording ? 'kit-mic on' : 'kit-mic'}
        style={{ boxShadow: `0 0 0 ${recorder.recording ? 4 + recorder.level * 22 : 0}px color-mix(in srgb, var(--danger) 26%, transparent)` }}
        aria-label={recorder.recording ? '停止錄音' : label}
        onClick={() => (recorder.recording ? recorder.stop() : void recorder.start())}
      >
        {recorder.recording ? '⏹' : '🎙️'}
      </button>
      <span>{recorder.recording ? `錄音中 ${recorder.seconds.toFixed(1)} 秒，按一下停止` : again ? '重新錄一段' : label}</span>
      {recorder.error && <span className="error">{recorder.error}</span>}
    </div>
  )
}
