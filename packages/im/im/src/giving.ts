import { stepOf, type Brief, type Exchange } from '@omne-harness/im-contract'
import type { UsedAccounts } from './accounts.ts'
import type { Deps } from './deps.ts'
import type { Drafts } from './drafts.ts'
import type { Hearing } from './hearing.ts'
import type { Opening } from './opening.ts'
import type { Register } from './register.ts'
import type { Word } from './records.ts'
import { endedWith } from './taking-down.ts'
import { messageText, noticeText, type Answered } from './told.ts'
import { createWatching } from './watching.ts'

export const requestOf = (exchange: string, from: number, to: number, about: string): string =>
  `im/${about}/${exchange}/${String(from)}-${String(to)}`

/** Hands what was heard to the session that answers, a batch at a time. Which words are in the batch is written down before it goes, so a fall brings the same request again. */
export function createGiving(
  deps: Deps,
  register: Register,
  { stops }: Pick<Hearing, 'stops'>,
  opening: Opening,
  drafts: Drafts,
  accounts: UsedAccounts,
) {
  const { store, talks, clock, limits } = deps
  const watches = createWatching(deps, register)

  async function answeredWith(
    tenant: string,
    { account }: Exchange,
    brief: Brief,
  ): Promise<Answered> {
    const used = await accounts.of(tenant, account)
    return { brief, person: used.kind === 'done' ? used.value.use.person : null }
  }

  async function handed(
    tenant: string,
    exchange: Exchange,
    upTo: number,
    brief: Brief | null,
  ): Promise<void> {
    const session = exchange.home?.session
    if (session == null) return
    const read = await store.words(tenant, exchange.id)
    if (read.kind !== 'read') return
    const words = read.value.filter(({ no }) => no > exchange.given && no <= upTo)
    const isMessage = ({ kind }: Word): boolean => kind === 'said'
    const from = exchange.given + 1
    const both = [
      { about: 'message', words: words.filter(word => isMessage(word) && !word.meanwhile) },
      { about: 'notice', words: words.filter(word => !isMessage(word) || word.meanwhile) },
    ] as const
    // What was said while the person had it comes before what was said since.
    const parts = both[1].words.some(({ meanwhile }) => meanwhile) ? both.toReversed() : both
    const answered = brief === null ? null : await answeredWith(tenant, exchange, brief)
    let isGiven = false
    for (const { about, words: some } of parts) {
      // What was taken back before anybody read it was never said.
      const kept = some.filter(({ kind, of }) => kind !== 'withdrawn' || of !== null)
      if (kept.length === 0) continue
      const text =
        about === 'message'
          ? messageText(exchange, kept, answered)
          : noticeText(exchange, kept, answered)
      const request = requestOf(exchange.id, from, upTo, about)
      const sent = await talks
        .say(tenant, { session, request, text, about })
        .catch(() => 'unknown' as const)
      if (sent === 'gone') {
        if (brief !== null) await opening.isGone(tenant, session)
        return stops(tenant, exchange.id, 'archived')
      }
      if (sent === 'unknown') return
      isGiven = true
    }
    await register.change(tenant, exchange.id, async now =>
      now.handing === upTo
        ? {
            command: {
              exchange: {
                ...now,
                given: upTo,
                batch: isGiven ? { from, to: upTo } : now.batch,
                handing: null,
                ...(isGiven && brief !== null
                  ? { draft: 'stale' as const, briefed: brief.at, watched: upTo }
                  : {}),
              },
              forgets: { exchange: now.id, upTo },
            },
            answer: null,
          }
        : { answer: null },
    )
  }

  function isDue({ handing, given, heard, lastAt }: Exchange): boolean {
    if (handing !== null) return true
    if (given >= heard) return false
    const quietFor = Date.parse(clock.now()) - Date.parse(lastAt)
    return quietFor >= limits.gatherMs || heard - given >= limits.gather
  }

  async function gives(tenant: string, due: Exchange): Promise<void> {
    if (due.home === null || !isDue(due)) return
    const isReply = due.home.kind === 'reply'
    const ready = isReply ? await opening.ready(tenant, due) : { exchange: due, brief: null }
    if (ready === null) return
    const { exchange, brief } = ready
    if (exchange.handing !== null) return handed(tenant, exchange, exchange.handing, brief)
    const frozen = await register.change(tenant, exchange.id, async now =>
      now.state === 'talking' && now.handing === null && now.given < now.heard
        ? { command: { exchange: { ...now, handing: now.heard } }, answer: now }
        : { answer: null },
    )
    if (frozen.kind === 'read' && frozen.value !== null)
      await handed(tenant, frozen.value, frozen.value.heard, brief)
  }

  /** Nobody spoke for days: it is over. */
  async function quiets(tenant: string, exchange: Exchange): Promise<void> {
    await register.change(tenant, exchange.id, async now => {
      if (Date.parse(clock.now()) - Date.parse(now.lastAt) < limits.quietMs) return { answer: null }
      const step = stepOf(now, { kind: 'quiet' })
      const kept = await store.words(tenant, exchange.id)
      if (step.kind !== 'to' || kept.kind !== 'read') return { answer: null }
      const command = endedWith(now, step.next, step.along.tells, kept.value, clock.now())
      return { command, answer: null }
    })
  }

  return {
    /** Everything one exchange is due for. */
    async looksAfter(tenant: string, id: string): Promise<void> {
      const read = await store.exchange(tenant, id)
      if (read.kind !== 'read' || read.value === null) return
      const exchange = read.value
      const isSettled = await drafts.settles(tenant, exchange)
      // What was void when the person had it is over before anything new is given.
      if (!isSettled && exchange.draft === 'void') return
      if (exchange.state === 'talking') await gives(tenant, exchange)
      if (exchange.watched !== undefined) await watches(tenant, id)
      if (Date.parse(clock.now()) - Date.parse(exchange.lastAt) >= limits.quietMs)
        await quiets(tenant, exchange)
    },
  }
}
