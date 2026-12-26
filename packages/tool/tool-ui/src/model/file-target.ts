export type PlacesOfSession =
  | Readonly<{ kind: 'unread' | 'unreadable' | 'none' | 'emptied' }>
  | Readonly<{
      kind: 'attached'
      places: readonly Readonly<{
        name: string
        standing: Readonly<{ kind: string; directory?: string }>
      }>[]
    }>
/** Tells which workspaces a session has now, and where each is. Whoever knows sessions gives it. */
export interface PlacesReader {
  read(tenant: string, session: string): PlacesOfSession
  subscribe(tenant: string, session: string, listener: () => void): () => void
}

const recordOf = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
const textIn = (value: unknown, name: string): readonly string[] => {
  const text = recordOf(value)[name]
  return typeof text === 'string' && text !== '' ? [text] : []
}

function quoted(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

const QUOTED = /^"(?:[^"\\]|\\.)*"/u
/** Where a path of a call is by its receipt, which says it right after the path as it was given. */
function placeOf(result: string | null, name: 'path' | 'target', given: string): string {
  const said = `${name}=${JSON.stringify(given)} resolved_${name}=`
  const at = result?.indexOf(said) ?? -1
  if (result === null || at < 0) return given
  const resolved = quoted(QUOTED.exec(result.slice(at + said.length))?.[0] ?? '')
  return typeof resolved === 'string' ? resolved : given
}
const PUBLISHED = /^confirmed published=(\[.*\])$/mu

/** The files a call is on: where they are when its result says so, and else as they were written. */
export function filesOf(given: unknown, result: string | null): readonly string[] {
  const params = recordOf(given)['params'] ?? given
  const { edits } = recordOf(params)
  if (Array.isArray(edits)) {
    const published = quoted(PUBLISHED.exec(result ?? '')?.[1] ?? '')
    const placed = Array.isArray(published)
      ? published.filter((each): each is string => typeof each === 'string')
      : []
    const written = edits.flatMap(each => textIn(each, 'path'))
    return [...new Set(placed.length > 0 ? placed : written)]
  }
  const [path] = textIn(params, 'path')
  if (path === undefined) return []
  return [
    placeOf(result, 'path', path),
    ...textIn(params, 'target').map(target => placeOf(result, 'target', target)),
  ]
}

const SEPARATOR = /[\\/]/u
function below(directory: string, path: string): string | null {
  if (path === directory) return ''
  const start = SEPARATOR.test(directory.at(-1) ?? '') ? directory.length : directory.length + 1
  return path.startsWith(directory) && SEPARATOR.test(path[start - 1] ?? '')
    ? path.slice(start)
    : null
}

/** A file as a person knows it: the workspace it is in when there are several, and the path in it; one in none of them by its whole path. */
export function fileSaid(path: string, places: PlacesOfSession): string {
  if (places.kind !== 'attached') return path
  const found = places.places
    .flatMap(({ name, standing: { directory } }) => {
      const rest = directory === undefined ? null : below(directory, path)
      return rest === null ? [] : [{ name, rest }]
    })
    .sort((one, other) => one.rest.length - other.rest.length)[0]
  if (found === undefined) return path
  if (found.rest === '') return found.name
  return places.places.length > 1 ? `${found.name} · ${found.rest}` : found.rest
}

const SHOWN = 2
export function filesSaid(files: readonly string[], places: PlacesOfSession): string {
  const shown = files.slice(0, SHOWN).map(each => fileSaid(each, places))
  const more = files.length - shown.length
  return `${shown.join('、')}${more > 0 ? ` 等 ${String(files.length)} 个文件` : ''}`
}

/** The one path a call was given, as it was written; null when it was given several. */
export function givenFile(given: unknown): string | null {
  const params = recordOf(given)['params'] ?? given
  if (textIn(params, 'target').length > 0) return null
  return textIn(params, 'path')[0] ?? null
}
