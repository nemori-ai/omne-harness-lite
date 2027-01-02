import type {
  AccountStanding,
  AttachedFile,
  BriefShows,
  Exchange,
  Landed,
  NotBegun,
  SendState,
  Speaker,
} from '@omne-harness/im-contract'

/** One thing somebody said, kept with its words only until it is with the session that answers. */
export type Word = Readonly<{
  id: string
  account: string
  exchange: string
  no: number
  /** `made`: what the person let pass of a thing that was made for them; `unmade`: nothing came of it so far. */
  kind: 'said' | 'edited' | 'withdrawn' | 'made' | 'unmade'
  of: string | null
  from: Speaker
  own: boolean
  meanwhile: boolean
  text: string
  files: readonly AttachedFile[]
  at: string
}>

export type Sending = Readonly<{
  id: string
  /** What the platform is told to carry: random, so that it tells nothing. */
  mark: string
  account: string
  exchange: string
  session: string
  state: SendState
  revision: number
  text: string
  to: Readonly<{ person: string | null; topic: string | null; place: Exchange['place'] | null }>
  at: string
  seen: number
  looks: number
  due: string | null
  landed: Landed | null
  why: string | null
}>

/** A conversation that answers in the name of the person. `opening`: it may not be there yet. `gone`: it was put away. */
export type Opened = Readonly<{
  session: string
  exchange: string
  request: string
  shows: BriefShows | null
  state: 'opening' | 'open' | 'gone'
  at: string
}>

/** Something the person has to be told, kept until somebody took it. */
export type Owed = Readonly<{
  id: string
  kind:
    | 'somebody-looks-for-you'
    | 'left-unanswered'
    | 'not-passed-on'
    | 'not-answered'
    | 'not-begun'
    | 'unsure'
    | 'not-hearing'
    | 'late'
  exchange: string | null
  place: string
  who: string
  text: string
  at: string
  why?: NotBegun
}>
/** What is remembered of one account. `marks`: whether the numbers of messages come back there; null: nobody looked yet. */
export type AccountNote = Readonly<{
  cursor: string | null
  marks: boolean | null
  standing: AccountStanding | null
}>
