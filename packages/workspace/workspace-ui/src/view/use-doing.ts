import { useEffect, useReducer } from 'react'
import type { Doing, DoingReader } from '../ports.ts'

const NOT_READ: Doing = { kind: 'unreadable' }

/** What each of these sessions does now; it is followed for as long as it is named here. */
export function useDoing(
  reader: DoingReader | undefined,
  scope: string,
  sessions: readonly string[],
): (session: string) => Doing {
  const [, again] = useReducer((count: number) => count + 1, 0)
  const named = [...new Set(sessions)].toSorted().join('\n')
  useEffect(() => {
    if (reader === undefined || named === '') return undefined
    const stops = named.split('\n').map(session => reader.subscribe(scope, session, again))
    again()
    return () => stops.forEach(stop => stop())
  }, [reader, scope, named])
  return session => reader?.read(scope, session) ?? NOT_READ
}
