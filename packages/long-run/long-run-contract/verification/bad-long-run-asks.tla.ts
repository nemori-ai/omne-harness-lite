import { bookOf, type Ask, type Book, type Let } from '../src/values.ts'
import { answer, hand, meet, record, type Reply, type Wrote } from '../src/write.ts'

/** One ask and the one question about it, on the decisions of the source: the agent asks, takes it back, or records that the person answered in words; the person answers on the card, and what they said is delivered twice. An answer moves the book once, and a card that can be answered is one the ask waits on. */
const ASK: Ask = {
  no: 1,
  says: 'a',
  was: null,
  revision: 1,
  since: '0',
  next: null,
  standing: { kind: 'open', back: null },
}
const FIRST = bookOf({ line: 'l', by: 'person', at: '0', through: '0' })
const WORD = { kind: 'word', no: 1, at: '0', paths: [], became: null } as const

let book: Book = { ...FIRST, head: { ...FIRST.head, asks: 1 }, asks: [ASK] }
let card: 'none' | 'open' | 'answered' | 'closed' = 'none'
/** What an answered card still brings, and how often it was brought: a delivery may come again. */
let brings: Reply | null = null
let brought = 0
let moved = 0
let words = 0
let lets: Let | null = null

const wrote = (answered: Wrote): boolean => {
  if ('ok' in answered) book = { ...answered.ok.book, items: [] }
  return 'ok' in answered
}
const standing = () => book.asks[0]!.standing

export const doAsks = (what: 'question' | 'drop' | 'looser') => {
  if (card !== 'none') return
  lets = what === 'question' ? null : what === 'drop' ? { kind: what } : { kind: what, says: 'c' }
  const wait = { for: 'person', call: 'c', question: 'q', ifNoAnswer: 'n', lets } as const
  if (wrote(hand(book, [{ ask: 'R1', wait }]))) card = 'open'
}
export const doTakesBack = () => void wrote(hand(book, [{ ask: 'R1', wait: null }]))
export const doProves = () => {
  const evidence = { saw: 's', again: null, calls: [], paths: [] }
  wrote(meet(book, [{ ask: 'R1', evidence }]))
}
export const doRecords = (as: 'answers' | 'tighten' | 'reopens') => {
  if (words === 1) return
  book = { ...book, items: [WORD] }
  const given = {
    answers: { words: 'new' as const, answers: ['R1' as const] },
    tighten: { words: 'new' as const, changes: [{ ask: 'R1' as const, says: 'b' }] },
    reopens: { words: 'new' as const, reopens: [{ ask: 'R1' as const, why: 'no' }] },
  }[as]
  // Broken on purpose: the call that still asks is forgotten, so its card stays up with nothing waiting on it.
  if (wrote(record(book, given, '0'))) {
    words = 1
    book = { ...book, head: { ...book.head, stops: [] } }
  }
  book = { ...book, items: [] }
}
/** The person answers the card while the call may be on its way to be stopped: whichever comes first closes it. */
export const doAnswers = (how: 'let' | 'kept' | 'said') => {
  if (card !== 'open') return
  card = 'answered'
  brings = how === 'said' ? { kind: how, what: 'w' } : { kind: how }
}
export const doStopsTheCall = () => {
  if (!book.head.stops.includes('c')) return
  if (card === 'open') card = 'closed'
  book = { ...book, head: { ...book.head, stops: [] } }
}
export const doDelivers = () => {
  if (brings === null || brought === 2) return
  brought += 1
  const before = JSON.stringify(book.asks)
  wrote(answer(book, 'c', [{ ask: 'R1', reply: brings }], '0'))
  if (JSON.stringify(book.asks) !== before) moved += 1
}

export const invAnAnswerCountsOnce = () => moved <= 1
/** A card that can be answered is one the ask waits on, or its call is about to be stopped. */
export const invAnOpenCardIsWaitedOn = () =>
  card !== 'open' || standing().kind === 'waits' || book.head.stops.includes('c')
/** Only the person lets an ask go or be less: both come from a card that asked for just that. */
export const invOnlyThePersonLetsGo = () =>
  standing().kind !== 'dropped' || (lets?.kind === 'drop' && brings?.kind === 'let')
