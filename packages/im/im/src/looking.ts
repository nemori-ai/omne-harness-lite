import {
  filled,
  lookKey,
  type Asked,
  type Brief,
  type Exchange,
  type Filled,
  type ImExchanges,
  type ImOutcome,
  type Look,
} from '@omne-harness/im-contract'
import { done, refused, UNAVAILABLE } from './answers.ts'
import type { BriefOf } from './briefs.ts'
import type { Deps } from './deps.ts'
import { shownAs } from './previews.ts'

type Found = Readonly<{
  exchange: Exchange
  brief: Brief
  look: Look
  args: Extract<Filled, { kind: 'filled' }>['args']
}>

/** Looks up for a colleague what the person opened for them. Everything is read anew at each use: what they closed a moment ago is closed. */
export function createLooking(
  { store, services }: Pick<Deps, 'store' | 'services'>,
  briefOf: BriefOf,
): Pick<ImExchanges, 'look' | 'previewLook'> {
  /** The one talk this conversation answers in the name of the person, where it goes on. */
  async function answered(tenant: string, session: string): Promise<ImOutcome<Exchange>> {
    const read = await store.answeredBy(tenant, session)
    if (read.kind !== 'read') return UNAVAILABLE
    const mine = read.value.find(({ home }) => home?.kind === 'reply')
    if (mine === undefined) return refused({ kind: 'answers-nobody' })
    if (mine.state === 'talking') return done(mine)
    const why = mine.state === 'taken' ? 'taken-over' : mine.state
    return refused({ kind: 'not-clear', why, exchange: mine })
  }

  async function found(tenant: string, { session, what, given }: Asked): Promise<ImOutcome<Found>> {
    const mine = await answered(tenant, session)
    if (mine.kind !== 'done') return mine
    const read = await briefOf(tenant, mine.value)
    if (read.kind !== 'read') return UNAVAILABLE
    const brief = read.value
    const look = brief?.looks.find(({ name }) => name === what)
    if (brief === null || look === undefined)
      return refused({
        kind: 'not-opened',
        what,
        opened: brief?.looks.map(({ name }) => name) ?? [],
      })
    const asked = filled(look, given)
    return asked.kind === 'unfilled'
      ? refused(asked)
      : done({ exchange: mine.value, brief, look, args: asked.args })
  }

  return {
    async previewLook(tenant, asked) {
      const read = await found(tenant, asked)
      if (read.kind !== 'done') return read
      const { exchange, brief, look, args } = read.value
      const to = shownAs(exchange.place, exchange.with?.name ?? exchange.place.name)
      return done({ key: lookKey(brief, look), name: look.name, to, args })
    },
    async look(tenant, asked) {
      const read = await found(tenant, asked)
      if (read.kind !== 'done') return read
      const { look, args } = read.value
      const answer = await services.ask(tenant, look, args).catch(() => ({ kind: 'away' }) as const)
      return answer.kind === 'answered'
        ? done({ name: look.name, text: answer.text })
        : refused({ kind: 'not-looked-up', why: answer.kind })
    },
  }
}
