import {
  ANSWERED_IN_WORDS,
  CLOSED_UNANSWERED,
  itemIdOf,
  standsOf,
  type Ask,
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

function backOf({ standing }: Ask): LongRunAskView['back'] {
  if (standing.kind !== 'open' || standing.back === null) return null
  const { by, why } = standing.back
  if (why === ANSWERED_IN_WORDS) return { by: 'answered', why }
  return why === CLOSED_UNANSWERED ? { by: 'closed', why } : { by, why }
}

function askOf(row: Exclude<Row, { with: 'always' }>): LongRunAskView {
  const { says, was, next } = row.ask
  const met = row.with === 'nobody' ? row.evidence : null
  return {
    id: row.id,
    says,
    was,
    next,
    with: row.with,
    waits: 'wait' in row ? waitsOf(row.wait) : null,
    back: backOf(row.ask),
    met: met === null ? null : { saw: met.saw, again: met.again },
  }
}

export function lineOf({ book, quotes, now, told }: Page): LongRunLineView {
  const { open, rules, met, unchecked, items } = standsOf(book, now)
  const { asked, open: moved } = told
  return {
    openedBy: book.head.openedBy,
    openedAt: book.head.openedAt,
    asks: [...open, ...met, ...unchecked].map(askOf),
    ...(rules.length === 0
      ? {}
      : { rules: rules.map(({ id, ask: { says, was } }) => ({ id, says, was })) }),
    items: items.map(({ item }) => {
      const id = itemIdOf(item)
      const says = item.kind === 'word' ? (quotes[id] ?? null) : item.paths.join('、')
      return { id, kind: item.kind, says }
    }),
    words: book.head.words,
    told: {
      asks: [...(asked.rules ?? []), ...asked.asks],
      open: [...moved.words, ...moved.changes, ...moved.again],
      more: asked.more + moved.more,
    },
  }
}

export const saidOf = ({ said }: SaidPage): readonly LongRunSaidView[] =>
  said.map(({ id, says, opening, became }) => ({ id, says, opening, became }))
