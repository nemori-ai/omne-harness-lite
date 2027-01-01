import {
  hasWaiting,
  type AccountView,
  type Exchange,
  type ReadBack,
} from '@omne-harness/im-contract'
import type { ImAccountView, ImExchangeView, ImMessageView } from '@omne-harness/im-protocol'

export function exchangeOf(exchange: Exchange): ImExchangeView {
  const { id, place, with: other, state, why, home, lastAt } = exchange
  return {
    id,
    with: other?.name ?? place.name,
    place: place.kind,
    state,
    why: why === 'unopened' ? 'no-brief' : why === 'late' ? 'asked' : why,
    answers: home?.kind === 'reply' ? 'assistant' : 'conversation',
    session: home?.session ?? null,
    ...(why === 'unopened' ? { unopened: true } : {}),
    ...(why === 'late' ? { late: true } : {}),
    waiting: hasWaiting(exchange),
    lastAt,
  }
}

export const accountOf = ({ account, platform, standing }: AccountView): ImAccountView => ({
  account,
  platform,
  state: standing?.state ?? null,
  faults: standing?.faults ?? [],
  name: standing?.name ?? null,
  since: standing?.since ?? null,
  ...(standing?.boundAs == null ? {} : { boundAs: standing.boundAs }),
})

export const messagesOf = ({ history }: ReadBack): readonly ImMessageView[] =>
  history.kind === 'read'
    ? history.messages.map(({ id, from, text, at }) => ({
        id,
        from: from.name,
        ours: from.kind === 'bot',
        text,
        at,
      }))
    : []
