import { DropVeil } from '../image-kit/ImageDrop'
import { SAMPLES } from './samples'
import { Chips } from './ui'
import type { PhotoSource } from './usePhoto'

/** 選圖的一排：自己的圖片，或是範例圖。外層要接 {...source.handlers} 才能拖曳 */
export function PhotoPicker({ source, label = '選自己的圖片', hint = true }: { source: PhotoSource; label?: string; hint?: boolean }) {
  return (
    <div className="kit-photo">
      {source.input}
      <div className="kit-actions">
        <button type="button" onClick={source.open}>
          {label}
        </button>
        <Chips label="範例圖" value={source.photo.sample || undefined} options={SAMPLES.map((s) => ({ value: s.id, label: s.name }))} onPick={source.pick} />
      </div>
      {hint && <span className="muted">圖片只在你的瀏覽器裡處理，不會上傳。也可以拖進來，或按 Ctrl+V 貼上。</span>}
      {source.error && <p className="error">{source.error}</p>}
      {source.dragging && <DropVeil text="放開就換成這張" />}
    </div>
  )
}
