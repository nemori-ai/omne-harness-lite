import type { ActionAdmission, AdmissionDecision } from '@omne-harness/agent-contract'
import {
  canonicalText,
  decisionEvidence,
  effectiveArgumentsOf,
  type AdmissionCheck,
  type AdmissionInput,
} from '@omne-harness/authorization'
import { succeed } from '@omne-harness/operation-result'
import {
  REACH_GATE,
  type ReleaseTarget,
  type ToolActionGate,
  type ToolActionTarget,
  type ToolGate,
} from '@omne-harness/tool-contract'
import type {
  ActionResolution,
  ToolCallLabeling,
  ToolCallTargets,
} from '../../entry/tool-action-resolution.ts'
import { actionRulesSchema, toolActionRule, type ActionRules } from './action-rules.ts'
import {
  applyAnswer,
  type Applied,
  type AuthorizationWriter,
  type JudgeAgain,
} from './answer-effects.ts'
import {
  answerEffect,
  askedDecision,
  boundTargetOf,
  type AnswerEffect,
  type LastingOffer,
} from './release-asking.ts'
import type { SessionDenials } from './session-denials.ts'
import type { TenantPicks } from './tenant-picks.ts'
import { toolCapability } from '../../entry/permission-declarations.ts'
import { connecting } from '../../entry/reviewed-call.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'
import {
  agentPermissionOperation,
  type AskedGate,
  type ToolPermissionAction,
  type ToolPermissionCheck,
} from './current-tool-permission.ts'
import type { AdmittedAction, CarriedTarget } from './admitted-targets.ts'
import { UNTOLD, type Reviewed, type Reviewing } from './reviewing.ts'
import { agentActionConsumer } from './authorization-facts.ts'

type Request = Parameters<ActionAdmission<unknown>['admit']>[0]
export type AdmissionReader = () => AdmissionCheck | undefined
export type ToolPermissionReader = () => ToolPermissionCheck | undefined
export type ResolutionReader = () => ActionResolution | undefined
export type { AuthorizationWriter } from './answer-effects.ts'
type Remember = (action: AdmittedAction, target: CarriedTarget | null) => void
type Readers = Readonly<{
  warn?: (line: string) => void
  readAdmission: AdmissionReader
  readAuthorizations?: () => AuthorizationWriter | undefined
  readPermission: ToolPermissionReader
  readResolution: ResolutionReader
  readLabeling?: () => ToolCallLabeling | undefined
  readTargets?: () => ToolCallTargets | undefined
  /** The tenant's own setting of a gate; absent, the deployment gives no lasting option. */
  readPicks?: () => TenantPicks | undefined
  readDenials?: () => SessionDenials | undefined
  readReviewing?: () => Reviewing | undefined
  carried?: Remember
}>

function unavailable(diagnostic: string): AdmissionDecision {
  return { kind: 'unavailable', diagnostic }
}

const undecidable = (diagnostic: string): AdmissionDecision => ({ kind: 'undecidable', diagnostic })
const undecidedNow = (diagnostic: string): AdmissionDecision => ({
  kind: 'undecidable',
  diagnostic,
  passing: true,
})

export type Judged = Readonly<{
  capability: ToolPermissionAction['capability']
  definition: ToolPermissionAction['definition']
  effectiveArguments: string
  gate: ToolActionGate
  target?: true | ReleaseTarget
  carrier?: true
  carried?: Readonly<{ definition: ToolPermissionAction['definition']; effectiveArguments: string }>
}>
type Gates = readonly [...Judged[], Judged]

/** An action that comes with a person's answer reads what the answer wrote, not what the pass read. */
const passOf = (input: Request): Readonly<{ pass?: string }> =>
  input.batch === undefined || input.decision !== null
    ? {}
    : { pass: canonicalText([input.batch.id, input.batch.pass]) }

const bottomOf = (
  performed: Omit<Judged, 'gate'>,
  under: ToolGate | undefined,
): readonly Judged[] =>
  under === undefined ? [] : [{ ...performed, gate: { kind: 'gate', gate: under }, carrier: true }]

const nowhere = (why: string, facts: Omit<Judged, 'gate'>): AdmissionDecision => ({
  kind: 'deny',
  category: 'rule',
  reason: 'no-place-to-run',
  evidence: decisionEvidence('action-placement', '1', {
    definition: facts.definition,
    arguments: effectiveArgumentsOf(facts.effectiveArguments),
  }),
  notice: why,
})

// What admission judges is the action the call performs: a carrier only for a prohibition, then its target.
async function judgedOf(
  input: Request,
  principal: ToolPermissionAction['principal'],
  readResolution: ResolutionReader,
  carried: Readers['carried'],
): Promise<Gates | AdmissionDecision> {
  const own = {
    capability: toolCapability(input.definition.name),
    definition: input.definition,
    effectiveArguments: input.effectiveArguments,
  }
  const resolution = readResolution()
  if (resolution === undefined)
    return unavailable('the action resolution dependency is unavailable')
  const resolved = await resolution.resolve({
    principal,
    tenant: input.tenant,
    name: input.original.name,
    definition: input.definition,
    effectiveArguments: input.effectiveArguments,
    ...passOf(input),
  })
  if ('failure' in resolved) return unavailable('the action could not be resolved now')
  const action = resolved.ok
  if (action.kind === 'nowhere') return nowhere(action.why, own)
  const performs = {
    ...own,
    ...(action.kind !== 'carried' && action.capability !== undefined
      ? { capability: action.capability }
      : {}),
  }
  if (action.kind === 'own')
    return [
      ...bottomOf(performs, action.under),
      {
        ...performs,
        gate: action.gate,
        ...(action.target === undefined ? {} : { target: action.target }),
      },
    ]
  const made = { work: input.execution, position: input.action }
  // A call that performs no action is judged as a carrier: it answers the argument error itself.
  if (action.kind === 'argument-error') {
    const { target, under } = action
    carried?.(made, target === undefined ? null : { ...target, malformed: true })
    const named = target === undefined ? [] : gatesOfTarget(own, target).map(nothingDone)
    return [
      ...bottomOf(performs, under),
      ...named,
      { ...performs, gate: action.gate, carrier: true },
    ]
  }
  const { target } = action
  carried?.(made, target)
  return [{ ...own, gate: action.carrier.gate, carrier: true }, ...gatesOfTarget(own, target)]
}

const nothingDone = (gate: Judged): Judged => ({ ...gate, carrier: true })

function gatesOfTarget(own: Omit<Judged, 'gate'>, target: ToolActionTarget): Gates {
  const performed = {
    capability: target.capability ?? toolCapability(target.definition.name),
    definition: target.definition,
    effectiveArguments: target.effectiveArguments,
    carried: { definition: own.definition, effectiveArguments: own.effectiveArguments },
  }
  return [
    ...bottomOf(performed, target.under),
    {
      ...performed,
      gate: target.gate,
      ...(target.target === undefined ? {} : { target: target.target }),
    },
  ]
}

type Judging = Readonly<{
  releaseTarget?: ReleaseTarget
  targetUnread: boolean
  input: Request
  rules: ActionRules
  principal: ToolPermissionAction['principal']
  session: string
  identity: Awaited<ReturnType<AdmissionCheck['check']>>
  target: AdmissionInput['target']
  argumentsDigest: AdmissionInput['arguments']
  permission: ToolPermissionCheck | undefined
  labeling: ToolCallLabeling | undefined
  picks: TenantPicks | undefined
  denials: SessionDenials | undefined
  reviewing: Reviewing | undefined
}>

function permissionAction(judging: Judging, gate: Judged, of: ToolGate): ToolPermissionAction {
  const { input } = judging
  return {
    principal: judging.principal,
    tenant: input.tenant,
    operation: agentPermissionOperation(input),
    capability: { ...gate.capability },
    definition: { ...gate.definition },
    effectiveArguments: gate.effectiveArguments,
    gate: { ...of },
    ...(of.targeted === true && judging.releaseTarget !== undefined
      ? { target: judging.releaseTarget.key }
      : {}),
    ...(gate.carrier ? { carrier: true as const } : {}),
    origin: {
      kind: 'agent-action',
      execution: input.execution,
      passage: input.passage,
      action: input.action,
      advance: structuredClone(input.advance),
      original: structuredClone(input.original),
      ...(gate.carried === undefined ? {} : { carrier: structuredClone(gate.carried) }),
      ...passOf(input),
    },
  }
}

const NO_PICK = Object.freeze({ allow: false, deny: false })

async function lastingOf(
  { principal, input, picks, denials }: Judging,
  { capability, definition }: Judged,
  gate: ToolGate,
): Promise<LastingOffer | 'unavailable'> {
  const asked = { principal, tenant: input.tenant, capability, definition, gate }
  const tenant = (await picks?.writable(asked)) ?? NO_PICK
  return tenant === 'unavailable'
    ? tenant
    : {
        tenant,
        sessionDeny: denials?.writable(asked) ?? false,
        ...(gate.refusedFor === 'session' ? { wholeSession: true } : {}),
      }
}

export type Standing = Pick<
  Judging,
  'rules' | 'identity' | 'target' | 'argumentsDigest' | 'permission'
>
type Checked = Awaited<ReturnType<ToolPermissionCheck['check']>>
type Asks = Extract<Checked, { kind: 'ask' | 'review' }>

// One gate passes its action rule (a carrier with no rule passes it) and then its current permission.
export async function judgeStanding(
  judging: Standing,
  gate: Judged,
  actionOf: (of: ToolGate) => ToolPermissionAction,
): Promise<AdmissionDecision | Asks> {
  const { rules } = judging
  const rule = toolActionRule(rules, gate.definition, gate.capability)
  const decision = actionDecision(
    judging.identity,
    rule,
    rules,
    judging.target,
    judging.argumentsDigest,
  )
  if (decision.kind !== 'allow' && !(gate.carrier && decision.kind === 'undecidable'))
    return decision
  const ruled = decision.kind === 'allow' ? decision.evidence : null
  if (gate.gate.kind === 'ungated')
    return {
      kind: 'allow',
      evidence: decisionEvidence('action-ungated', rules.revision, {
        rule: ruled,
        permission: null,
      }),
    }
  const of = gate.gate.gate
  if (judging.permission === undefined)
    return unavailable('the current permission dependency is unavailable')
  const current = await judging.permission.check(actionOf(of))
  if (current.kind !== 'allow') return current
  const { by, grant } = current.release
  return {
    kind: 'allow',
    ...(current.notice === undefined ? {} : { notice: current.notice }),
    evidence: decisionEvidence(
      canonicalText({ decision: 'action-current-permission', by, grant }),
      rules.revision,
      { rule: ruled, permission: current.evidence, release: current.release },
    ),
  }
}

async function strictWhereUnread(
  judging: Judging,
  gate: Judged,
): Promise<Judged | AdmissionDecision> {
  const { targetUnread, picks, principal, input } = judging
  if (!targetUnread || picks === undefined || gate.gate.kind === 'ungated') return gate
  const of = gate.gate.gate
  if (of.targeted !== true) return gate
  const { capability, definition } = gate
  const denies = await picks.deniesTarget({
    principal,
    tenant: input.tenant,
    capability,
    definition,
    gate: of,
  })
  if (denies === 'unavailable')
    return unavailable('the targets prohibited by the tenant could not be read now')
  return denies ? { ...gate, gate: { ...gate.gate, gate: { ...of, ceiling: 'ask' } } } : gate
}

const raisingOf = ({ execution, passage, action }: Request) =>
  canonicalText([execution, passage, action])

async function lookedAt(
  judging: Judging,
  gate: Judged,
  { id, title }: ToolGate,
  asked: AskedGate | undefined,
): Promise<Reviewed> {
  const { input, reviewing, principal, session, releaseTarget } = judging
  const called = await reviewing?.reviewed({
    principal,
    tenant: input.tenant,
    definition: gate.definition,
    effectiveArguments: gate.effectiveArguments,
  })
  if (reviewing === undefined || called === undefined || asked === undefined) return UNTOLD
  const target = releaseTarget?.key ?? null
  const gateRef = { capability: asked.capabilityId, key: asked.enforcementKey }
  return reviewing.ask({
    tenant: input.tenant,
    session,
    raising: raisingOf(input),
    gate: target === null ? gateRef : { ...gateRef, target },
    title,
    ...called,
    ...(id === REACH_GATE && target !== null ? connecting(called, target) : { target }),
  })
}

async function judgeGate(judging: Judging, asked: Judged): Promise<AdmissionDecision> {
  const gate = await strictWhereUnread(judging, asked)
  if ('kind' in gate) return gate
  const asking = (of: ToolGate) => permissionAction(judging, gate, of)
  const first = await judgeStanding(judging, gate, asking)
  if (first.kind !== 'ask' && first.kind !== 'review') return first
  if (gate.gate.kind === 'ungated') return undecidable('an action without a gate was asked about')
  const of = gate.gate.gate
  const reviewed = first.kind === 'review' ? await lookedAt(judging, gate, of, first.gate) : null
  if (reviewed?.kind === 'reviewing')
    return {
      kind: 'unavailable',
      diagnostic: 'the action is being looked at first',
      wake: reviewed.settled,
    }
  const current =
    reviewed === null
      ? first
      : await judgeStanding(judging, gate, one => ({ ...asking(one), review: reviewed }))
  if (current.kind === 'review') return undecidable('an action that was looked at is to be again')
  if (current.kind !== 'ask') return current
  const lasting = await lastingOf(judging, gate, of)
  if (lasting === 'unavailable')
    return unavailable('the tenant setting of the gate could not be read now')
  return askedDecision(judging.labeling, {
    input: judging.input,
    principal: judging.principal,
    session: judging.session,
    definition: gate.definition,
    effectiveArguments: gate.effectiveArguments,
    gateTitle: of.title,
    ...(judging.releaseTarget === undefined ? {} : { target: judging.releaseTarget }),
    targeted: of.targeted === true,
    evidence: current.evidence,
    gate: current.gate,
    lasting,
    alwaysAsks: of.ceiling === 'ask',
    outside: of.outside === true,
    ...(current.because === undefined ? {} : { because: current.because }),
  })
}

async function landingOf(
  input: Request,
  performed: Judged,
  principal: ToolPermissionAction['principal'],
  readers: Readers,
): Promise<ReleaseTarget | 'unread' | undefined | AdmissionDecision> {
  if (performed.target !== true) return performed.target
  const targets = readers.readTargets?.()
  if (targets === undefined) return unavailable('the release target dependency is unavailable')
  const reading = await targets.target({
    principal,
    tenant: input.tenant,
    definition: performed.definition,
    effectiveArguments: performed.effectiveArguments,
  })
  // Not read in time is for now, and asked again; an answer a person gave must not be lost to it.
  if (reading.kind === 'unavailable') {
    if (reading.reason === 'timeout') return unavailable('the release target was not read in time')
    readers.warn?.(
      `action ${input.action} (${calledOf(input)}) is judged without its target: ${reading.reason}`,
    )
    return 'unread'
  }
  return reading.kind === 'target' ? { key: reading.key, rows: reading.rows } : undefined
}

type Admitting = Readonly<{
  who: NonNullable<ReturnType<typeof sessionWorkOf>>
  target: AdmissionInput['target']
  argumentsDigest: AdmissionInput['arguments']
  effect: Exclude<AnswerEffect, { kind: 'decided' }> | null
}>

export const identityOf = (
  admission: AdmissionCheck,
  access: AdmissionInput['access'],
  target: AdmissionInput['target'],
  argumentsDigest: AdmissionInput['arguments'],
) =>
  admission.check({
    access,
    operation: { owner: 'agent', name: 'admit-action' },
    target,
    arguments: argumentsDigest,
    requires: [],
    permit: null,
  })

async function judgeAdmitted(
  input: Request,
  rules: ActionRules,
  readers: Readers,
  admitting: Admitting,
): Promise<AdmissionDecision> {
  const { who, target, argumentsDigest, effect } = admitting
  const admission = readers.readAdmission()
  if (admission === undefined) return unavailable('the action admission dependency is unavailable')
  const access = { principal: who.principal, tenant: input.tenant }
  const identity = await identityOf(admission, access, target, argumentsDigest)
  const gates = await judgedOf(input, who.principal, readers.readResolution, readers.carried)
  if ('kind' in gates) return gates
  const performed = gates[gates.length - 1]!
  const read = await landingOf(input, performed, who.principal, readers)
  if (typeof read === 'object' && 'kind' in read) return read
  const landing = read === 'unread' ? undefined : read
  if (effect !== null && boundTargetOf(input) !== landing?.key)
    return undecidedNow('The release target changed after the release question was opened.')
  const judging = {
    ...(landing === undefined ? {} : { releaseTarget: landing }),
    targetUnread: read === 'unread',
    input,
    rules,
    principal: who.principal,
    session: who.session,
    identity,
    target,
    argumentsDigest,
    permission: readers.readPermission(),
    labeling: readers.readLabeling?.(),
    picks: readers.readPicks?.(),
    denials: readers.readDenials?.(),
    reviewing: readers.readReviewing?.(),
  }
  const applied = effect === null ? null : await answered(judging, gates, effect, readers)
  const verdict =
    applied === null
      ? await judgeGates(judging, gates)
      : applied.kind === 'judge-again'
        ? noticed(await judgeGates(judging, gates), applied)
        : applied
  return verdict.kind === 'allow' && landing !== undefined
    ? { ...verdict, releaseTarget: landing.key }
    : verdict
}

const noticed = (answer: AdmissionDecision, { notice }: JudgeAgain): AdmissionDecision =>
  answer.kind === 'allow' ? { ...answer, notice } : answer

async function decide(
  input: Request,
  rules: ActionRules | undefined,
  readers: Readers,
): Promise<AdmissionDecision> {
  if (rules === undefined)
    return undecidable('no action rule source is installed in this deployment')
  if (input.permissions.length !== 0)
    return undecidable('permission interpreters are not installed')
  const who = sessionWorkOf(input.principal, input.tenant)
  const target = {
    owner: 'agent',
    kind: 'action',
    key: canonicalText([input.execution, input.passage, input.action]),
  }
  const argumentsDigest = effectiveArgumentsOf(input.effectiveArguments)
  if (who === undefined) {
    return {
      kind: 'deny',
      category: 'rule',
      reason: 'session-work-required',
      evidence: decisionEvidence('action-principal', '0', { target, arguments: argumentsDigest }),
    }
  }
  const effect = input.decision === null ? null : answerEffect(input.decision)
  if (effect?.kind === 'decided') return effect.decision
  return judgeAdmitted(input, rules, readers, { who, target, argumentsDigest, effect })
}

function answered(
  judging: Judging,
  gates: Gates,
  effect: Exclude<AnswerEffect, { kind: 'decided' }>,
  readers: Readers,
): Promise<Applied> {
  const { input } = judging
  const last = gates[gates.length - 1]!
  if (last.gate.kind === 'ungated') return Promise.resolve(null)
  const action = {
    principal: judging.principal,
    tenant: input.tenant,
    session: judging.session,
    consumer: agentActionConsumer(input),
    gate: {
      capability: last.capability,
      definition: last.definition,
      effectiveArguments: last.effectiveArguments,
      gate: last.gate.gate,
    },
    ...(last.gate.gate.targeted === true && judging.releaseTarget !== undefined
      ? { target: judging.releaseTarget.key }
      : {}),
  }
  return applyAnswer(action, effect, {
    authorizations: readers.readAuthorizations?.(),
    picks: judging.picks,
    denials: judging.denials,
  })
}

async function judgeGates(judging: Judging, gates: Gates): Promise<AdmissionDecision> {
  const [first, ...rest] = gates
  let answer = await judgeGate(judging, first)
  for (const gate of rest) {
    if (answer.kind !== 'allow') return answer
    answer = await judgeGate(judging, gate)
  }
  return answer
}

function actionDecision(
  identity: Awaited<ReturnType<AdmissionCheck['check']>>,
  rule: ReturnType<typeof toolActionRule>,
  rules: ActionRules,
  target: AdmissionInput['target'],
  argumentsDigest: AdmissionInput['arguments'],
): AdmissionDecision {
  if (identity.kind === 'unavailable')
    return unavailable('the action identity check is unavailable')
  if (identity.kind === 'denied')
    return { kind: 'deny', category: 'rule', reason: identity.reason, evidence: identity.evidence }
  if (identity.kind !== 'allowed')
    return undecidable('the action identity check answered outside its contract')
  if (rule === undefined) return undecidable('no action rule matches this action')
  const evidence = decisionEvidence(`action-rule/${rule.id}`, rules.revision, {
    rule,
    target,
    arguments: argumentsDigest,
    identity: identity.evidence,
  })
  return rule.effect === 'deny'
    ? { kind: 'deny', category: 'rule', reason: `rule/${rule.id}`, evidence }
    : { kind: 'allow', evidence }
}

const COMMAND_NAME = /^[A-Za-z][\w-]{0,63}$/u

function calledOf(input: Request): string {
  let call: unknown
  try {
    call = JSON.parse(input.effectiveArguments)
  } catch {
    return input.original.name
  }
  const command = (call as Readonly<Record<string, unknown>> | null)?.['command']
  return typeof command === 'string' && COMMAND_NAME.test(command)
    ? `${input.original.name} ${command}`
    : input.original.name
}

export function createActionAdmission(
  options: Readonly<{ actionRules?: unknown }> & Readers,
): ActionAdmission<unknown> {
  const rules =
    options.actionRules === undefined ? undefined : actionRulesSchema.parse(options.actionRules)
  return Object.freeze({
    admit: async (input: Request) => {
      let decision: AdmissionDecision
      try {
        decision = await decide(input, rules, options)
      } catch {
        decision = undecidedNow(
          'the action admission request or dependency failed; exception text is not reported',
        )
      }
      if (decision.kind === 'undecidable')
        options.warn?.(
          `undecidable action ${input.action} (${calledOf(input)}): ${decision.diagnostic}`,
        )
      return succeed(decision)
    },
  })
}
