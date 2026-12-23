import { useEffect, useRef, useState } from 'react'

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
