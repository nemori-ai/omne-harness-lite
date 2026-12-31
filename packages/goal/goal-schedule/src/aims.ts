import {
  countsAs,
  priorPeriodNote,
  validateDraft,
  type BodyIssue,
  type GoalOutcome,
  type GoalRecord,
  type GoalRefusal,
  type Goals,
  type JobAwaited,
} from '@omne-harness/goal-contract'
import { GOAL_SOURCES } from '@omne-harness/goal-session'
import { decodePosition } from '@omne-harness/session-reading'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { AimAt, AimEnd, AimFound, ScheduleAims } from '@omne-harness/schedule-contract'
import { sourceRequestIdentities, type SessionId } from '@omne-harness/session-contract'

export type JobRules = Readonly<{ maxExaminations: number; job: JobAwaited }>
export type GoalAimsPorts = Readonly<{
  /** Taken at each use; undefined while the goals are not here. */
  goals(): Goals | undefined
  /** What a tenant lets the goal of a Job wait for. Null: it cannot be read now. */
  rules(tenant: string): Promise<JobRules | null>
}>

const UNAVAILABLE = { kind: 'unavailable' } as const
const UNKNOWN = { kind: 'unknown' } as const
const BASIS = { kind: 'basis-unavailable' } as const

/** What is wrong with a body, one entry a clause: `A1.evidence: …; purpose: …`. */
export const issuesText = (issues: readonly BodyIssue[]): string =>
  issues
    .map(
      issue => `${issue.entry === null ? '' : `${issue.entry}.`}${issue.field}: ${issue.problem}`,
    )
    .join('; ')

const refusalText = (refusal: GoalRefusal): string =>
  `goal: ${refusal.kind === 'invalid' ? issuesText(refusal.issues) : refusal.kind}`

function reasonOf(outcome: GoalOutcome): string {
  if (outcome.kind === 'exit') return `exit:${outcome.exit}`
  const broke = outcome.kind === 'aborted' ? outcome.broke : undefined
  return broke === undefined ? outcome.kind : `${outcome.kind}:${broke}`
}

/** Achieving, or an exit written as success, succeeds; a cancel stops; the rest fails, saying which. */
export function endOf(outcome: GoalOutcome): AimEnd {
  const reason = reasonOf(outcome)
  const counts = countsAs(outcome)
  if (counts === 'neither') return { report: 'stopped', reason }
  return { report: counts === 'success' ? 'succeeded' : 'failed', reason }
}

const setBy = (record: GoalRecord): string | undefined => record.history[0]?.operation

function foundIn(record: GoalRecord | null, operation: string): AimFound {
  if (record === null) return { kind: 'none' }
  const { state, wake, since, progress } = record
  if (setBy(record) !== operation) return { kind: state.status === 'settled' ? 'none' : 'another' }
  const at = decodePosition(since)
  const aim = {
    end: state.status === 'settled' ? endOf(state.outcome) : null,
    handing: wake !== null,
    since: at === null ? null : { session: at.session, after: at.entry },
    deliverables: progress.deliverables,
  }
  return { kind: 'own', aim }
}

/** The aims of Jobs as goals: an instruction is the draft of a goal, set by the operation of the Job as the creator of its session. */
export function createGoalAims({ goals, rules }: GoalAimsPorts): ScheduleAims {
  const callerOf = ({ tenant, principal }: Pick<AimAt, 'tenant' | 'principal'>) => ({
    tenant,
    subject: principal,
  })

  /** What the period before left open, for the first words of this one. A goal the prior Job did not set, or one that cannot be read, leaves nothing. */
  async function noteOf(at: AimAt, prior: Parameters<ScheduleAims['set']>[0]['prior']) {
    if (prior === null) return null
    const read = await goals()?.read(callerOf(at), prior.session)
    const record = read?.kind === 'done' ? read.value : null
    return record === null || setBy(record) !== prior.operation ? null : priorPeriodNote(record)
  }

  return {
    async check({ tenant, instruction }) {
      const allowed = tenant === null ? undefined : await rules(tenant).catch(() => null)
      if (allowed === null)
        return { kind: 'unavailable', reason: 'the settings of goals cannot be read now' }
      const checked = validateDraft(instruction, { attendance: 'unattended', ...allowed })
      return checked.kind === 'valid'
        ? { kind: 'valid' }
        : { kind: 'refused', reason: issuesText(checked.issues) }
    },

    async set({ by, instruction, prior, ...at }) {
      const { session, operation } = at
      const set =
        (await goals()?.write(callerOf(at), {
          session,
          operation,
          by,
          proposal: { kind: 'set', draft: instruction },
          words: null,
          draftedBy: 'creator',
          priorContext: await noteOf(at, prior).catch(() => null),
        })) ?? BASIS
      if (set.kind === 'refused') {
        const { reason } = set
        const taken = reason.kind === 'state' && reason.reason === 'goal-in-progress'
        return taken ? { kind: 'taken' } : { kind: 'refused', reason: refusalText(reason) }
      }
      if (set.kind !== 'done') return UNKNOWN
      const { state, version } = set.value
      const start = `start/${String(state.generation)}/${String(version)}`
      return { kind: 'set', start: set.recalled ? null : start }
    },

    async find(at) {
      const read = (await goals()?.read(callerOf(at), at.session)) ?? BASIS
      return read.kind === 'done'
        ? { kind: 'read', value: foundIn(read.value, at.operation) }
        : UNAVAILABLE
    },

    async stop({ how, ...at }) {
      const command = { session: at.session, command: { kind: how } } as const
      const answer = (await goals()?.command(callerOf(at), command)) ?? BASIS
      if (answer.kind !== 'done') return UNKNOWN
      const state = answer.value?.state
      return { kind: 'done', end: state?.status === 'settled' ? endOf(state.outcome) : null }
    },

    opened({ tenant: text, session, start: request, inputs }) {
      const parsed = tenantCodec.parse(text)
      if (!parsed.ok) return false
      const [only, ...others] = inputs
      const asked = { tenant: parsed.value, source: GOAL_SOURCES.start, request }
      const { input } = sourceRequestIdentities({ ...asked, session: session as SessionId })
      return others.length === 0 && only === input
    },
  }
}
