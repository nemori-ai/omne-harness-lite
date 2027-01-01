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

  /** The conversation that answers as it was written down, where it still does by this brief; `unread`: that cannot be told. */
  async function kept(
    tenant: string,
    { home, handing }: Exchange,
    brief: Brief,
  ): Promise<Opened | null | 'unread'> {
    if (home?.session == null) return null
    const held = await store.opened(tenant, home.session)
    if (held.kind !== 'read') return 'unread'
    const opened = held.value
    if (opened === null || opened.state === 'gone') return null
    return isSame(opened.shows, brief.shows) || handing !== null ? opened : null
  }

  /** Whether it is there now: opened, where it was only named before. */
  async function isOpen(tenant: string, exchange: Exchange, opened: Opened): Promise<boolean> {
    if (opened.state !== 'opening') return true
    const words = await store.words(tenant, exchange.id)
    if (words.kind !== 'read') return false
    const title = titleOf(exchange, words.value)
    const answer = await talks.open(tenant, { ...opened, title }).catch(() => 'unknown' as const)
    if (answer === 'refused') await stops(tenant, exchange.id, 'unopened')
    if (answer !== 'open') return false
    return (await register.write(tenant, { opened: { ...opened, state: 'open' } })) === 'written'
  }

  /** The brief an exchange is answered by now and the conversation that answers it, open; null: not now. */
  async function ready(
    tenant: string,
    exchange: Exchange,
  ): Promise<Readonly<{ exchange: Exchange; brief: Brief }> | null> {
    const read = await briefOf(tenant, exchange)
    if (read.kind !== 'read') return null
    const brief = read.value
    if (brief === null) {
      await stops(tenant, exchange.id, 'no-brief')
      return null
    }
    const held = await kept(tenant, exchange, brief)
    if (held === 'unread') return null
    const at = held ? { exchange, opened: held } : await names(tenant, exchange, brief)
    if (at === null || !(await isOpen(tenant, at.exchange, at.opened))) return null
    return { exchange: at.exchange, brief }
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
