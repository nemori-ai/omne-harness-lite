import type { AccessContribution, AnswerOf, BodyOf } from '@omne-harness/access-cordis-contract'
import {
  CriterionIdSchema,
  JUDGE_MODELS,
  type GoalCaller,
  type GoalCommand,
  type GoalRecord,
  type GoalRefusal,
  type JudgeModel,
  type Outcome,
  type Proposal,
} from '@omne-harness/goal-contract'
import { goalProtocol } from '@omne-harness/goal-protocol'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { createGoalObservation } from './observe.ts'
import type { GoalChangeFeed, GoalEntrance, GoalFace } from './ports.ts'
import { viewOf } from './view.ts'

export type GoalContributionInput = Readonly<{
  goals: () => GoalFace | undefined
  entrance: GoalEntrance
  changes: () => GoalChangeFeed | undefined
}>

type GoalProtocol = typeof goalProtocol
type Operations = GoalProtocol['operations']
type Name = keyof Operations & string
type Answer<K extends Name> = AnswerOf<Operations[K]>
type Body<K extends Name> = BodyOf<Operations[K]>
type Login = Parameters<GoalEntrance['admit']>[0]

const DENIED = Object.freeze({ outcome: 'denied' as const })
const UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })
const UNKNOWN = Object.freeze({ outcome: 'unknown' as const })

const plainOf = (value: JsonValue): unknown => JSON.parse(writeJsonText(value))

export function tenantTextOf(tenant: TenantId): string | undefined {
  const encoded = tenantCodec.encode(tenant)
  return encoded.ok ? encoded.value : undefined
}

type Admitted = Readonly<{ caller: GoalCaller; by: string; goals: GoalFace }>

/** The reasons are a closed list since the first revision: one that came later is told beside the nearest of them. */
function stateBody({ reason }: Extract<GoalRefusal, { kind: 'state' }>) {
  return reason === 'budget-used-up' ? { reason: 'not-its-cause', because: reason } : { reason }
}

/** What a refusal of the domain is to a client. `shown` says which refusals this operation can meet; any other one is no basis, not a made-up answer. */
function refusalOf<K extends Name>(
  reason: GoalRefusal,
  shown: Readonly<{ invalid: boolean; state: boolean }>,
): Answer<K> {
  const answer = (() => {
    if (reason.kind === 'denied' || reason.kind === 'no-such-session') return DENIED
    if (reason.kind === 'invalid' && shown.invalid)
      return { outcome: 'invalid', body: { issues: reason.issues.map(issue => ({ ...issue })) } }
    if (reason.kind === 'state' && shown.state)
      return { outcome: 'conflict', body: stateBody(reason) }
    if (reason.kind === 'another-goal' && shown.state)
      return { outcome: 'conflict', body: { reason: 'another-goal' } }
    return UNAVAILABLE
  })()
  return answer as Answer<K>
}

const READS = Object.freeze({ invalid: false, state: false })
const WRITES = Object.freeze({ invalid: true, state: true })
const COMMANDS = Object.freeze({ invalid: false, state: true })
const CHOICES = Object.freeze({ invalid: true, state: false })
type Chosen = Outcome<JudgeModel | null, GoalRefusal>

export function createGoalContribution(
  input: GoalContributionInput,
): AccessContribution<GoalProtocol> {
  async function admit(
    login: Login,
    tenant: TenantId,
  ): Promise<Admitted | typeof DENIED | typeof UNAVAILABLE> {
    const tenantText = tenantTextOf(tenant)
    if (tenantText === undefined) return UNAVAILABLE
    const entry = await Promise.resolve()
      .then(() => input.entrance.admit(login, tenant))
      .catch(() => ({ kind: 'basis-unavailable' as const }))
    if (entry.kind === 'denied') return DENIED
    if (entry.kind !== 'admitted') return UNAVAILABLE
    const goals = input.goals()
    if (goals === undefined) return UNAVAILABLE
    return { caller: { tenant: tenantText, subject: entry.subject }, by: entry.by, goals }
  }

  const read = (admitted: Admitted, session: string) =>
    Promise.resolve()
      .then(() => admitted.goals.read(admitted.caller, session))
      .catch((): Outcome<GoalRecord | null, GoalRefusal> => ({ kind: 'basis-unavailable' }))

  const proposalOf = (body: Body<'write-goal'>): Proposal =>
    body.proposal.kind === 'set'
      ? { kind: 'set', draft: plainOf(body.proposal.draft) }
      : {
          kind: 'revise',
          changes: plainOf(body.proposal.changes),
          ...(body.proposal.goesOn === true ? { goesOn: true } : {}),
        }

  return {
    protocol: goalProtocol,
    operations: {
      async 'read-goal'(call, body): Promise<Answer<'read-goal'>> {
        const admitted = await admit(call.principal, body.tenant)
        if ('outcome' in admitted) return admitted
        const found = await read(admitted, body.session)
        if (found.kind === 'refused') return refusalOf<'read-goal'>(found.reason, READS)
        if (found.kind !== 'done') return UNAVAILABLE
        if (found.value === null) return { outcome: 'succeeded', body: { goal: null } }
        const goal = viewOf(found.value)
        return goal === undefined ? UNAVAILABLE : { outcome: 'succeeded', body: { goal } }
      },
      async 'write-goal'(call, body): Promise<Answer<'write-goal'>> {
        const admitted = await admit(call.principal, body.tenant)
        if ('outcome' in admitted) return admitted
        const { session, operation, words } = body
        const write = { session, operation, proposal: proposalOf(body), words } as const
        const written = await Promise.resolve()
          .then(() =>
            admitted.goals.write(admitted.caller, {
              ...write,
              draftedBy: 'person',
              by: admitted.by,
            }),
          )
          .catch((): Outcome<GoalRecord, GoalRefusal> => ({ kind: 'unknown' }))
        if (written.kind === 'refused') return refusalOf<'write-goal'>(written.reason, WRITES)
        if (written.kind === 'basis-unavailable') return UNAVAILABLE
        if (written.kind === 'unknown') return UNKNOWN
        const goal = viewOf(written.value)
        return goal === undefined ? UNKNOWN : { outcome: 'succeeded', body: { goal } }
      },
      async 'query-write-goal'(call, body): Promise<Answer<'query-write-goal'>> {
        const admitted = await admit(call.principal, body.tenant)
        if ('outcome' in admitted) return admitted
        const found = await read(admitted, body.session)
        if (found.kind === 'refused') return refusalOf<'query-write-goal'>(found.reason, READS)
        if (found.kind !== 'done') return UNAVAILABLE
        const record = found.value
        const kept = record?.history.some(
          entry => entry.via === 'direct' && entry.operation === body.operation,
        )
        if (record === null || kept !== true) return { outcome: 'not-committed', body: {} }
        const goal = viewOf(record)
        return goal === undefined ? UNAVAILABLE : { outcome: 'succeeded', body: { goal } }
      },
      async 'command-goal'(call, body): Promise<Answer<'command-goal'>> {
        const admitted = await admit(call.principal, body.tenant)
        if ('outcome' in admitted) return admitted
        const { session, generation } = body
        const command = body.command as GoalCommand
        const done = await Promise.resolve()
          .then(() => admitted.goals.command(admitted.caller, { session, generation, command }))
          .catch((): Outcome<GoalRecord | null, GoalRefusal> => ({ kind: 'unknown' }))
        if (done.kind === 'refused') return refusalOf<'command-goal'>(done.reason, COMMANDS)
        if (done.kind === 'basis-unavailable') return UNAVAILABLE
        if (done.kind === 'unknown') return UNKNOWN
        if (done.value === null) return { outcome: 'succeeded', body: { goal: null } }
        const goal = viewOf(done.value)
        return goal === undefined ? UNKNOWN : { outcome: 'succeeded', body: { goal } }
      },
      async 'attest-goal'(call, body): Promise<Answer<'attest-goal'>> {
        const admitted = await admit(call.principal, body.tenant)
        if ('outcome' in admitted) return admitted
        const { session, generation, holds, note } = body
        const criterion = CriterionIdSchema.safeParse(body.criterion)
        if (!criterion.success) return { outcome: 'conflict', body: { reason: 'not-its-cause' } }
        const command = { kind: 'attest', criterion: criterion.data, holds, note } as const
        const done = await Promise.resolve()
          .then(() => admitted.goals.command(admitted.caller, { session, generation, command }))
          .catch((): Outcome<GoalRecord | null, GoalRefusal> => ({ kind: 'unknown' }))
        if (done.kind === 'refused') return refusalOf<'attest-goal'>(done.reason, COMMANDS)
        if (done.kind === 'basis-unavailable') return UNAVAILABLE
        const goal = done.kind === 'done' && done.value !== null ? viewOf(done.value) : undefined
        return goal === undefined ? UNKNOWN : { outcome: 'succeeded', body: { goal } }
      },
      async 'read-judge'(call, body): Promise<Answer<'read-judge'>> {
        const admitted = await admit(call.principal, body.tenant)
        if ('outcome' in admitted) return admitted
        const found = await Promise.resolve()
          .then(() => admitted.goals.judgeOf(admitted.caller, { session: body.session }))
          .catch((): Chosen => ({ kind: 'basis-unavailable' }))
        if (found.kind === 'refused') return refusalOf<'read-judge'>(found.reason, READS)
        if (found.kind !== 'done') return UNAVAILABLE
        return { outcome: 'succeeded', body: { model: found.value, models: [...JUDGE_MODELS] } }
      },
      async 'choose-judge'(call, body): Promise<Answer<'choose-judge'>> {
        const admitted = await admit(call.principal, body.tenant)
        if ('outcome' in admitted) return admitted
        const { session, model } = body
        const chosen = await Promise.resolve()
          .then(() => admitted.goals.chooseJudge(admitted.caller, { session, model }))
          .catch((): Chosen => ({ kind: 'unknown' }))
        if (chosen.kind === 'refused') return refusalOf<'choose-judge'>(chosen.reason, CHOICES)
        if (chosen.kind === 'basis-unavailable') return UNAVAILABLE
        if (chosen.kind === 'unknown') return UNKNOWN
        return { outcome: 'succeeded', body: { model: chosen.value } }
      },
    },
    observations: {
      'observe-goal': createGoalObservation(input),
    },
  }
}
