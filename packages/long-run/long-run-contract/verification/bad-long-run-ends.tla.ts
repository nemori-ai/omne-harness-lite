import { endingOf } from '../src/ending.ts'
import { take } from '../src/seen.ts'
import { standsOf } from '../src/standing.ts'
import { bookOf, type Book, type Seen } from '../src/values.ts'
import { meet, record, type Wrote } from '../src/write.ts'

/** A line over its rounds, on the decisions of the source: the person speaks at any moment, others change the file an ask rests on, the agent records, proves and wants to stop. Nothing ends in silence: what is left when a round ends has been told to the person. */
const NOW = '2026-12-01T00:00:00.000Z'
const LIMIT = 2
const WORDS = 2

let book: Book = bookOf({ line: 'l', by: 'person', at: NOW, through: '0' })
/** What the history has and the book has not taken yet. */
let ahead: Seen['kind'][] = []
let going = false
let said = 0
/** One file is written once, by others or by the agent. */
let written = false
/** Whether anything was said or written since the last check, and whether the round was let go all the same with checks to spare. */
let moved = false
let letGoTooSoon = false
/** What the last round ended with: nothing in the hands of the agent, something the person was told of, or neither. */
let left: 'nothing' | 'told' | 'silent' = 'nothing'
/** The wording the evidence of the ask was given for. */
let proved = 0

/** Numbers, places and words decide nothing here, so they are the same everywhere. */
function put({ head, asks, items }: Book) {
  const back = { by: 'person', why: '' } as const
  book = {
    head: {
      ...head,
      words: 0,
      changes: 0,
      ending: head.ending === null ? null : { ...head.ending, check: 'before' },
    },
    asks: asks.map(ask =>
      ask.standing.kind === 'open' && ask.standing.back !== null
        ? { ...ask, says: 'a', was: null, standing: { kind: 'open', back } }
        : { ...ask, says: 'a', was: null },
    ),
    items: items.filter(item => item.became === null).map(item => ({ ...item, no: 1 })),
  }
}
function taken() {
  put(
    take(
      book,
      ahead.map(kind => ({ kind, at: '0', paths: ['f'] }) as Seen),
    ),
  )
  ahead = []
}
const wrote = (answer: Wrote): boolean => {
  if ('ok' in answer) put(answer.ok.book)
  return 'ok' in answer
}

/** All that comes in between two looks is taken in at once, so its order is no state of its own. */
const comes = (kind: Seen['kind']): void => {
  ahead = [...ahead, kind].sort()
  moved = true
}
export const doSpeaks = () => {
  if (said >= WORDS) return
  said += 1
  comes('word')
  going = true
}
export const doOthersChange = () => {
  if (written) return
  written = true
  comes('change')
}
export const doWrites = () => {
  if (!going || written) return
  written = true
  comes('wrote')
}
export const doRecords = (as: 'ask' | 'tighten' | 'aside') => {
  if (!going) return
  taken()
  if (book.items.length === 0 || (as === 'ask' && book.head.asks === 1)) return
  const words = 'new' as const
  const given = {
    ask: { words, asks: [{ says: 'a' }] },
    tighten: { words, changes: [{ ask: 'R1' as const, says: 'b' }] },
    aside: { words, aside: 'talk' },
  }[as]
  wrote(record(book, given, '0'))
}
export const doProves = () => {
  if (!going) return
  taken()
  const evidence = { saw: 's', again: 'g', calls: ['c'], paths: ['f'] }
  if (wrote(meet(book, [{ ask: 'R1', evidence }]))) proved = book.asks[0]?.revision ?? 0
}
export const doEnds = () => {
  if (!going) return
  // Broken on purpose: what came in since the last write is not looked at before the round ends.
  const { ending, head } = endingOf(book, { check: 'now', now: NOW, limit: LIMIT })
  const isTold = head.stuck || left === 'told'
  put({ ...book, head: { ...head, stuck: false } })
  letGoTooSoon ||= ending.kind === 'stuck' && moved && (head.ending?.sent ?? 0) < LIMIT
  moved = false
  if (ending.kind === 'send-on') return
  going = false
  taken()
  const { items, open } = standsOf(book, NOW)
  if (items.length === 0 && open.every(row => row.with !== 'agent')) left = 'nothing'
  else left = ending.kind === 'stuck' && isTold ? 'told' : 'silent'
}

export const invNothingEndsInSilence = () => left !== 'silent'
export const invEvidenceIsForTheWording = () =>
  book.asks.every(ask => ask.standing.kind !== 'met' || ask.revision === proved)
export const invItIsNotLetGoWhileItWorks = () => !letGoTooSoon
export const invItIsSentOnSoOften = () => (book.head.ending?.sent ?? 0) <= LIMIT
