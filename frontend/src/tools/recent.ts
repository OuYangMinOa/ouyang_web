import { isTexts, load, save } from './kit/store'

// 大廳的「最近用過」：打開工具頁時記下來，只存在這個瀏覽器

const KEY = 'tools:recent'
const MAX = 6

export const recentTools = () => load<string[]>(KEY, [], isTexts)

export function rememberTool(id: string) {
  save(KEY, [id, ...recentTools().filter((x) => x !== id)].slice(0, MAX))
}
