import type { LandingId } from '@omne-harness/workspace-contract'
import type { WorkInHand } from '../copy-txn.ts'

/** `brought`: what came with the source last. What is counted is of the time its agent does not have it. */
export type Counted = {
  rounds: number
  timesChanged: number
  timesTaken: number
  brought: string | null
  awaySinceMs: number | null
  endingSinceMs: number | null
}

const nameOf = ({ landing, seen, into }: WorkInHand) => `${landing} ${seen} ${into}`

/** Of this process alone. A round that is not among those begun here was begun by another, so it is found out how far that one came. */
export function createRemembered() {
  const begun = new Set<string>()
  const counts = new Map<LandingId, Counted>()
  return {
    of(landing: LandingId): Counted {
      const known = counts.get(landing) ?? {
        rounds: 0,
        timesChanged: 0,
        timesTaken: 0,
        brought: null,
        awaySinceMs: null,
        endingSinceMs: null,
      }
      counts.set(landing, known)
      return known
    },
    begin: (work: WorkInHand): void => void begun.add(nameOf(work)),
    wasBegunHere: (work: WorkInHand): boolean => begun.delete(nameOf(work)),
    forget(landing: LandingId): void {
      counts.delete(landing)
      for (const name of begun) if (name.startsWith(`${landing} `)) begun.delete(name)
    },
  }
}
export type Remembered = ReturnType<typeof createRemembered>
