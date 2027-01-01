import {
  askIdOf,
  itemIdOf,
  type Ask,
  type AskId,
  type Book,
  type Evidence,
  type Item,
  type ItemId,
  type Wait,
} from './values.ts'

/** Where one ask stands for whoever reads the book: the two pages and the check before stopping are all made from this. */
export type Row = Readonly<{ id: AskId; ask: Ask }> &
  (
    | Readonly<{ with: 'agent' }>
    | Readonly<{ with: 'always' }>
    | Readonly<{ with: 'person'; wait: Extract<Wait, { for: 'person' }> }>
    | Readonly<{ with: 'time' | 'event'; wait: Wait }>
    | Readonly<{ with: 'nobody'; evidence: Evidence }>
  )

type Left = Exclude<Row, { with: 'always' }>
export type Stands = Readonly<{
  /** Asks that are not met, in the order they were asked. */
  open: readonly Left[]
  /** Asks that are met and can be looked at again, and those nobody can look at again. `rules`: what holds for all the work, never done. */
  met: readonly Left[]
  unchecked: readonly Left[]
  rules: readonly Row[]
  /** Words and changes that have no outcome yet. */
  items: readonly Readonly<{ id: ItemId; item: Item }>[]
}>

/** `now`: a wait for a time that has come is over. */
function rowOf(ask: Ask, now: string): Row | null {
  const { standing } = ask
  const row = { id: askIdOf(ask.no), ask }
  switch (standing.kind) {
    case 'dropped':
      return null
    case 'open':
      return { ...row, with: ask.holds === true ? 'always' : 'agent' }
    case 'met':
      return { ...row, with: 'nobody', evidence: standing.evidence }
    case 'waits': {
      const { wait } = standing
      if (wait.for === 'person') return { ...row, with: 'person', wait }
      if (wait.for === 'time' && Date.parse(wait.until) <= Date.parse(now))
        return { ...row, with: 'agent' }
      return { ...row, with: wait.for, wait }
    }
  }
}

export function standsOf(book: Book, now: string): Stands {
  const rows = book.asks.map(ask => rowOf(ask, now)).filter(row => row !== null)
  const met = rows.filter(row => row.with === 'nobody')
  return {
    open: rows.filter(row => row.with !== 'nobody' && row.with !== 'always'),
    met: met.filter(row => row.evidence.again !== null),
    unchecked: met.filter(row => row.evidence.again === null),
    rules: rows.filter(row => row.with === 'always'),
    items: book.items
      .filter(item => item.became === null)
      .map(item => ({ id: itemIdOf(item), item })),
  }
}

export const withAgent = ({ open }: Stands): readonly Row[] =>
  open.filter(row => row.with === 'agent')

/** The earliest time an ask waits for, or null. */
export function dueOf({ asks }: Pick<Book, 'asks'>): string | null {
  const times = asks.flatMap(({ standing }) =>
    standing.kind === 'waits' && standing.wait.for === 'time' ? [standing.wait.until] : [],
  )
  return times.sort((one, other) => Date.parse(one) - Date.parse(other))[0] ?? null
}
