import type { Outcome, PortAnswer } from '@omne-harness/drb-contract'
import { done, refused, unavailable, UNKNOWN } from '../outcome.ts'

/** What a port answered, as an operation of DRB answers it. */
export function ported(answer: PortAnswer): Outcome<null> {
  switch (answer.kind) {
    case 'done':
      return done(null)
    case 'unknown':
      return UNKNOWN
    case 'unavailable':
      return unavailable(answer.reason)
    case 'refused':
      return refused({
        code: 'refused-by-consumer',
        reason: answer.reason,
        next: 'show says how it stands',
      })
  }
}
