import { useEffect, useMemo, useRef, useState } from 'react'
import type { Moved, Open, State } from '../model/session-machine.ts'

/** A round commits a dozen times in a second; what only follows the log reads again at most this often. */
export const REREAD_EVERY_MS = 400

/** The value, given on at once after a quiet while and otherwise once per `everyMs`; the last one always comes. */
export function usePaced<T>(value: T, everyMs: number): T {
  const [shown, setShown] = useState(value)
  const givenAt = useRef(Number.NEGATIVE_INFINITY)
  useEffect(() => {
    if (Object.is(value, shown)) return undefined
    const give = () => {
      givenAt.current =
        /* wall-clock: operation-timing -- How long ago the page was last told is a monotonic duration. */ performance.now()
      setShown(() => value)
    }
    const wait =
      givenAt.current +
      everyMs -
      /* wall-clock: operation-timing -- How long ago the page was last told is a monotonic duration. */ performance.now()
    if (wait <= 0) return give()
    const timer = setTimeout(give, wait)
    return () => clearTimeout(timer)
  }, [value, shown, everyMs])
  return shown
}

/** How far the log is known to go, and where in it each reading beside the history may have moved last. */
export type LogPoint = Pick<Open, 'revision' | 'moved'>
export const NOT_FOLLOWED: LogPoint = { revision: null, moved: null }

/** The same point until the log moves on. */
export function useLogPoint(state: State): LogPoint {
  const { revision, moved } = state.kind === 'open' ? state : NOT_FOLLOWED
  return useMemo(() => ({ revision, moved }), [revision, moved])
}

/** It changes when this reading is to be read again: wherever the log may have moved it, and with every commit while it could not be read. */
export function useReadAgain(
  { revision, moved }: LogPoint,
  reading: keyof Moved,
  hasFailed: boolean,
): string | null {
  return usePaced(hasFailed ? revision : (moved?.[reading] ?? null), REREAD_EVERY_MS)
}
