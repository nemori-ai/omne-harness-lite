import { createContext, useMemo } from 'react'
import type { HistoryEntry } from '../model/content.ts'
import type { State } from '../model/session-machine.ts'

/** The entries of the open session as read so far, and whether its history has been read through once. */
export type OpenHistory = Readonly<{ entries: readonly HistoryEntry[]; loaded: boolean }>

const CLOSED: OpenHistory = { entries: [], loaded: false }

export const OpenHistoryContext = createContext<OpenHistory>(CLOSED)

export function useOpenHistory(state: State): OpenHistory {
  const entries = state.kind === 'open' ? state.content.entries : null
  const loaded = state.kind === 'open' && state.content.readThrough !== null
  return useMemo(() => (entries === null ? CLOSED : { entries, loaded }), [entries, loaded])
}
