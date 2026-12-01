import type { Outcome, PortAnswer } from '@omne-harness/drb-contract'
import {
  admit,
  pruneSubscriptions,
  standingOf,
  DRB_KIND,
  type Actor,
  type Asker,
  type DrbId,
  type Json,
  type Standing,
} from '@omne-harness/drb-contract'
import { done, refused, unavailable, uncommitted, unread, UNKNOWN } from '../outcome.ts'
import { NO_PORT, type DrbDependencies } from './context.ts'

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

/** What a consumer does with a DRB. The selection and the subscriptions are facts of others: this only asks and records. */
export function createUse(deps: DrbDependencies) {
  const { store, clock } = deps

  async function inUse(asker: Asker, drb: DrbId): Promise<Outcome<null>> {
    const read = await store.get(asker.tenant, drb)
    if (read.kind === 'unavailable') return unread(read)
    const admission = admit('work', standingOf(read.value ?? undefined))
    return admission.kind === 'refused' ? refused(admission.refusal) : done(null)
  }

  /** Ends the subscriptions of a consumer to the DRBs its selection no longer reaches. */
  async function prune(asker: Asker, consumer: string, selected: DrbId | null): Promise<void> {
    const { subscriptions } = deps.ports()
    const live = await store.live(asker.tenant)
    if (subscriptions === undefined || live.kind === 'unavailable') return
    const tenant = new Map(live.value.map(drb => [drb.id, drb]))
    const selection = selected === null ? null : { kind: DRB_KIND, identity: selected }
    const kept = pruneSubscriptions(tenant, selection, new Set(tenant.keys()))
    await subscriptions.prune(
      asker.tenant,
      consumer,
      [...tenant.keys()].filter(id => !kept.has(id)),
    )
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
      const selected = ported(await consumers.select(asker, consumer, drb, request))
      if (selected.kind !== 'done') return selected
      const what = { kind: 'used', consumer } as const
      const noted = await store.note(asker.tenant, { drb, by, at: clock.now(), what })
      if (noted.kind !== 'committed') return uncommitted(noted)
      await prune(asker, consumer, drb)
      return done(null)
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
      if (left.kind !== 'done') return left
      const what = { kind: 'left', consumer } as const
      await store.note(asker.tenant, { drb: before.value, by, at: clock.now(), what })
      await prune(asker, consumer, null)
      return done(before.value)
    },

    async subscribe(
      asker: Asker,
      consumer: string,
      drb: DrbId,
      filter: Json | null,
    ): Promise<Outcome<null>> {
      const admitted = await inUse(asker, drb)
      if (admitted.kind !== 'done') return admitted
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
  }
}
