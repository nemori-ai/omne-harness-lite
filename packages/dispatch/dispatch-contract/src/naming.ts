import type { Dispatch } from './values.ts'

export type AskedIsolation = 'own' | 'shared' | 'unsaid'

/** Whether the name of a request can be taken beside what its work has open now. Two works in copies are told apart by their names; a name alone, beside open work of the same place, may have meant either. */
export function namingRefusal(
  asked: Pick<Dispatch, 'mode' | 'name' | 'place'>,
  isolation: AskedIsolation,
  open: readonly Pick<Dispatch, 'name' | 'isolation' | 'place'>[],
): 'name-taken' | 'isolation-unsaid' | null {
  const { mode, name, place } = asked
  if (name === null) return null
  if (isolation === 'own')
    return open.some(each => each.isolation !== null && each.name === name) ? 'name-taken' : null
  const beside = isolation === 'unsaid' && mode !== 'handoff'
  return beside && open.some(each => each.place === place) ? 'isolation-unsaid' : null
}
