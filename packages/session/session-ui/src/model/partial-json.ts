import type { Plain } from './plain.ts'

type Read = Readonly<{ value: Plain | undefined; at: number; whole: boolean }>

const SPACE = /\s*/uy
const WORD = /[^\s,\]}]*/uy
const HIGH_SURROGATE_END = /[\uD800-\uDBFF]$/u
const ESCAPED: Readonly<Record<string, string>> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' }

function past(text: string, at: number): number {
  SPACE.lastIndex = at
  SPACE.test(text)
  return SPACE.lastIndex
}

function escaped(text: string, at: number): Readonly<{ said: string; at: number }> | null {
  const mark = text[at + 1]
  if (mark === undefined) return null
  if (mark !== 'u') return { said: ESCAPED[mark] ?? mark, at: at + 2 }
  const digits = text.slice(at + 2, at + 6)
  return digits.length < 4
    ? null
    : { said: String.fromCharCode(Number.parseInt(digits, 16)), at: at + 6 }
}

function stringAt(text: string, from: number): Read {
  let said = ''
  let at = from + 1
  while (at < text.length) {
    if (text[at] === '"') return { value: said, at: at + 1, whole: true }
    if (text[at] === '\\') {
      const next = escaped(text, at)
      if (next === null) break
      said += next.said
      at = next.at
      continue
    }
    let end = at
    while (end < text.length && text[end] !== '"' && text[end] !== '\\') end += 1
    said += text.slice(at, end)
    at = end
  }
  return { value: said.replace(HIGH_SURROGATE_END, ''), at: text.length, whole: false }
}

function wordAt(text: string, from: number): Read {
  WORD.lastIndex = from
  WORD.test(text)
  const at = WORD.lastIndex
  if (at === text.length || at === from) return { value: undefined, at: text.length, whole: false }
  try {
    return { value: JSON.parse(text.slice(from, at)) as Plain, at, whole: true }
  } catch {
    return { value: undefined, at: text.length, whole: false }
  }
}

function listAt(text: string, from: number): Read {
  const items: Plain[] = []
  let at = past(text, from + 1)
  while (at < text.length && text[at] !== ']') {
    const item = valueAt(text, at)
    if (item.value !== undefined) items.push(item.value)
    if (!item.whole) return { value: items, at: text.length, whole: false }
    at = past(text, item.at)
    if (text[at] === ',') at = past(text, at + 1)
  }
  return { value: items, at: at + 1, whole: at < text.length }
}

function mapAt(text: string, from: number): Read {
  const fields: [string, Plain][] = []
  const cut = (): Read => ({ value: Object.fromEntries(fields), at: text.length, whole: false })
  let at = past(text, from + 1)
  while (at < text.length && text[at] !== '}') {
    if (text[at] !== '"') return cut()
    const name = stringAt(text, at)
    at = past(text, name.at)
    if (!name.whole || text[at] !== ':') return cut()
    const field = valueAt(text, past(text, at + 1))
    if (field.value !== undefined) fields.push([name.value as string, field.value])
    if (!field.whole) return cut()
    at = past(text, field.at)
    if (text[at] === ',') at = past(text, at + 1)
  }
  return { value: Object.fromEntries(fields), at: at + 1, whole: at < text.length }
}

function valueAt(text: string, at: number): Read {
  switch (text[at]) {
    case '{':
      return mapAt(text, at)
    case '[':
      return listAt(text, at)
    case '"':
      return stringAt(text, at)
    default:
      return wordAt(text, at)
  }
}

/** What JSON says so far: its last string as far as it is written; a number or word only once it ended. */
export function partialJson(text: string): Plain | null {
  return valueAt(text, past(text, 0)).value ?? null
}
