import type { Brief, BriefShows, Exchange } from '@omne-harness/im-contract'
import type { BriefOf } from './briefs.ts'
import type { Deps } from './deps.ts'
import type { Hearing } from './hearing.ts'
import type { Opened } from './records.ts'
import type { Register } from './register.ts'
import { titleOf } from './told.ts'

const isSame = (one: BriefShows | null, other: BriefShows | null): boolean =>
  one?.workspace === other?.workspace && one?.instance === other?.instance
const requestOf = ({ id, given }: Exchange, shows: BriefShows | null): string =>
  `im/reply/${id}/${String(given)}/${shows === null ? '' : `${shows.workspace}/${shows.instance}`}`

/** The conversation that answers in the name of the person. Which one it will be is written down before it is opened, so a fall opens the same one. */
export function createOpening(
  { store, talks, clock }: Pick<Deps, 'store' | 'talks' | 'clock'>,
  register: Register,
  { stops }: Pick<Hearing, 'stops'>,
  briefOf: BriefOf,
) {
  /** Names the next one. What a conversation has read stays in it, so one that was shown something else answers no more. */
  async function names(
    tenant: string,
    exchange: Exchange,
    { shows }: Brief,
  ): Promise<Readonly<{ exchange: Exchange; opened: Opened }> | null> {
    const before = exchange.home?.session ?? null
    if (before !== null) await talks.callsOff(tenant, { session: before, unread: null })
    const request = requestOf(exchange, shows)
    const session = talks.named(tenant, request)
    const opened: Opened = {
      session,
      exchange: exchange.id,
      request,
      shows,
      state: 'opening',
      at: clock.now(),
    }
    const home = { kind: 'reply', session } as const
    const named = await register.change(tenant, exchange.id, async now => {
      const isStill = now.state === 'talking' && now.home?.kind === 'reply'
      if (!isStill || now.home.session !== exchange.home?.session) return { answer: null }
      const next = { ...now, home, batch: null }
      return { command: { exchange: next, opened }, answer: { exchange: next, opened } }
    })
    return named.kind === 'read' ? named.value : null
  }

  /** The brief an exchange is answered by now and the conversation that answers it, open; null: not now. */
  async function ready(
    tenant: string,
    exchange: Exchange,
  ): Promise<Readonly<{ exchange: Exchange; brief: Brief }> | null> {
    const read = await briefOf(tenant, exchange)
    if (read.kind !== 'read') return null
    if (read.value === null) {
      await stops(tenant, exchange.id, 'no-brief')
      return null
    }
    const brief = read.value
    const session = exchange.home?.session ?? null
    const held = session === null ? null : await store.opened(tenant, session)
    if (held !== null && held.kind !== 'read') return null
    const opened = held?.value ?? null
    const isKept =
      opened !== null &&
      opened.state !== 'gone' &&
      (isSame(opened.shows, brief.shows) || exchange.handing !== null)
    const at = isKept ? { exchange, opened } : await names(tenant, exchange, brief)
    if (at === null) return null
    if (at.opened.state !== 'opening') return { exchange: at.exchange, brief }
    const words = await store.words(tenant, exchange.id)
    if (words.kind !== 'read') return null
    const title = titleOf(at.exchange, words.value)
    const answer = await talks.open(tenant, { ...at.opened, title }).catch(() => 'unknown' as const)
    if (answer === 'refused') await stops(tenant, exchange.id, 'unopened')
    if (answer !== 'open') return null
    const written = await register.write(tenant, { opened: { ...at.opened, state: 'open' } })
    return written === 'written' ? { exchange: at.exchange, brief } : null
  }

  return {
    ready,
    /** It was put away: it is no more among those that answer, and is still known as one that did. */
    async isGone(tenant: string, session: string): Promise<void> {
      const held = await store.opened(tenant, session)
      if (held.kind === 'read' && held.value !== null)
        await register.write(tenant, { opened: { ...held.value, state: 'gone' } })
    },
  }
}
export type Opening = ReturnType<typeof createOpening>
