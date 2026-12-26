const SHARED = '.omne/workspace.json'

type Known = Readonly<{
  title: string
  offer: string
  sign: string
  /** Where it comes from; `isHere`: it is installed, and interprets directories. */
  plugin: string
  isHere: boolean
}>
type Declaration = Readonly<{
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
  const declared = (): Readonly<Record<string, string>> | null => {
    const text = held.get(SHARED)
    if (text === undefined) return {}
    try {
      const { conventions = {} } = JSON.parse(String(text)) as Readonly<{ conventions?: never }>
      return conventions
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

  function declare({ path, convention, install }: Declaration) {
    const each = known.get(convention)
    if (install !== null && each !== undefined) known.set(convention, { ...each, isHere: true })
    const conventions = { ...declared(), [path]: convention }
    held.set(SHARED, JSON.stringify({ conventions }))
    return { outcome: 'succeeded', body: { changed: true } }
  }

  return {
    know: (convention: string, each: Known) => void known.set(convention, each),
    forget: (convention: string) => void known.delete(convention),
    conflict: (convention: string, by: readonly string[]) => void conflicts.set(convention, by),
    /** The next declaration ends as this, and nothing is written. */
    endsAs: (...next: readonly unknown[]) => void ends.push(...next),
    operations: {
      'read-conventions': ({ lookedAt }: Readonly<{ lookedAt: readonly string[] }>) => {
        const said = declared()
        const unreadable = { kind: 'unreadable', file: SHARED, reason: 'line 1' }
        if (said === null)
          return { outcome: 'succeeded', body: { declared: unreadable, proposed: [] } }
        const directories = Object.entries(said).map(([path, convention]) => ({
          path,
          convention,
          standing: standingOf(convention),
        }))
        const proposed = lookedAt.flatMap(path =>
          [...known].flatMap(([convention, each]) =>
            path in said || !hasIn(path, each.sign)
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
          body: { declared: { kind: 'read', directories }, proposed },
        }
      },
      'declare-convention': (asked: Declaration) => ends.shift() ?? declare(asked),
      'query-declare-convention': ({ path, convention }: Declaration) =>
        ends.shift() ?? {
          outcome: 'succeeded',
          body:
            declared()?.[path] === convention
              ? { kind: 'declared' }
              : { kind: 'not-declared', isInstalled: null },
        },
    },
  }
}
