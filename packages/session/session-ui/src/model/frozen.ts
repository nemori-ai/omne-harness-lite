import type { HistoryEntry } from './content.ts'
import type { SessionDriver } from './session-driver.ts'
import { shownBy } from './session-list.ts'

export const wasFrozen = (entries: readonly HistoryEntry[]): boolean =>
  entries.some(({ kind }) => kind === 'session.frozen')

export const isListedFrozen = (
  { list }: Pick<ReturnType<SessionDriver['getState']>, 'list'>,
  session: string,
): boolean => shownBy(list)?.sessions.find(item => item.session === session)?.lifecycle === 'frozen'
