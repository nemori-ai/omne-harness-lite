export type PlaceKind = 'group' | 'private'
export type Place = Readonly<{ id: string; name: string; kind: PlaceKind }>
/** Who can be told apart from what a platform says. That somebody is the person themselves is never said by a platform. */
export type SpeakerKind = 'colleague' | 'bot' | 'outsider' | 'unknown'
export type Speaker = Readonly<{ id: string; name: string; kind: SpeakerKind }>
/** `unsaid`: the platform only tells of what is addressed, or does not tell which is. */
export type Addressed = 'yes' | 'no' | 'unsaid'
export type AttachedFile = Readonly<{ name: string; type: string }>

/** One thing a platform told, in the one shape every platform is turned into. The text, the names and the topic are words from outside. */
export type Heard = Readonly<{
  /** The platform's own, one in the account. For `edited` and `withdrawn`, the id of this event; `of` names the message. */
  id: string
  kind: 'said' | 'edited' | 'withdrawn'
  of: string | null
  place: Place
  topic: string | null
  quotes: string | null
  from: Speaker
  addressed: Addressed
  text: string
  files: readonly AttachedFile[]
  at: string
}>

/** One the person bound is themselves; somebody a platform cannot place is treated as outside the company. */
export type SpeaksAs = SpeakerKind | 'self'
export const isOutside = (kind: SpeakerKind): boolean => kind === 'outsider' || kind === 'unknown'
