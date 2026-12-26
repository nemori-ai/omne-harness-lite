const SEGMENT = /^[\p{L}\p{N}+#_-]+$/u
const UNKNOWN_TYPE = 'application/octet-stream'

/** What a file may be drawn by, as a plugin writes it: a whole name, an ending, a media type or a family of them. */
export const VIEW_KEY = '^(name:\\S.*|(\\.[^\\s./\\\\]+)+|type:[^\\s/*]+/([^\\s/*]+|\\*))$'

export type NamedFile = Readonly<{ name: string; mediaType?: string | undefined }>

const lastOf = (name: string): string => name.split(/[\\/]/u).at(-1) ?? ''

/** `.excalidraw.md`, then `.md`. A name that is nothing but an ending, `.env`, ends in it. */
function endingsOf(name: string): readonly string[] {
  const [, ...parts] = name.split('.')
  const from = parts.findLastIndex(part => !SEGMENT.test(part)) + 1
  return parts.slice(from).map((_, at, all) => `.${all.slice(at).join('.')}`)
}

function typeKeysOf(mediaType: string | undefined): readonly string[] {
  const type = mediaType?.split(';')[0]?.trim().toLowerCase() ?? ''
  const [family = '', kind = ''] = type.split('/')
  return family === '' || kind === '' || type === UNKNOWN_TYPE
    ? []
    : [`type:${type}`, `type:${family}/*`]
}

/** The keys of a file, the most specific first. Its name and its type give them, never what it holds. */
export function viewKeysOf({ name, mediaType }: NamedFile): readonly string[] {
  const last = lastOf(name).toLowerCase()
  return [`name:${last}`, ...endingsOf(last), ...typeKeysOf(mediaType)]
}

export const hasEnding = (name: string): boolean => endingsOf(lastOf(name).toLowerCase()).length > 0

const isEnding = (key: string): boolean => key.startsWith('.')

/** The keys a pick for this file is looked for under, and the one a new pick is kept under. */
export function pickKeysOf(
  file: NamedFile,
  keysOffered: ReadonlySet<string>,
): Readonly<{ sought: readonly string[]; kept: string }> {
  const [whole = 'name:', ...rest] = viewKeysOf(file)
  const endings = rest.filter(isEnding)
  const kept = endings.find(key => keysOffered.has(key)) ?? endings.at(-1) ?? whole
  return { sought: endings.length === 0 ? [whole] : endings, kept }
}
