import { isValidElement, memo, type ComponentProps } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { copyToClipboard } from '../../clipboard'
import type { Brand } from './brands'
import { Icon } from './Icon'

type Node = { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: Node[] }

const CJK = '\\u3000-\\u30ff\\u3400-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef'
/** 淡入的單位：中文一兩個字，英文一個字 */
const PIECE = new RegExp(`[${CJK}]{1,2}|[^\\s${CJK}]+\\s*|\\s+`, 'g')

/** 自己按的換行就要換行（Markdown 平常會接成同一行）；fade 時每一小段包一層，新出現的才會淡入 */
function dress(fade: boolean) {
  const visit = (node: Node) => {
    if (!node.children || node.tagName === 'pre') return
    node.children = node.children.flatMap((child): Node[] => {
      if (child.type !== 'text' || !child.value?.trim()) {
        visit(child)
        return [child]
      }
      return child.value.split('\n').flatMap((part, i): Node[] => [
        ...(i ? [{ type: 'element', tagName: 'br', properties: {}, children: [] }] : []),
        ...(!part
          ? []
          : fade
            ? (part.match(PIECE) ?? [part]).map((value) => ({
                type: 'element',
                tagName: 'span',
                properties: { className: ['fresh'] },
                children: [{ type: 'text', value }],
              }))
            : [{ type: 'text', value: part }]),
      ])
    })
  }
  return visit
}
const still = () => dress(false)
const fading = () => dress(true)

/** 寫到一半的記號先藏起來、或補上另一半，不然星號會閃一下才變成粗體 */
function heal(text: string): string {
  // 程式碼區塊裡的東西都照原樣
  if ((text.match(/^```/gm) ?? []).length % 2) return text
  let s = text
    .replace(/(^|\n)[ \t]*(#{1,6}|[-*+]|\d+\.?|>|`{1,2}|\|[^\n]*)[ \t]*$/, '$1')
    .replace(/[*_~`]+$/, '')
    .replace(/!?\[([^\]\n]*)(\]\([^)\n]*)?$/, '$1')
  for (const mark of ['**', '~~', '`']) if ((s.split(mark).length - 1) % 2) s = s.trimEnd() + mark
  return s
}

function Pre({ brand, children }: { brand: Brand } & ComponentProps<'pre'>) {
  const inside = isValidElement(children) ? (children.props as { className?: string; children?: unknown }) : {}
  const language = /language-([\w+#-]+)/.exec(inside.className ?? '')?.[1] ?? ''
  return (
    <div className="code">
      <div className="code-top">
        <span>{language}</span>
        <button type="button" className="code-copy" aria-label="複製程式碼" onClick={() => void copyToClipboard(String(inside.children ?? ''))}>
          <Icon brand={brand} name="copy" />
          {brand === 'gpt' && '複製程式碼'}
        </button>
      </div>
      <pre>{children}</pre>
    </div>
  )
}

const parts = Object.fromEntries(
  (['gpt', 'claude', 'gemini'] as const).map((brand) => [
    brand,
    {
      pre: ({ children }) => <Pre brand={brand}>{children}</Pre>,
      table: ({ children }) => (
        <div className="table">
          <table>{children}</table>
        </div>
      ),
      a: ({ href, children }) => (
        <a href={href} target="_blank" rel="noopener noreferrer nofollow">
          {children}
        </a>
      ),
      // 圖片請用附圖；外面的網址不載入，也會讓整張畫面存不了圖
      img: ({ alt }) => <>{alt}</>,
    } satisfies Components,
  ]),
) as Record<Brand, Components>

/** AI 的回覆。writing：還在冒字 */
export default memo(function Markdown({ text, brand, writing = false }: { text: string; brand: Brand; writing?: boolean }) {
  return (
    <div className={`md${writing ? ' writing' : ''}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[writing ? fading : still]} components={parts[brand]}>
        {writing ? heal(text) : text}
      </ReactMarkdown>
    </div>
  )
})
