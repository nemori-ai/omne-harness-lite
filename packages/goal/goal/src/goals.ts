import {
  applyTrack,
  citedRefs,
  citing,
  goalKey,
  type GoalCaller,
  type GoalChecking,
  type GoalLimits,
  type GoalReconciling,
  type GoalStanding,
  type Goals,
} from '@omne-harness/goal-contract'
import { uncited } from './citing.ts'
import type { GoalClosures } from './closures.ts'
import { decideAttested, decideCommand, decideWrite, describeProposal } from './decide.ts'
import { createChoosing } from './choosing.ts'
import { createObserving } from './observing.ts'
import { createStanding } from './standing.ts'
import { createSubmitting } from './submitting.ts'
import type {
  Clock,
  GoalAuthority,
  GoalCalls,
  GoalCards,
  GoalChanges,
  GoalDecisions,
  GoalExamining,
  GoalHistory,
  GoalJudging,
  PortRead,
  ReconcileHints,
} from './ports.ts'
import { createLooking } from './interruptions.ts'
import { keepProposal } from './proposals.ts'
import type { GoalSessions } from './sessions-port.ts'
import type { GoalStore } from './store.ts'
import { done, refused, UNAVAILABLE } from './answers.ts'
import { createWriting } from './writing.ts'

export type GoalsDependencies = Readonly<{
  store: GoalStore
  authority: GoalAuthority
  sessions: GoalSessions
  cards: GoalCards
  calls: GoalCalls
  history: GoalHistory
  decisions: GoalDecisions
  judging: GoalJudging
  examining: GoalExamining
  clock: Clock
  limits: GoalLimits
  hints: ReconcileHints
  changes?: GoalChanges
  closures?: GoalClosures
  /** Whether batches of this tenant are handed over from here; where they are not, a write leaves them to the reconcile of where they are. Absent: here. */
  hands?: (tenant: string) => Promise<boolean>
}>

/** `false`: how the round ended cannot be settled yet, look again. */
type Looking = Readonly<{ look(tenant: string, session?: string): Promise<boolean> }>

/** A read of a port; one that fails has no basis. */
const ask = <T>(read: () => Promise<PortRead<T>>): Promise<PortRead<T>> =>
  Promise.resolve()
    .then(read)
    .catch(() => ({ kind: 'unavailable' }) as const)

const NOWHERE = { written: '', running: false } as const

export function createGoals(
  deps: GoalsDependencies,
): Goals & GoalChecking & Pick<GoalReconciling, 'reconcile'> & Looking & GoalStanding {
  const { store, limits } = deps
  const writing = createWriting(deps)
  const {
    barred,
    settle,
    factsOf,
    written,
    deliver,
    closeCards,
    tellClosure,
    hand,
    watch,
    settleOwed,
    standingOf,
  } = writing

  /** What bars the working agent from what it asks of its own goal. A session that examines for a goal is refused it: it has two commands, and they are of that goal. */
  async function ofTheWorker(
    caller: GoalCaller,
    session: string,
    action: 'propose' | 'confirm' | 'track',
  ) {
    const stop = await barred(caller, session, action)
    if (stop !== null) return stop
    const examined = await store.examinedBy(caller.tenant, session)
    if (examined.kind === 'unavailable') return UNAVAILABLE
    return examined.value === null ? null : refused({ kind: 'denied' })
  }

  return {
    ...createObserving(deps),

    async read(caller, session) {
      const stop = await barred(caller, session, 'read')
      if (stop !== null) return stop
      const read = await store.latest(caller.tenant, goalKey(session))
      return read.kind === 'unavailable' ? UNAVAILABLE : done(read.value)
    },

    async write(caller, input) {
      const { session, proposal } = input
      const stop = await barred(caller, session, proposal.kind)
      if (stop !== null) return stop
      const facts = await factsOf(caller.tenant, session)
      if ('kind' in facts) return facts
      const key = goalKey(session)
      const entrance = { via: 'direct', draftedBy: input.draftedBy, by: input.by } as const
      const now = deps.clock.now()
      return written(
        await settle(caller.tenant, key, async current =>
          decideWrite(current, { ...input, ...facts, key, asked: null, entrance, at: now }),
        ),
      )
    },

    async command(caller, { session, command, generation }) {
      const stop = await barred(caller, session, command.kind)
      if (stop !== null) return stop
      return settle(caller.tenant, goalKey(session), async current => {
        if (command.kind !== 'attest') return decideCommand(current, command, generation)
        const standing = current === null ? NOWHERE : await standingOf(caller.tenant, current)
        if (standing === null) return UNAVAILABLE
        return decideAttested(current, command, { ...standing, generation, limits })
      })
    },

    async propose(caller, { session, proposal, asks }) {
      const stop = await ofTheWorker(caller, session, 'propose')
      if (stop !== null) return stop
      const facts = await factsOf(caller.tenant, session)
      if ('kind' in facts) return facts
      return keepProposal(settle, {
        tenant: caller.tenant,
        session,
        asks,
        describe: current => describeProposal(current, proposal, facts.attendance, facts.rules),
      })
    },

    async confirm(caller, input) {
      const { session } = input
      const stop = await ofTheWorker(caller, session, 'confirm')
      if (stop !== null) return stop
      const facts = await factsOf(caller.tenant, session)
      if ('kind' in facts) return facts
      const key = goalKey(session)
      const asked = await ask(() => deps.sessions.asked(caller.tenant, session))
      if (asked.kind === 'unavailable') return UNAVAILABLE
      const now = deps.clock.now()
      const said = { operation: input.card, words: null, asked: asked.value, at: now } as const
      return written(
        await settle(caller.tenant, key, async current => {
          const card = await deps.cards.answered(caller.tenant, session, input.card)
          if (card.kind === 'unavailable') return UNAVAILABLE
          if (card.value === null) return refused({ kind: 'no-such-card' })
          const entrance = { via: 'card', card: card.value } as const
          return decideWrite(current, { ...input, ...facts, ...said, key, entrance })
        }),
      )
    },

    async track(caller, { session, patch }) {
      const stop = await ofTheWorker(caller, session, 'track')
      if (stop !== null) return stop
      return written(
        await settle(caller.tenant, goalKey(session), async current => {
          if (current === null || current.state.status === 'settled')
            return refused({ kind: 'state', reason: 'no-live-goal' })
          const checked = applyTrack(current.body, current.progress, patch)
          if (checked.kind === 'invalid')
            return refused({ kind: 'invalid', issues: checked.issues })
          const already = new Set(citedRefs(current.progress))
          const fresh = citedRefs(checked.progress).filter(ref => !already.has(ref))
          const real = await deps.calls.cited(caller.tenant, session, fresh, current.since)
          if (real.kind === 'unavailable') return UNAVAILABLE
          const names = new Map(real.value.map(({ given, ref }) => [given, ref]))
          const missing = fresh.filter(ref => !names.has(ref))
          if (missing.length > 0) {
            const made = await ask(() => deps.history.calls(caller.tenant, session, current.since))
            const known = made.kind === 'read' ? made.value : []
            return refused({ kind: 'invalid', issues: [uncited(missing, known)] })
          }
          const progress = citing(checked.progress, ref => names.get(ref) ?? ref)
          return { kind: 'next', record: { ...current, progress } }
        }),
      )
    },

    ...createSubmitting(deps, writing),
    ...createChoosing(deps, writing),
    ...createStanding(store),
    look: createLooking(writing.commit, deps),

    async reconcile(tenant) {
      const owing = await store.owing(tenant)
      if (owing.kind === 'unavailable') return
      for (const record of owing.value) {
        let current = await deliver(tenant, record)
        current = await closeCards(tenant, current)
        current = await tellClosure(tenant, current)
        current = await hand(tenant, current)
        await watch(tenant, current)
        await settleOwed(tenant, current)
      }
    },
  }
}
