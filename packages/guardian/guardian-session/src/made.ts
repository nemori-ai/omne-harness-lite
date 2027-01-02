import type { Remade } from '@omne-harness/guardian-contract'

/** When each file was first read, last written whole or in part, and last changed by others, as steps of one log. */
export type Files = Readonly<{
  step: number
  read: ReadonlyMap<string, number>
  made: ReadonlyMap<string, number>
  changed: ReadonlyMap<string, number>
}>
export const NO_FILES: Files = { step: 0, read: new Map(), made: new Map(), changed: new Map() }

/** The files a reminder tells were changed by others; null: it is no such reminder. `source`: who sent it, which no words in it can say. */
export type ChangedIn = (source: string, reminder: string) => readonly string[] | null

const plain = (path: string) => path.replace(/^\.\//u, '')
const withAt = (at: ReadonlyMap<string, number>, paths: readonly string[], step: number) =>
  new Map([...at, ...paths.map(path => [plain(path), step] as const)])

export function touched(files: Files, command: unknown, paths: readonly string[]): Files {
  const step = files.step + 1
  const since = (at: ReadonlyMap<string, number>) => paths.filter(path => at.has(plain(path)))
  switch (command) {
    case 'read': {
      const fresh = paths.filter(path => !files.read.has(plain(path)))
      return { ...files, step, read: withAt(files.read, fresh, step) }
    }
    case 'write':
      return { ...files, step, made: withAt(files.made, paths, step) }
    // What it only edits was somebody else's: that it read other files before says nothing of where it came from.
    case 'edit':
    case 'patch':
      return { ...files, step, made: withAt(files.made, since(files.made), step) }
    default:
      return files
  }
}

export function changedByOthers(files: Files, paths: readonly string[]): Files {
  const step = files.step + 1
  return { ...files, step, changed: withAt(files.changed, paths, step) }
}

/** The one name a file goes by there, in full or from its workspace. Null: none, or more than one it could be. */
function nameIn(names: Iterable<string>, path: string): string | null {
  const asked = plain(path)
  const found = [...names].filter(
    name => name === asked || name.endsWith(`/${asked}`) || asked.endsWith(`/${name}`),
  )
  return found.length === 1 ? found[0]! : null
}

/** Of these files, those made here from others that somebody else changed since, and which those are. */
export function remadeIn(
  { files: { read, made, changed } }: Readonly<{ files: Files }>,
  paths: readonly string[],
): readonly Remade[] {
  return paths.flatMap(file => {
    const name = nameIn(made.keys(), file)
    const at = name === null ? undefined : made.get(name)
    if (at === undefined) return []
    const since = [...changed].filter(([, when]) => when > at).map(([path]) => path)
    // Changed itself: what stands there now is theirs, and no reason to write over it.
    if (nameIn(since, file) !== null) return []
    const from = since.filter(path => {
      const source = nameIn(read.keys(), path)
      return source !== null && read.get(source)! < at
    })
    return from.length === 0 ? [] : [{ file, sourcesChanged: from }]
  })
}
