const FILES = { shared: '.omne/workspace.json', local: '.omne.local/workspace.json' } as const
type File = keyof typeof FILES

type Known = Readonly<{
  title: string
  offer: string
  sign: string
  /** Where it comes from; `isHere`: it is installed, and interprets directories. */
  plugin: string
  isHere: boolean
}>
type Declaration = Readonly<{
  act: 'follow' | 'withdraw' | 'not-here'
  into: File
  path: string
  convention: string
  install: Readonly<{ plugin: string }> | null
}>

export const VAULT: Known = {
  title: 'Obsidian 库',
  offer: '按知识库看',
  sign: '.obsidian',
  plugin: 'obsidian-vault',
  isHere: false,
}

/** What directories follow, from the files that are held, as the service answers it. */
export function fakeConventions(held: Map<string, unknown>) {
  const known = new Map<string, Known>()
  const ends: unknown[] = []
  const conflicts = new Map<string, readonly string[]>()
  const hasIn = (directory: string, name: string) => {
    const at = directory === '.' ? name : `${directory}/${name}`
    return [...held.keys()].some(path => path === at || path.startsWith(`${at}/`))
  }
  let refused: string | null = null
  let most = Infinity
  const aside: unknown[] = []
  const writtenIn = (file: File): Readonly<Record<string, string | null>> => {
    const { conventions = {} } = JSON.parse(String(held.get(FILES[file]) ?? '{}')) as Readonly<{
      conventions?: Record<string, string | null>
    }>
    return conventions
  }
  const declared = () => {
    try {
      const said = new Map<string, Readonly<{ convention: string | null; writtenIn: File }>>()
      for (const file of ['shared', 'local'] as const)
        for (const [path, convention] of Object.entries(writtenIn(file)))
          said.set(path, { convention, writtenIn: file })
      return said
    } catch {
      return null
    }
  }
  const versionOf = ({ plugin }: Known) => ({ plugin, version: `sha256:${plugin}` })

  function standingOf(convention: string) {
    const by = conflicts.get(convention)
    if (by !== undefined) return { kind: 'conflict', by }
    const each = known.get(convention)
    if (each?.isHere === true) return { kind: 'in-effect', isThere: true, title: each.title }
    const stocked =
      each === undefined ? null : { ...versionOf(each), title: each.title, standing: 'absent' }
    return { kind: 'not-installed', isThere: true, stocked }
  }

  function declare({ act, into, path, convention, install }: Declaration) {
    const each = known.get(convention)
    if (install !== null && each !== undefined) known.set(convention, { ...each, isHere: true })
    const { [path]: _, ...others } = writtenIn(into)
    const said = { follow: { [path]: convention }, withdraw: {}, 'not-here': { [path]: null } }
    held.set(FILES[into], JSON.stringify({ conventions: { ...others, ...said[act] } }))
    return { outcome: 'succeeded', body: { changed: true, aside: aside.splice(0) } }
  }

  return {
    know: (convention: string, each: Known) => void known.set(convention, each),
    forget: (convention: string) => void known.delete(convention),
    conflict: (convention: string, by: readonly string[]) => void conflicts.set(convention, by),
    /** The next declaration ends as this, and nothing is written. */
    endsAs: (...next: readonly unknown[]) => void ends.push(...next),
    /** What another wrote is put away for the next declaration. */
    putsAside: (what: string, id: string) => void aside.push({ what, id }),
    refuses: (why: string) => void (refused = why),
    tellsOf: (count: number) => void (most = count),
    operations: {
      'read-conventions': ({ lookedAt }: Readonly<{ lookedAt: readonly string[] }>) => {
        const said = declared()
        const file = FILES.shared
        if (said === null || refused !== null) {
          const why =
            refused === null
              ? { kind: 'unreadable', file, reason: 'line 1' }
              : { kind: 'file-refused', file, refused }
          return { outcome: 'succeeded', body: { declared: why, proposed: [] } }
        }
        const directories = [...said].flatMap(([path, { convention, ...from }]) =>
          convention === null
            ? []
            : [{ path, convention, ...from, standing: standingOf(convention) }],
        )
        const proposed = lookedAt.flatMap(path =>
          [...known].flatMap(([convention, each]) =>
            typeof said.get(path)?.convention === 'string' || !hasIn(path, each.sign)
              ? []
              : [
                  {
                    path,
                    convention,
                    title: each.title,
                    offer: each.offer,
                    from: each.isHere ? null : versionOf(each),
                  },
                ],
          ),
        )
        return {
          outcome: 'succeeded',
          body: {
            declared: {
              kind: 'read',
              directories: directories.slice(0, most),
              total: directories.length,
            },
            proposed,
          },
        }
      },
      'declare-convention': (asked: Declaration) => ends.shift() ?? declare(asked),
      'query-declare-convention': ({ path, convention }: Declaration) =>
        ends.shift() ?? {
          outcome: 'succeeded',
          body:
            declared()?.get(path)?.convention === convention
              ? { kind: 'declared', aside: [] }
              : { kind: 'not-declared', isInstalled: null, aside: [] },
        },
    },
  }
}
