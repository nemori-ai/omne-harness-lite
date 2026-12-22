export type GivenRow = Readonly<{ name: string; value: string }>

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** What a call was given, one row a parameter, read from the text the call will run with: a command call's parameters, wrapped or flat, or the fields of a function call. None when the text is cut short, is no JSON object, or gives nothing. */
export function givenRows(text: string, truncated: boolean): readonly GivenRow[] | null {
  if (truncated) return null
  let read: unknown
  try {
    read = JSON.parse(text)
  } catch {
    return null
  }
  if (!isObject(read)) return null
  const { command, intent: _intent, params, ...flat } = read
  const given = typeof command !== 'string' ? read : isObject(params) ? params : flat
  const rows = Object.entries(given).map(([name, value]) => ({
    name,
    value: typeof value === 'string' ? value : JSON.stringify(value),
  }))
  return rows.length === 0 ? null : rows
}

/** The parameter the call's preview is the start of, whole: what the call will run, word for word. */
export function wholeOf(preview: string | null, rows: readonly GivenRow[] | null): GivenRow | null {
  const start = preview?.replace(/…$/u, '').trim() ?? ''
  if (start === '') return null
  return rows?.find(row => row.value.trimStart().startsWith(start)) ?? null
}
