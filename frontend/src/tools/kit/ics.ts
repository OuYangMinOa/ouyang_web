import type { Day } from '../../calendar/dates'

const stamp = (day: Day) => new Date(day * 86400000).toISOString().slice(0, 10).replaceAll('-', '')
const escape = (s: string) => s.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, '\\n')

/** 規格規定一行最多 75 個位元組，超過要折行，下一行開頭空一格 */
function fold(line: string): string {
  const out: string[] = []
  let part = ''
  let size = 0
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length
    if (size + n > 74) {
      out.push(part)
      part = ' '
      size = 1
    }
    part += ch
    size += n
  }
  return [...out, part].join('\r\n')
}

/** 整天活動的行事曆檔，手機和 Google 日曆都能匯入 */
export function toIcs(items: { day: Day; title: string; note: string }[]): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ouyang.app//tools//ZH',
    ...items.flatMap((e) => [
      'BEGIN:VEVENT',
      `UID:${stamp(e.day)}-${encodeURIComponent(e.title).replace(/%/g, '').slice(0, 40)}@ouyang.app`,
      'DTSTAMP:20260101T000000Z',
      `DTSTART;VALUE=DATE:${stamp(e.day)}`,
      `DTEND;VALUE=DATE:${stamp(e.day + 1)}`,
      `SUMMARY:${escape(e.title)}`,
      `DESCRIPTION:${escape(e.note)}`,
      'END:VEVENT',
    ]),
    'END:VCALENDAR',
    '',
  ]
    .map(fold)
    .join('\r\n')
}
