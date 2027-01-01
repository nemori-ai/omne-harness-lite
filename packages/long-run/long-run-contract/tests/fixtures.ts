import {
  answer,
  hand as hands,
  bookOf,
  record,
  take,
  type Book,
  type Evidence,
  type AskId,
  type Recording,
  type Reply,
  type Wait,
  type Seen,
  type Wrote,
} from '@omne-harness/long-run-contract'

export const NOW = '2026-12-31T08:00:00.000Z'
export const EMPTY = bookOf({ line: 'line', by: 'person', at: NOW, through: '0' })
export const word = (at: string): Seen => ({ kind: 'word', at })
export const change = (at: string, ...paths: string[]): Seen => ({ kind: 'change', at, paths })
export const wrote = (at: string, ...paths: string[]): Seen => ({ kind: 'wrote', at, paths })
export const saw = (more: Partial<Evidence> = {}): Evidence => ({
  saw: '100 rows',
  again: 'python3 desk.py check',
  calls: ['s1:c1'],
  paths: ['HT/台账.csv'],
  ...more,
})
export function ok(answer: Wrote): Book {
  if ('refused' in answer) throw new Error(JSON.stringify(answer.refused))
  return answer.ok.book
}
export const refused = (answer: Wrote) => ('refused' in answer ? answer.refused : null)
export const said = (book: Book, given: Omit<Recording, 'words'>, at = '1'): Book =>
  ok(record(take(book, [word(at)]), { words: 'new', ...given }, `${at}r`))
/** A book with these asks, all from one word. */
export const asking = (...says: string[]): Book =>
  said(EMPTY, { asks: says.map(each => ({ says: each })) })
/** The same with one rule after them. */
export const holding = (rule: string, ...says: string[]): Book =>
  said(EMPTY, { asks: [...says.map(each => ({ says: each })), { says: rule, holds: true }] })
export const standingOf = (book: Book, no = 1) => book.asks[no - 1]?.standing
export const hand = (book: Book, ask: AskId, wait: Wait | null) => hands(book, [{ ask, wait }])
export const reply = (book: Book, call: string, said: Reply, at: string) =>
  answer(book, call, [{ ask: 'R1', reply: said }], at)
