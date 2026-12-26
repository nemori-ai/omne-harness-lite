import type { DeclarationChange, WorkSnapshot } from './values.ts'

type Recorded = NonNullable<WorkSnapshot['contextRecords']>[number]

/** What later reads find a change by: only the last under each name counts. Null: every one of the kind counts. */
function namesOf(change: DeclarationChange, scope: string): readonly string[] | null {
  switch (change.kind) {
    // The generation of a selection is its place among them all.
    case 'workspace':
    case 'context-registration':
      return null
    case 'context-step-commit':
      return change.updates.map(({ block }) => `${change.kind}/${scope}/${block}`)
    case 'declaration':
    case 'recovery-input':
      return [`${change.kind}/${change.item}`]
    default:
      return [change.kind]
  }
}

// The loop before the last one is told as well.
const COUNTS: Readonly<Partial<Record<DeclarationChange['kind'], number>>> = { loop: 2 }

function keep<T>(
  items: readonly T[],
  read: (item: T) => Readonly<{ change: DeclarationChange; scope: string }>,
): readonly T[] {
  const seen = new Map<string, number>()
  const kept = items.toReversed().filter(item => {
    const { change, scope } = read(item)
    const names = namesOf(change, scope)
    if (names === null) return true
    const last = names.filter(name => (seen.get(name) ?? 0) < (COUNTS[change.kind] ?? 1))
    for (const name of last) seen.set(name, (seen.get(name) ?? 0) + 1)
    return last.length > 0
  })
  return kept.reverse()
}

/** The changes someone still reads, in their order: a thread that goes on through many sessions does not keep every step of them. */
export const keptChanges = (changes: readonly DeclarationChange[]): readonly DeclarationChange[] =>
  keep(changes, change => ({ change, scope: '' }))

export const keptRecords = (records: readonly Recorded[]): readonly Recorded[] =>
  keep(records, ({ declaration: change, scope }) => ({ change, scope }))
