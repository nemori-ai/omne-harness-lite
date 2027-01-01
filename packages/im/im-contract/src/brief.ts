import { placeKey, type Exchange } from './exchange.ts'
import type { Target } from './services.ts'

export const BRIEF_CHARS = 2_000
/** The one workspace colleagues may be answered from. */
export type BriefShows = Readonly<{ workspace: string; instance: string }>
/** What the person wrote down for a group or a colleague: how whoever looks for the assistant there is answered. Whether it may answer by itself is a permission, and is not kept here. */
export type Brief = Readonly<{
  id: string
  account: string
  whom: Target
  name: string
  says: string
  shows: BriefShows | null
  at: string
  version: number
}>

/** One for each group, and one for each colleague in private: the same key their exchanges are found by. */
export const briefId = (account: string, whom: Target): string =>
  'group' in whom
    ? placeKey(account, { kind: 'group', id: whom.group }, '')
    : placeKey(account, { kind: 'private', id: '' }, whom.person)
export const briefIdOf = ({
  account,
  place,
  with: other,
}: Pick<Exchange, 'account' | 'place' | 'with'>): string =>
  placeKey(account, place, other?.id ?? '')

export type DraftsOnly = 'outsiders' | 'late'
/** Why nothing may be said there without the person having seen it, whatever they allowed; null: nothing bars it. */
export const draftsOnly = ({
  outsiders,
  onlyDrafts,
}: Pick<Exchange, 'outsiders' | 'onlyDrafts'>): DraftsOnly | null =>
  outsiders ? 'outsiders' : onlyDrafts ? 'late' : null
