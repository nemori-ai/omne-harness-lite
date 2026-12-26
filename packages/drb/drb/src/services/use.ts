import type { FollowInput, Left, NoteInput, Noted, Outcome } from '@omne-harness/drb-contract'
import {
  admit,
  memberAt,
  reach,
  reachedFrom,
  refusal,
  selectedDrb,
  standingOf,
  DRB_KIND,
  type Actor,
  type Asker,
  type DrbId,
  type MemberPath,
  type Standing,
} from '@omne-harness/drb-contract'
import { done, refused, unavailable, uncommitted, unread } from '../outcome.ts'
import { pathOf } from './address.ts'
import { createAttached } from './attached.ts'
import { graphOf, liveOf, NO_PORT, type DrbDependencies } from './context.ts'
import { ported } from './ported.ts'
import { reconcile } from './reach.ts'
import { tendAround } from './tend.ts'
import { subscribeTo, unsubscribeFrom } from './follow.ts'

const NO_WORDS = refusal('invalid-note', 'a remark says something', 'give the words of the remark')

const OUT_OF_REACH = refusal(
  'out-of-reach',
  'what this consumer selected does not reach this DRB',
  'use it, or a DRB that has it as a member, first',
)

/** What a consumer does with a DRB. The selection and the subscriptions are facts of others: this only asks and records. */
export function createUse(deps: DrbDependencies) {
  const { store, clock } = deps
  const attached = createAttached(deps)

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
    const at = selectedDrb(selected.value)
    if (at === null) return refused(OUT_OF_REACH)
    const graph = await graphOf(deps, asker.tenant, [at])
    if (graph.kind === 'unavailable') return unread(graph)
    const reached = reach(graph.value, { kind: DRB_KIND, identity: at })
    return reached.includes(drb) ? done(null) : refused(OUT_OF_REACH)
  }

  return {
    async use(
      asker: Asker,
      by: Actor,
      consumer: string,
      drb: DrbId,
      request: string,
      frees?: readonly string[],
    ): Promise<Outcome<null>> {
      const admitted = await inUse(asker, drb)
      if (admitted.kind !== 'done') return admitted
      const taken = await attached.take(asker, by, consumer, drb, request, frees)
      return taken.kind === 'done' ? done(null) : taken
    },

    async leave(
      asker: Asker,
      by: Actor,
      consumer: string,
      request: string,
      frees?: readonly string[],
    ): Promise<Outcome<Left>> {
      const { consumers } = deps.ports()
      if (consumers === undefined) return unavailable(NO_PORT('consumers'))
      const before = await consumers.selected(asker.tenant, consumer)
      if (before.kind === 'unavailable') return unavailable(before.reason)
      if (before.value.kind === 'none') return done({ changed: false, left: null })
      const left = selectedDrb(before.value)
      const taken = await attached.take(asker, by, consumer, null, request, frees)
      return taken.kind === 'done' ? done({ changed: true, left }) : taken
    },

    /** What the consumer reaches now, told after the change was committed: the record is brought to it by state, and the DRBs only for one consumer follow. */
    async moved(
      asker: Asker,
      by: Actor,
      consumer: string,
      to: DrbId | null,
    ): Promise<Outcome<null>> {
      const left = await reconcile(deps, asker, by, consumer, to)
      return left.kind === 'done' ? tendAround(deps, asker, by, consumer, to, left.value) : left
    },

    subscribe: (asker: Asker, input: FollowInput) =>
      subscribeTo(deps, { inUse, reaches }, asker, input),
    unsubscribe: (asker: Asker, input: FollowInput) => unsubscribeFrom(deps, asker, input),

    /** How a DRB stands, from its own row alone: what admitting a subscription to it asks. */
    async standing(asker: Asker, drb: DrbId): Promise<Outcome<Standing>> {
      const read = await store.get(asker.tenant, drb)
      return read.kind === 'unavailable' ? unread(read) : done(standingOf(read.value ?? undefined))
    },

    async usersOf(asker: Asker, drb: DrbId): Promise<Outcome<readonly string[]>> {
      const { consumers } = deps.ports()
      if (consumers === undefined) return unavailable(NO_PORT('consumers'))
      const graph = await graphOf(deps, asker.tenant, [drb])
      if (graph.kind === 'unavailable') return unread(graph)
      const using = await consumers.using(asker.tenant, reachedFrom(graph.value, drb))
      if (using.kind === 'unavailable') return unavailable(using.reason)
      return done(using.value.map(({ ref }) => ref))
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
      const handed = await handoffs.hand(asker, input.to, input.request, words)
      if (handed.kind !== 'done') return ported(handed)
      const what = { kind: 'handoff', to: handed.to, input: input.request } as const
      const noted = await store.note(asker.tenant, { drb: input.drb, by, at: clock.now(), what })
      return noted.kind === 'committed' ? done(null) : uncommitted(noted)
    },

    /** Leaves a remark on a DRB or one member of it. It is data for those who follow the DRB: it asks nobody to act. */
    async note(asker: Asker, by: Actor, input: NoteInput): Promise<Outcome<Noted>> {
      const { drb, words, request } = input
      if (words.trim() === '') return refused(NO_WORDS)
      let member: MemberPath | null = null
      if (input.member !== null) {
        const live = await liveOf(deps, asker, [drb])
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
