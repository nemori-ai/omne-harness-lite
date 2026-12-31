import type { At, Facts, Raised, Review, Said } from '@omne-harness/guardian-contract'

/** `line`: the line of work these are the words of. `last` names the last thing the person said, and moves with it. */
export type Words = Readonly<{
  line: string
  last: string
  said: readonly Said[]
  drafted: readonly string[]
}>

export type Asked = Readonly<{
  at: At
  review: string
  attempt: number
  model: string
  state: unknown
  questions: unknown
}>
/** `silent`: it ended, and nobody answered. `unknown`: it may still answer. */
export type Reply =
  /** `taken`: called once the outcome is kept; until then the same answer is read again. */
  | Readonly<{ kind: 'answered'; answers: unknown; taken?: () => Promise<void> }>
  | Readonly<{ kind: 'silent' }>
  | Readonly<{ kind: 'unknown' }>
  | Readonly<{ kind: 'no-route' }>

export type Kept = Readonly<{
  id: string
  line: string
  last: string
  /** What it is about, whichever raising of it this is. */
  content: string
  act: string
  model: string
  criteria: string
  atMs: number
  review: Review
}>

export interface Reviews {
  read(at: At, id: string): Promise<Kept | null>
  /** The outcomes of a line since the person last spoke, the latest first, no more than so many. */
  lately(at: At, line: string, last: string, most: number): Promise<readonly Kept[]>
  /** Of the whole tenant, whatever the line: whether reviews come about at all now. */
  latest(at: At, most: number): Promise<readonly Kept[]>
  /** Kept only where it follows what is kept: null is the first of its name. False: somebody was faster. */
  keep(at: At, before: Review | null, next: Kept): Promise<boolean>
}

export type GuardianLimits = Readonly<{
  /** How long one review may take, counted while this computer is awake. */
  actionMs: number
  connectionMs: number
  attempts: number
  /** So many held back one after another: the next go to the person. */
  heldInARow: number
  /** So many not reviewed one after another: nobody is asked for a while. */
  failedInARow: number
  pauseMs: number
  saidCharacters: number
  argumentCharacters: number
}>

export type GuardianPorts = Readonly<{
  words: Readonly<{ read(at: At): Promise<Words | 'unavailable'> }>
  facts: Readonly<{ of(raised: Raised, words: Words): Promise<Facts> }>
  decisions: Readonly<{ ask(asked: Asked, signal: AbortSignal): Promise<Reply> }>
  reviews: Reviews
  model(at: At): Promise<string | 'unavailable'>
  limits: GuardianLimits
  clock: Readonly<{ now(): number; after(ms: number, then: () => void): () => void }>
  warn(line: string): void
}>
