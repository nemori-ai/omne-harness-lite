import type { ConventionHere, ConventionsHere } from '@omne-harness/workspace-contract'

export type ConventionsOf = Readonly<{ workspace: string; here: ConventionsHere }>
export type ToldBounds = Readonly<{ directories: number; bytes: number; letters: number }>

/** `letters`: of one path, and of why a file could not be read. */
export const CONVENTIONS_TOLD: ToldBounds = Object.freeze({
  directories: 50,
  bytes: 8_000,
  letters: 300,
})

type ToldConvention = Readonly<{ name: string }> &
  (
    | Readonly<{ state: 'in-effect'; says: string; skill?: string; lacks?: readonly string[] }>
    | Readonly<{ state: 'not-installed'; plugin?: string }>
    | Readonly<{ state: 'in-conflict'; between: readonly string[] }>
    | Readonly<{ state: 'not-readable'; reason: string }>
  )
type In = Readonly<{ workspace?: string }>
type ToldDirectory = In & Readonly<{ path: string; convention: string }>
type ToldUnread = In & Readonly<{ file: string; reason: string }>

export type ConventionsTold = Readonly<{
  note?: string
  directories: readonly ToldDirectory[]
  conventions: readonly ToldConvention[]
  more?: Readonly<{ directories: number; writtenIn: string }>
  unread?: readonly ToldUnread[]
}>

export type NamedHere = Readonly<{ skill(name: string): boolean; tool(name: string): boolean }>

const NOTE =
  'Before you change, rename or move files in one of these directories, read the Skill that its convention names.'

function toldConvention({ standing, stocked }: ConventionHere, named: NamedHere): ToldConvention {
  const name = standing.convention
  switch (standing.kind) {
    case 'in-effect': {
      const { says, skill, operations = [] } = standing.interpretation
      const tools = new Set(operations.map(({ tool }) => tool))
      const lacks = [
        ...(skill === undefined || named.skill(skill) ? [] : [`Skill ${skill}`]),
        ...[...tools].filter(tool => !named.tool(tool)).map(tool => `tool ${tool}`),
      ]
      return {
        name,
        state: 'in-effect',
        says,
        ...(skill === undefined ? {} : { skill }),
        ...(lacks.length === 0 ? {} : { lacks }),
      }
    }
    case 'not-installed':
      return {
        name,
        state: 'not-installed',
        ...(stocked === null ? {} : { plugin: stocked.plugin }),
      }
    case 'conflict':
      return { name, state: 'in-conflict', between: standing.by }
    case 'uninterpreted':
      return { name, state: 'not-readable', reason: standing.reason }
  }
}

const cut = (text: string, most: number): string =>
  text.length <= most ? text : `${text.slice(0, most - 1)}…`

/** What an agent is told of the directories declared so where it works; null when none is. Those that are not there, or have too long a path, are only counted. */
export function conventionsTold(
  instances: readonly ConventionsOf[],
  named: NamedHere,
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
    const conventions = new Map(
      shown.map(({ each }) => [each.standing.convention, toldConvention(each, named)]),
    )
    const readsSkill = [...conventions.values()].some(each => 'skill' in each)
    return {
      ...(readsSkill ? { note: NOTE } : {}),
      directories: shown.map(({ workspace, each }) => ({
        ...inside(workspace),
        path: each.path,
        convention: each.standing.convention,
      })),
      conventions: [...conventions.values()],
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
