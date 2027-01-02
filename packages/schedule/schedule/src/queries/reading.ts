import type { ReadAccess } from '../management/types.ts'
import { fail, QueryFailure } from './boundary.ts'
import type { QueryObservation } from './observation.ts'

/** How many times one query is read from the start before it is told that what it reads keeps changing. */
const READINGS = 5
const CHANGED: ReadonlySet<string> = new Set(['stale_cursor', 'stale_basis'])

export type ReadAction = Parameters<QueryObservation['authorize']>[0]
export type ReadingOf<I, O> = (
  observation: QueryObservation,
  access: ReadAccess,
  request: I,
) => Promise<O>

/** Answers a query of one moment: when what it rests on, the caller's access included, changes while it is read, it is read again from the start, and told `stale_basis` when it never holds still. A page after a cursor is bound to the moment of that cursor, so a change refuses it at once with `stale_cursor`. */
export async function readOfOneMoment<I extends object, O>(
  first: QueryObservation,
  action: ReadAction,
  request: I,
  reading: ReadingOf<I, O>,
): Promise<O> {
  const afterCursor = 'cursor' in request && request.cursor !== null
  let observation = first
  for (let left = READINGS - 1; ; left -= 1)
    try {
      return await reading(observation, await observation.authorize(action), request)
    } catch (error) {
      if (!(error instanceof QueryFailure) || !CHANGED.has(error.error.code)) throw error
      if (afterCursor)
        fail(first.context, 'stale_cursor', 'This cursor is of an older list; read from the start')
      if (left === 0)
        fail(first.context, 'stale_basis', 'It kept changing while it was read', 'kept_changing')
      observation = observation.again()
    }
}
