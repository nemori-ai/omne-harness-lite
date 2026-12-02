import type { NoteInput, Noted, Outcome, PortAnswer } from '@omne-harness/drb-contract'
import {
  admit,
  memberAt,
  reach,
  refusal,
  standingOf,
  DRB_KIND,
  type Actor,
  type Asker,
  type DrbId,
  type Json,
  type MemberPath,
  type Standing,
} from '@omne-harness/drb-contract'
import { done, refused, unavailable, uncommitted, unread, UNKNOWN } from '../outcome.ts'
import { pathOf } from './address.ts'
import { liveOf, NO_PORT, type DrbDependencies } from './context.ts'
import { reconcile } from './reach.ts'

const ported = (answer: PortAnswer): Outcome<null> => {
  if (answer.kind === 'done') return done(null)
  if (answer.kind === 'unknown') return UNKNOWN
  return answer.kind === 'unavailable'
    ? unavailable(answer.reason)
    : refused({
        code: 'refused-by-consumer',
        reason: answer.reason,
        next: 'show says how it stands',
      })
}

const NO_WORDS = refusal('invalid-note', 'a remark says something', 'give the words of the remark')

const OUT_OF_REACH = refusal(
  'out-of-reach',
  'what this consumer selected does not reach this DRB',
  'use it, or a DRB that has it as a member, first',
)

/** What a consumer does with a DRB. The selection and the subscriptions are facts of others: this only asks and records. */
export function createUse(deps: DrbDependencies) {
  const { store, clock } = deps

  async function inUse(asker: Asker, drb: DrbId): Promise<Outcome<null>> {
    const read = await store.get(asker.tenant, drb)
    if (read.kind === 'unavailable') return unread(read)
    const admission = admit('work', standingOf(read.value ?? undefined))
    return admission.kind === 'refused' ? refused(admission.refusal) : done(null)
  }

  async function reaches(asker: Asker, consumer: string, drb: DrbId): Promise<Outcome<null>> {
    const { consumers } = deps.ports()
    if (consumers === undefined) return unavailable(NO_PORT('consumers'))
    const selected = await consumers.selected(asker.tenant, consumer)
    if (selected.kind === 'unavailable') return unavailable(selected.reason)
    const live = await store.live(asker.tenant)
    if (live.kind === 'unavailable') return unread(live)
    const tenant = new Map(live.value.map(each => [each.id, each]))
    const from = selected.value === null ? null : { kind: DRB_KIND, identity: selected.value }
    return reach(tenant, from).includes(drb) ? done(null) : refused(OUT_OF_REACH)
  }

  return {
    async use(
      asker: Asker,
      by: Actor,
      consumer: string,
      drb: DrbId,
      request: string,
    ): Promise<Outcome<null>> {
      const admitted = await inUse(asker, drb)
      if (admitted.kind !== 'done') return admitted
      const { consumers } = deps.ports()
      if (consumers === undefined) return unavailable(NO_PORT('consumers'))
      return ported(await consumers.select(asker, consumer, drb, request))
    },

    async leave(
      asker: Asker,
      by: Actor,
      consumer: string,
      request: string,
    ): Promise<Outcome<DrbId | null>> {
      const { consumers } = deps.ports()
      if (consumers === undefined) return unavailable(NO_PORT('consumers'))
      const before = await consumers.selected(asker.tenant, consumer)
      if (before.kind === 'unavailable') return unavailable(before.reason)
      if (before.value === null) return done(null)
      const left = ported(await consumers.select(asker, consumer, null, request))
      return left.kind === 'done' ? done(before.value) : left
    },

    /** What the consumer reaches now, told after the change was committed: the record is brought to it by state. */
    moved: (asker: Asker, by: Actor, consumer: string, to: DrbId | null): Promise<Outcome<null>> =>
      reconcile(deps, asker, by, consumer, to),

    async subscribe(
      asker: Asker,
      consumer: string,
      drb: DrbId,
      filter: Json | null,
    ): Promise<Outcome<null>> {
      const admitted = await inUse(asker, drb)
      if (admitted.kind !== 'done') return admitted
      const reached = await reaches(asker, consumer, drb)
      if (reached.kind !== 'done') return reached
      const { subscriptions } = deps.ports()
      if (subscriptions === undefined) return unavailable(NO_PORT('subscriptions'))
      return ported(await subscriptions.subscribe(asker, consumer, drb, filter))
    },

    async unsubscribe(asker: Asker, consumer: string, drb: DrbId): Promise<Outcome<null>> {
      const { subscriptions } = deps.ports()
      if (subscriptions === undefined) return unavailable(NO_PORT('subscriptions'))
      return ported(await subscriptions.unsubscribe(asker, consumer, drb))
    },

    /** How a DRB stands, from its own row alone: what admitting a subscription to it asks. */
    async standing(asker: Asker, drb: DrbId): Promise<Outcome<Standing>> {
      const read = await store.get(asker.tenant, drb)
      return read.kind === 'unavailable' ? unread(read) : done(standingOf(read.value ?? undefined))
    },

    /** Hands something over to a named consumer: refused when that one cannot take it, never given to another. */
    async handoff(
      asker: Asker,
      by: Actor,
      input: Readonly<{ drb: DrbId; to: string; request: string; words: string }>,
    ): Promise<Outcome<null>> {
      const admitted = await inUse(asker, input.drb)
      if (admitted.kind !== 'done') return admitted
      const { handoffs } = deps.ports()
      if (handoffs === undefined) return unavailable(NO_PORT('handoffs'))
      const able = ported(await handoffs.able(asker, input.to))
      if (able.kind !== 'done') return able
      const words = `接手 DRB ${input.drb}：${input.words}`
      const handed = ported(await handoffs.hand(asker, input.to, input.request, words))
      if (handed.kind !== 'done') return handed
      const what = { kind: 'handoff', to: input.to, input: input.request } as const
      const noted = await store.note(asker.tenant, { drb: input.drb, by, at: clock.now(), what })
      return noted.kind === 'committed' ? done(null) : uncommitted(noted)
    },

    /** Leaves a remark on a DRB or one member of it. It is data for those who follow the DRB: it asks nobody to act. */
    async note(asker: Asker, by: Actor, input: NoteInput): Promise<Outcome<Noted>> {
      const { drb, words, request } = input
      if (words.trim() === '') return refused(NO_WORDS)
      let member: MemberPath | null = null
      if (input.member !== null) {
        const live = await liveOf(deps, asker)
        if (live.kind !== 'done') return live
        const path = pathOf(live.value.tenant, drb, input.member.split('/'))
        if (typeof path === 'string' || memberAt(live.value.tenant, drb, path) === null)
          return refused(
            refusal(
              'unknown-member',
              typeof path === 'string' ? path : 'that member is not reachable now',
              'show lists the members; a member is named as do names it',
            ),
          )
        member = path
      }
      const what = { kind: 'note', member, words, request } as const
      const noted = await store.note(asker.tenant, { drb, by, at: clock.now(), what })
      if (noted.kind !== 'committed') return uncommitted(noted)
      const { value } = noted
      if (value.kind === 'refused') return refused(value.refusal)
      return done({ seq: value.seq, recalled: value.recalled === true })
    },
  }
}
