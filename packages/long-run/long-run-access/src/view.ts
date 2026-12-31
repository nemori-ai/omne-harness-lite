import {
  itemIdOf,
  standsOf,
  type Page,
  type Row,
  type SaidPage,
  type Wait,
} from '@omne-harness/long-run-contract'
import type {
  LongRunAskView,
  LongRunLineView,
  LongRunSaidView,
} from '@omne-harness/long-run-protocol'

function waitsOf(wait: Wait): string {
  switch (wait.for) {
    case 'person':
      return wait.question
    case 'time':
      return wait.until
    case 'event':
      return wait.event
  }
}

function askOf(row: Row): LongRunAskView {
  const { says, was, next, standing } = row.ask
  const met = row.with === 'nobody' ? row.evidence : null
  return {
    id: row.id,
    says,
    was,
    next,
    with: row.with,
    waits: 'wait' in row ? waitsOf(row.wait) : null,
    back: standing.kind === 'open' && standing.back !== null ? standing.back.why : null,
    met: met === null ? null : { saw: met.saw, again: met.again },
  }
}

export function lineOf({ book, quotes, now, told }: Page): LongRunLineView {
  const { open, met, unchecked, items } = standsOf(book, now)
  const { asked, open: moved } = told
  return {
    openedBy: book.head.openedBy,
    openedAt: book.head.openedAt,
    asks: [...open, ...met, ...unchecked].map(askOf),
    items: items.map(({ item }) => {
      const id = itemIdOf(item)
      const says = item.kind === 'word' ? (quotes[id] ?? null) : item.paths.join('、')
      return { id, kind: item.kind, says }
    }),
    words: book.head.words,
    told: {
      asks: asked.asks,
      open: [...moved.words, ...moved.changes, ...moved.again],
      more: asked.more + moved.more,
    },
  }
}

export const saidOf = ({ said }: SaidPage): readonly LongRunSaidView[] =>
  said.map(({ id, says, opening, became }) => ({ id, says, opening, became }))
