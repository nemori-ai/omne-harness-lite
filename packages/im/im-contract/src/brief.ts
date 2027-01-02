import { placeKey, type Exchange } from './exchange.ts'
import type { Look } from './look.ts'
import type { Target } from './services.ts'

export const BRIEF_CHARS = 2_000
/** The one workspace colleagues may be answered from. `place`: as its owner let the person open it when they wrote this down, kept as it was given; whether it can be worked in is asked again at every step there. `madeThere`: what colleagues want made is made right in it, and not in a copy. */
export type BriefShows = Readonly<{
  workspace: string
  instance: string
  place: string
  madeThere?: true
}>
/** What the person wrote down for a group or a colleague: how whoever looks for the assistant there is answered. Whether it may answer by itself is a permission, and is not kept here. */
export type Brief = Readonly<{
  id: string
  account: string
  whom: Target
  name: string
  says: string
  shows: BriefShows | null
  looks: readonly Look[]
  at: string
  version: number
}>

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

/** What always allowing is kept under, for one person or one group: wherever it is shown or changed, it is named the same. */
export const targetKey = (account: string, target: Target): string =>
  `${account}/${'person' in target ? `person/${target.person}` : `group/${target.group}`}`

/** What always looking is kept under: one look, opened for one person or one group. */
export const lookKey = ({ account, whom }: Pick<Brief, 'account' | 'whom'>, { id }: Look): string =>
  `${targetKey(account, whom)}/look/${id}`

/** `made`: something is being made in the workspace that is shown, and the person has not read it. */
export type DraftsOnly = 'outsiders' | 'late' | 'made'
/** Why nothing may be said there without the person having seen it, whatever they allowed; null: nothing bars it. */
export const draftsOnly = (
  { outsiders, onlyDrafts }: Pick<Exchange, 'outsiders' | 'onlyDrafts'>,
  isUnread: boolean,
): DraftsOnly | null => (outsiders ? 'outsiders' : onlyDrafts ? 'late' : isUnread ? 'made' : null)
