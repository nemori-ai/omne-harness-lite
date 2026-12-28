import type { ConventionHere, ConventionsHere } from '@omne-harness/workspace-contract'

export type ConventionsOf = Readonly<{ workspace: string; here: ConventionsHere }>
export type ToldBounds = Readonly<{ directories: number; bytes: number; letters: number }>

/** `letters`: of one path, and of why a file could not be read. */
export const CONVENTIONS_TOLD: ToldBounds = Object.freeze({
  directories: 50,
  bytes: 8_000,
  letters: 300,
})

type ToldConvention = Readonly<{ name: string; says: string; skill?: string }>
type In = Readonly<{ workspace?: string }>
type ToldDirectory = In & Readonly<{ path: string; convention: string }>
type ToldUnread = In & Readonly<{ file: string; reason: string }>

export type ConventionsTold = Readonly<{
  directories: readonly ToldDirectory[]
  conventions?: readonly ToldConvention[]
  more?: Readonly<{ directories: number; writtenIn: string }>
  unread?: readonly ToldUnread[]
}>

/** Only of one in effect more than its name is told: a model that reads that something is not installed may go and install it before it does what it was asked for. */
function toldConvention(
  { standing }: ConventionHere,
  hasSkill: (name: string) => boolean,
): readonly ToldConvention[] {
  if (standing.kind !== 'in-effect') return []
  const { says, skill } = standing.interpretation
  const named = skill !== undefined && hasSkill(skill) ? { skill } : {}
  return [{ name: standing.convention, says, ...named }]
}

const cut = (text: string, most: number): string =>
  text.length <= most ? text : `${text.slice(0, most - 1)}…`

/** What an agent is told of the directories declared so where it works; null when none is. Those that are not there, or have too long a path, are only counted. */
export function conventionsTold(
  instances: readonly ConventionsOf[],
  hasSkill: (name: string) => boolean,
  bounds: ToldBounds = CONVENTIONS_TOLD,
): ConventionsTold | null {
  const inside = (workspace: string): In => (instances.length > 1 ? { workspace } : {})
  const unread = instances.flatMap(({ workspace, here: { declared } }) => {
    if (declared.kind === 'read') return []
    const reason = declared.kind === 'unreadable' ? declared.reason : declared.refused
    return [{ ...inside(workspace), file: declared.file, reason: cut(reason, bounds.letters) }]
  })
  const declared = instances.flatMap(({ workspace, here }) =>
    here.declared.kind === 'read'
      ? here.declared.directories
          .filter(({ isThere, path }) => isThere && path.length <= bounds.letters)
          .map(each => ({ workspace, each }))
      : [],
  )
  const total = instances.reduce(
    (sum, { here }) => sum + (here.declared.kind === 'read' ? here.declared.total : 0),
    0,
  )
  if (total + unread.length === 0) return null

  function toldOf(count: number): ConventionsTold {
    const shown = declared.slice(0, count)
    const known = shown.flatMap(({ each }) => toldConvention(each, hasSkill))
    const conventions = [...new Map(known.map(each => [each.name, each])).values()]
    return {
      directories: shown.map(({ workspace, each }) => ({
        ...inside(workspace),
        path: each.path,
        convention: each.standing.convention,
      })),
      ...(conventions.length === 0 ? {} : { conventions }),
      ...(total > count
        ? { more: { directories: total - count, writtenIn: '.omne/workspace.json' } }
        : {}),
      ...(unread.length === 0 ? {} : { unread }),
    }
  }

  const fits = (told: ConventionsTold): boolean =>
    new TextEncoder().encode(JSON.stringify(told)).byteLength <= bounds.bytes
  let count = Math.min(declared.length, bounds.directories)
  let told = toldOf(count)
  while (count > 0 && !fits(told)) {
    count -= 1
    told = toldOf(count)
  }
  return told
}
