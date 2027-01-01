import type { Exchange, Heard } from '@omne-harness/im-contract'
import type { StoreRead, WriteCommand } from './command.ts'
import type { Talks } from './ports.ts'
import type { ImStore } from './store.ts'
import { closed, heardIn } from './taking-down.ts'

/** What was heard could not be written down: whoever brought it must not call it taken. */
export class NotTaken extends Error {
  constructor() {
    super('what was heard could not be written down')
  }
}
export const heldOf = <T>(answer: StoreRead<T>): T => {
  if (answer.kind !== 'read') throw new NotTaken()
  return answer.value
}
export const ownIn = ({ id }: Heard): string => id.slice(id.lastIndexOf(':') + 1)

/** It hangs on a thread nobody knows, in a group where something of ours may have opened one: until that is known, it cannot be told whose it is. */
export async function mayAnswerUs(
  store: Pick<ImStore, 'goingOn'>,
  tenant: string,
  account: string,
  { place, topic }: Heard,
): Promise<boolean> {
  if (topic === null || place.kind !== 'group') return false
  const read = await store.goingOn(tenant, account, place.id)
  if (read.kind !== 'read') throw new NotTaken()
  return read.value.some(({ isUnsettled }) => isUnsettled)
}

/** What is over and had its conversation put away since is answered from a new one. */
export async function renewed(
  talks: Pick<Talks, 'stands'>,
  tenant: string,
  exchange: Exchange,
): Promise<Exchange> {
  const { state, home } = exchange
  if (state !== 'over' || home?.kind !== 'reply' || home.session === null) return exchange
  const stands = await talks.stands(tenant, home.session).catch(() => null)
  return stands?.kind !== 'read' || stands.value === 'open'
    ? exchange
    : { ...exchange, home: { ...home, session: null } }
}

export async function changed(
  store: Pick<ImStore, 'word'>,
  tenant: string,
  exchange: Exchange,
  heard: Heard,
  isThem: boolean,
): Promise<WriteCommand | null> {
  const { account } = exchange
  const kept = heldOf(await store.word(tenant, account, heard.of ?? ''))
  if (kept !== null && kept.no > (exchange.handing ?? exchange.given)) {
    const text = heard.kind === 'withdrawn' ? '' : heard.text
    const id = closed(exchange.id, account, heard)
    return {
      exchange,
      rewords: {
        ...kept,
        text,
        files: heard.kind === 'withdrawn' ? [] : heard.files,
        kind: heard.kind === 'withdrawn' ? 'withdrawn' : 'said',
      },
      word: id,
    }
  }
  if (exchange.state !== 'talking' && exchange.state !== 'taken') return null
  return heardIn(exchange, account, heard, { isThem, isLate: false })
}

/** Asked in the open of a group that has threads, the assistant answers in the thread of that very message: it is a talk of its own, whatever else that colleague asked before. What the person asked them is answered there as well. */
export const beginsThread = (heard: Heard, hasTopics: boolean, found: Exchange | null): boolean =>
  hasTopics &&
  heard.kind === 'said' &&
  heard.place.kind === 'group' &&
  heard.topic === null &&
  heard.quotes === null &&
  heard.addressed === 'yes' &&
  (found?.home?.kind !== 'work' || found.state === 'over')
