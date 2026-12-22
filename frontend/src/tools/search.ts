import type { ToolInfo } from './registry'

const normalize = (text: string) => text.normalize('NFKC').toLowerCase()

/** 用空白分開的關鍵字，每一個都要找得到。還在選字的注音符號不算，不然每打一個字清單都會先閃一下變空的 */
export function searchTerms(query: string): string[] {
  return normalize(query.replace(/[\u3105-\u312f\u02ca\u02c7\u02cb\u02d9]+/g, ' ')).split(/\s+/).filter(Boolean)
}

/** 全部是注音鍵盤用得到的鍵，而且有聲調鍵或標點：多半是忘了切輸入法 */
export const looksLikeKeys = (query: string) => /^[\da-z,./;\s-]{2,40}$/i.test(query) && /[a-z\d,./;-][3467]|[,./;]/i.test(query)

/** 一個關鍵字在這個工具的哪裡出現，越前面的越像使用者要找的；完全沒有是 0 */
function score(tool: ToolInfo, term: string): number {
  const name = normalize(tool.name)
  if (name === term) return 120
  if (name.startsWith(term)) return 100
  if (name.includes(term)) return 80
  if (tool.id.includes(term)) return 60
  if (tool.tags.some((tag) => normalize(tag).includes(term))) return 50
  if (normalize(tool.keywords ?? '').includes(term)) return 40
  if (normalize(tool.category).includes(term)) return 30
  if (normalize(tool.blurb).includes(term)) return 20
  return 0
}

/** 找工具，越符合的排越前面；同分照登記的順序 */
export function searchTools(tools: readonly ToolInfo[], query: string): ToolInfo[] {
  const terms = searchTerms(query)
  if (terms.length === 0) return [...tools]
  return tools
    .map((tool) => {
      const scores = terms.map((term) => score(tool, term))
      return { tool, score: scores.includes(0) ? 0 : scores.reduce((a, b) => a + b, 0) }
    })
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((hit) => hit.tool)
}

/** 把文字切成一段一段，標出符合關鍵字的部分 */
export function splitMatches(text: string, terms: readonly string[]): { text: string; hit: boolean }[] {
  const lower = text.toLowerCase()
  const hits = new Array<boolean>(text.length).fill(false)
  for (const term of terms)
    for (let at = lower.indexOf(term); at !== -1; at = lower.indexOf(term, at + 1)) hits.fill(true, at, at + term.length)
  const parts: { text: string; hit: boolean }[] = []
  for (let i = 0; i < text.length; i++) {
    const last = parts.at(-1)
    if (last && last.hit === hits[i]) last.text += text[i]
    else parts.push({ text: text[i], hit: hits[i] })
  }
  return parts
}
