import { useMemo } from 'react'
import { Link } from 'react-router'
import { useZhuyin } from '../kit/zhuyin'
import { FROM_HUB } from '../hubLink'
import { TOOLS } from '../registry'
import { searchTools } from '../search'
import { guessTyped } from './guess'

const TERMS = [...new Set(TOOLS.flatMap((t) => [t.name, ...t.tags, ...(t.keywords ?? '').split(' ')]))]

/** 大廳的搜尋找不到東西，而且看起來是忘了切輸入法時，猜他本來要打什麼 */
export default function KeysHint({ query, onPick }: { query: string; onPick: (text: string) => void }) {
  const { data } = useZhuyin()
  const guess = useMemo(() => data && guessTyped(data, query, TERMS), [data, query])
  if (!guess) return null
  return (
    <p className="tools-keys" role="status">
      是不是忘了切輸入法？{' '}
      {searchTools(TOOLS, guess).length > 0 ? (
        <button type="button" className="secondary" onClick={() => onPick(guess)}>
          改找「{guess}」
        </button>
      ) : (
        <>
          這串是「{guess}」，
          <Link to="/tools/zhuyin-rescue" state={{ ...FROM_HUB, text: query }}>
            拿去注音救援
          </Link>
          。
        </>
      )}
    </p>
  )
}
