import type { Heard, Place } from './heard.ts'

export type ExchangeState = 'talking' | 'taken' | 'stopped' | 'over'
export type StopReason = 'no-brief' | 'removed' | 'too-many' | 'archived' | 'asked'
/** Who answers: a session of its own that `im` opened, or the session the person works in. */
export type HomeKind = 'reply' | 'work'
export type Home = Readonly<{ kind: HomeKind; session: string | null }>

/** One thing talked about with colleagues. Words are counted as they are taken down, so what was written can be told from what came after it. */
export type Exchange = Readonly<{
  id: string
  account: string
  place: Place
  /** The one it is with, in private. */
  with: Readonly<{ id: string; name: string }> | null
  /** Where the platform puts what belongs together; null until there is one. */
  topic: string | null
  state: ExchangeState
  why: StopReason | null
  home: Home | null
  /** The number of the last word taken down. */
  heard: number
  /** The number of the last word handed to the session that answers. */
  given: number
  /** The number of the last word there was when the assistant last spoke, or was told that nothing is owed. */
  answered: number
  /** Up to which word a batch is being handed over; null: none is. */
  handing: number | null
  /** Words came while the person talked themselves, and wait for the hand-back. */
  noted: boolean
  outsiders: boolean
  /** It goes on from words fetched too late: until the next new word it may only be drafted. */
  onlyDrafts: boolean
  introduced: boolean
  /** When the messages of the last hour went out. */
  sentAt: readonly string[]
  lastAt: string
  version: number
}>

const part = (text: string): string => encodeURIComponent(text)
export const placeKey = (account: string, place: Pick<Place, 'id' | 'kind'>, with_: string) =>
  place.kind === 'private'
    ? `${part(account)}/private/${part(with_)}`
    : `${part(account)}/group/${part(place.id)}`
export const topicKey = (group: string, topic: string): string => `${group}/topic/${part(topic)}`
export const speakerKey = (group: string, speaker: string): string => `${group}/by/${part(speaker)}`

/** Every key one message may be found by, the surest first. Private talk is one with a person; a group goes by topic, then by what is quoted, then by who speaks. `quoted`: the key of the exchange the quoted message is in. */
export function threadKey(
  account: string,
  { place, topic, from }: Pick<Heard, 'place' | 'topic' | 'from'>,
  quoted: string | null,
): string {
  const at = placeKey(account, place, from.id)
  if (place.kind === 'private') return at
  if (topic !== null) return topicKey(at, topic)
  return quoted ?? speakerKey(at, from.id)
}
