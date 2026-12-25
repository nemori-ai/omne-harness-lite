import { compileGlob, type Glob } from './glob.ts'

type IgnoreRule = Readonly<{
  negated: boolean
  directoryOnly: boolean
  /** A rule with a slash before its end is about the path below its file; any other is about a name at any depth. */
  about: 'path' | 'name'
  matches: Glob
}>

/** The rules of the files of one directory, in the order they are written; `below` puts a path below that directory. */
export type IgnoreLayer = Readonly<{
  below(path: string): string
  rules: readonly IgnoreRule[]
}>

/** An escaped space at the end is kept, as git keeps it. */
function withoutTrailingSpaces(line: string): string {
  let end = line.length
  while (line[end - 1] === ' ') end--
  let escapes = 0
  while (line[end - 1 - escapes] === '\\') escapes++
  return line.slice(0, escapes % 2 === 1 ? end + 1 : end)
}

function parseRule(line: string): IgnoreRule | undefined {
  if (line.startsWith('#')) return undefined
  const written = withoutTrailingSpaces(line)
  const negated = written.startsWith('!')
  const directoryOnly = written.endsWith('/')
  const pattern = written.slice(negated ? 1 : 0, directoryOnly ? -1 : undefined)
  const about = pattern.includes('/') ? 'path' : 'name'
  const glob = pattern.startsWith('/') ? pattern.slice(1) : pattern
  if (glob === '') return undefined
  const matches = compileGlob(glob, { braces: false, ignoreCase: false })
  return matches && { negated, directoryOnly, about, matches }
}

export function parseIgnoreRules(text: string): readonly IgnoreRule[] {
  return text
    .split('\n')
    .map(line => parseRule(line.replace(/\r$/u, '')))
    .filter(rule => rule !== undefined)
}

/** The last rule that matches decides, the deepest directory first. A path is below the start of the search. */
export function isIgnored(
  layers: readonly IgnoreLayer[],
  entry: Readonly<{ path: string; name: string; directory: boolean }>,
): boolean {
  for (const { below: placed, rules } of layers.toReversed()) {
    const below = placed(entry.path)
    const decided = rules.findLast(
      rule =>
        (entry.directory || !rule.directoryOnly) &&
        rule.matches(rule.about === 'path' ? below : entry.name),
    )
    if (decided !== undefined) return !decided.negated
  }
  return false
}

export type IgnoreFile = Readonly<{ directory: string; text: string }>

/** Whether git would leave a path out, by the ignore files of a tree, the highest first; the top directory is ''. What is in a directory left out is left out too. */
export function ignoredPaths(
  files: readonly IgnoreFile[],
): (path: string, directory: boolean) => boolean {
  const layers = files.map(({ directory, text }) => {
    const base = directory === '' ? '' : `${directory}/`
    return { base, below: (path: string) => path.slice(base.length), rules: parseIgnoreRules(text) }
  })
  return (path, directory) => {
    const names = path.split('/')
    return names.some((name, index) => {
      const at = names.slice(0, index + 1).join('/')
      const entry = { path: at, name, directory: directory || index < names.length - 1 }
      return isIgnored(
        layers.filter(({ base }) => at.startsWith(base)),
        entry,
      )
    })
  }
}
