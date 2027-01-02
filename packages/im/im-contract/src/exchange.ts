import type { Heard, Place } from './heard.ts'

export type ExchangeState = 'talking' | 'taken' | 'stopped' | 'over'
export type StopReason =
  | 'no-brief'
  | 'unopened'
  | 'removed'
  | 'too-many'
  | 'archived'
  | 'asked'
  | 'late'
export type HomeKind = 'reply' | 'work'
export type Home = Readonly<{ kind: HomeKind; session: string | null }>

/** One thing talked about with colleagues. Words are counted as they are taken down, so what was written can be told from what came after it. */
export type Exchange = Readonly<{
  id: string
  account: string
  place: Place
  with: Readonly<{ id: string; name: string }> | null
  topic: string | null
  state: ExchangeState
  why: StopReason | null
  home: Home | null
  heard: number
  /** The number of the last word handed to the session that answers. `briefed`: when the note was written that went with it. `watched`: the same number, until it is known how the round it began ended. */
  given: number
  batch: Readonly<{ from: number; to: number }> | null
  /** The number of the last word there was when the assistant last spoke, or was told that nothing is owed. */
  answered: number
  handing: number | null
  /** What is still to be called off in the conversation that answers. `stale`: a draft written before the words it was given last. `void`: whatever it is at. */
  draft?: 'stale' | 'void'
  briefed?: string
  watched?: number
  noted: boolean
  outsiders: boolean
  /** It goes on from words fetched too late: until the next new word it may only be drafted. */
  onlyDrafts: boolean
  introduced: boolean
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
