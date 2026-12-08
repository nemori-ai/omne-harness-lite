const MAX_DIAGNOSTIC = 200
const SEPARATOR = ': '
const CLIPPED = '…'
const URL = /[a-z][a-z0-9+.-]*:\/\/\S*/gi
const BEARER = /\bbearer\s+\S+/gi
const KEY = /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{6,}/g
const TOKEN = /[A-Za-z0-9_+/=-]{32,}/g
const SPACES = /\s+/g

type Members = Readonly<Record<string, unknown>>

function membersOf(value: unknown): Members | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Members)
    : null
}

function textOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function messageOf(value: unknown): string | null {
  const members = membersOf(value)
  if (members === null) return null
  const error = members['error']
  return textOf(membersOf(error)?.['message']) ?? textOf(members['message']) ?? textOf(error)
}

/** What the supplier behind a gateway said: `metadata.raw` holds its verbatim payload, as JSON or as text. */
function supplierMessage(value: unknown): string | null {
  const raw = membersOf(membersOf(membersOf(value)?.['error'])?.['metadata'])?.['raw']
  if (typeof raw !== 'string') return messageOf(raw)
  const inner = parsed(raw)
  return inner === undefined ? textOf(raw) : messageOf(inner)
}

/** The upstream's own words in an error body; a body that is not JSON is its words, unless it is markup. */
export function wordsOfBody(body: string): string | null {
  const value = parsed(body)
  if (value === undefined) return body.trimStart().startsWith('<') ? null : textOf(body)
  return supplierMessage(value) ?? messageOf(value)
}

/** At most `room` UTF-16 units, as the fault shape counts them, never splitting a character. */
function clipped(text: string, room: number): string {
  if (text.length <= room) return text
  let kept = ''
  for (const char of text) {
    if (kept.length + char.length > room - CLIPPED.length) break
    kept += char
  }
  return kept + CLIPPED
}

export function safeWords(words: string): string {
  return words
    .replace(URL, '<url>')
    .replace(BEARER, '<secret>')
    .replace(KEY, '<secret>')
    .replace(TOKEN, '<secret>')
    .split('://')
    .join(' ')
    .split('')
    .map(unit => (unit < ' ' || unit === '\u007f' ? ' ' : unit))
    .join('')
    .replace(SPACES, ' ')
    .trim()
}

export function withWords(code: string, words: string | null): string {
  const safe = words === null ? '' : safeWords(words)
  if (safe === '') return code
  return code + SEPARATOR + clipped(safe, MAX_DIAGNOSTIC - code.length - SEPARATOR.length)
}
