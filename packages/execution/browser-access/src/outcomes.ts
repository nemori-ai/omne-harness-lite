import type { Reach } from './ports.ts'

const EMPTY = Object.freeze({})
export const DENIED = Object.freeze({ outcome: 'denied' as const })
export const BASIS_UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })
export const UNKNOWN = Object.freeze({ outcome: 'unknown' as const })
export const DONE = Object.freeze({ outcome: 'succeeded' as const, body: EMPTY })
export const NOT_FOUND = Object.freeze({ outcome: 'not-found' as const, body: EMPTY })
export const NOT_COMMITTED = Object.freeze({ outcome: 'not-committed' as const, body: EMPTY })
export const INVALID = Object.freeze({ outcome: 'invalid' as const, body: EMPTY })

/** After a call that threw nobody knows whether it was done; a read answers that it could not be made. */
export async function reached<T>(ask: () => Promise<Reach<T>>): Promise<Reach<T>> {
  try {
    return await ask()
  } catch {
    return { kind: 'unknown' }
  }
}
