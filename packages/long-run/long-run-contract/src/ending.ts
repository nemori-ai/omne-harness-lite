import { standsOf, withAgent, type Stands } from './standing.ts'
import type { Book, Head } from './values.ts'

export type Ending =
  | Readonly<{ kind: 'pass' }>
  | Readonly<{ kind: 'send-on'; stands: Stands }>
  | Readonly<{ kind: 'stuck'; stands: Stands }>
export type Ended = Readonly<{ ending: Ending; head: Head }>

/** What still keeps the work from ending, as one text: the same text twice means nothing moved between two checks. */
export function sightOf(stands: Stands): string {
  const asks = withAgent(stands).map(
    ({ id, ask }) => `${id}@${ask.revision}:${ask.since}:${JSON.stringify(ask.standing)}`,
  )
  return [...stands.items.map(({ id }) => id), ...asks].join('\n')
}

/** The check before the work ends. The agent is sent on while something is in its hands, but not twice over the same sight when nothing was said or written between, and `limit` times in a row at most while no less is left. Then the work may end, and the person is to be told. */
export function endingOf(
  book: Book,
  asked: Readonly<{ check: string; now: string; limit: number }>,
): Ended {
  const { head } = book
  const stands = standsOf(book, asked.now)
  const before = head.ending
  if (before?.check === asked.check) return { ending: { kind: before.answer, stands }, head }
  const sight = sightOf(stands)
  if (sight === '') return { ending: { kind: 'pass' }, head: { ...head, ending: null } }
  const left = stands.items.length + withAgent(stands).length
  const sent = before === null || left < before.left ? 0 : before.sent
  const seen = { check: asked.check, sight, left }
  if (before?.sight === sight || sent >= asked.limit) {
    const isNews = before?.answer !== 'stuck' || before.sight !== sight
    const ending = { ...seen, answer: 'stuck', sent } as const
    return {
      ending: { kind: 'stuck', stands },
      head: { ...head, ending, stuck: head.stuck || isNews },
    }
  }
  const ending = { ...seen, answer: 'send-on', sent: sent + 1 } as const
  return { ending: { kind: 'send-on', stands }, head: { ...head, ending } }
}
