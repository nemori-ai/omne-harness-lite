import type {
  ActionAdmission,
  AdmissionDecision,
  DecisionCardDraft,
  DenialCategory,
  DurableEvidence,
} from '@omne-harness/agent-contract'
import {
  decisionEvidence,
  releaseCard,
  type DecisionEvidence,
  type ReleaseCard,
  type ReleaseCardDetail,
  type ReleaseCardLanding,
  type ReleaseOffer,
} from '@omne-harness/authorization'
import { ReleaseDetailSchema } from '@omne-harness/human-intervention'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type { ReleaseDetailAnswer, ReleaseTarget } from '@omne-harness/tool-contract'
import { z } from 'zod'
import type { ToolCallLabeling } from '../../entry/tool-action-resolution.ts'
import type { AskedGate, ToolPermissionAction } from './current-tool-permission.ts'
import type { LastingEffect } from './tenant-picks.ts'

type Request = Parameters<ActionAdmission<unknown>['admit']>[0]

/** What of the lasting answers can be written now: into the tenant's setting of the gate, and as a prohibition for the session. */
export type LastingOffer = Readonly<{
  tenant: Readonly<Record<LastingEffect, boolean>>
  sessionDeny: boolean
  wholeSession?: true
}>

function offerOf(
  { tenant, sessionDeny, wholeSession }: LastingOffer,
  alwaysAsks: boolean,
): ReleaseOffer {
  const offer = {
    'deny-once': true,
    'allow-once': true,
    'allow-session': !alwaysAsks,
    'deny-session': sessionDeny,
    'allow-always': tenant.allow,
    'deny-always': tenant.deny,
  }
  if (wholeSession !== true || !sessionDeny) return offer
  const shown = (isOffered: boolean) => isOffered || ('absent' as const)
  return {
    ...offer,
    'deny-once': 'absent',
    'allow-session': shown(offer['allow-session']),
    'allow-always': shown(offer['allow-always']),
    'deny-always': shown(offer['deny-always']),
  }
}
const DESCRIPTION = '下面是 agent 要执行的这一次调用。看过之后选一档，每档下面写着它管多大。'
const DECLINE = '这一次调用不执行。'

function jsonOf(value: unknown): JsonValue {
  if (value === null) return { kind: 'null' }
  if (typeof value === 'string') return { kind: 'string', value }
  if (typeof value === 'boolean') return { kind: 'boolean', value }
  if (Array.isArray(value)) return { kind: 'array', items: value.map(jsonOf) }
  return {
    kind: 'object',
    entries: Object.entries(value as object).map(([key, member]) => ({
      key,
      value: jsonOf(member),
    })),
  }
}

const UNAVAILABLE: ReleaseCardDetail = { state: 'unavailable' }

export function cardDetailOf(answer: ReleaseDetailAnswer): ReleaseCardDetail | undefined {
  if (answer.kind === 'none') return undefined
  if (answer.kind === 'unavailable') return UNAVAILABLE
  const given: ReleaseCardDetail = {
    state: 'given',
    rows: answer.rows,
    ...(answer.typed === undefined ? {} : { typed: answer.typed }),
  }
  return ReleaseDetailSchema.safeParse(given).success ? given : UNAVAILABLE
}

const rowKey = (row: ReleaseTarget['rows'][number]) => JSON.stringify([row.label, row.value])

function withTarget(answer: ReleaseDetailAnswer, target: ReleaseTarget): ReleaseDetailAnswer {
  if (answer.kind === 'unavailable') return answer
  if (answer.kind === 'none') return { kind: 'detail', rows: target.rows }
  const shown = (row: ReleaseTarget['rows'][number]) =>
    answer.rows.some(given => rowKey(given) === rowKey(row))
  return { ...answer, rows: [...answer.rows, ...target.rows.filter(row => !shown(row))] }
}

const boundSchema = z.object({ boundTarget: z.string() })

export function boundTargetOf(input: Request): string | undefined {
  const detail = input.decision?.questionDetail
  if (detail === undefined) return undefined
  const card = boundSchema.safeParse(JSON.parse(writeJsonText(detail)))
  return card.success ? card.data.boundTarget : undefined
}

// The detail is the body of a human-intervention release question, filled as that card contract reads.
function draftOf(
  card: ReleaseCard,
  action: Request['action'],
  gate: AskedGate | undefined,
  boundTarget: string | undefined,
): DecisionCardDraft {
  const [first, ...rest] = card.options
  const option = (entry: typeof first) => ({ id: entry.id, label: entry.label })
  return {
    explanation: card.title,
    options: [option(first), ...rest.map(option)],
    about: { position: 'before_action', action },
    detail: jsonOf({
      kind: 'release',
      title: card.title,
      description: DESCRIPTION,
      declineConsequence: DECLINE,
      target: card.target,
      gateTitle: card.gateTitle,
      arguments: card.arguments,
      origin: card.origin,
      ...(card.because === undefined ? {} : { because: card.because }),
      ...(gate === undefined ? {} : { gate }),
      ...(boundTarget === undefined ? {} : { boundTarget }),
      ...(card.detail === undefined ? {} : { detail: card.detail }),
      ...(card.answerableOutside === true ? { answerableOutside: true } : {}),
      options: card.options.map(entry => ({
        id: entry.id,
        label: entry.label,
        description: entry.scope,
        offered: entry.offered,
        lasting: entry.lasting,
        role: entry.role,
      })),
    }),
  }
}

const landingOf = (target: ReleaseTarget | undefined): ReleaseCardLanding =>
  target === undefined
    ? { kind: 'unread' }
    : {
        kind: 'target',
        key: target.key,
        name: target.rows.flatMap(({ value }) => value).join(' '),
      }

/** The card for an action a person must release; its words come from the action, not the model. */
export async function askedDecision(
  labeling: ToolCallLabeling | undefined,
  asking: Readonly<{
    input: Request
    principal: ToolPermissionAction['principal']
    session: string
    definition: ToolPermissionAction['definition']
    effectiveArguments: string
    target?: ReleaseTarget
    targeted?: boolean
    gateTitle: string
    evidence: DecisionEvidence
    gate?: AskedGate | undefined
    lasting: LastingOffer
    alwaysAsks: boolean
    outside?: boolean
    because?: string
  }>,
): Promise<AdmissionDecision> {
  if (labeling === undefined)
    return { kind: 'unavailable', diagnostic: 'the call labeling dependency is unavailable' }
  const { input } = asking
  const label = await labeling.label({
    principal: asking.principal,
    tenant: input.tenant,
    definition: asking.definition,
    effectiveArguments: asking.effectiveArguments,
  })
  if (label === undefined)
    return { kind: 'unavailable', diagnostic: 'the label of the call could not be read now' }
  const { detail, ...named } = label
  const shown = cardDetailOf(
    asking.target === undefined ? detail : withTarget(detail, asking.target),
  )
  const card = releaseCard(
    {
      ...named,
      ...(shown === undefined ? {} : { detail: shown }),
      ...(shown?.state === 'given' && detail.kind === 'detail' && detail.title !== undefined
        ? { title: detail.title }
        : {}),
      gateTitle: asking.gateTitle,
      effectiveArguments: asking.effectiveArguments,
      session: asking.session,
      agent: input.execution,
      ...(input.nested === undefined ? {} : { program: true as const }),
      ...(asking.because === undefined ? {} : { because: asking.because }),
      ...(asking.targeted === true ? { landing: landingOf(asking.target) } : {}),
      ...(asking.outside === true ? { outside: true as const } : {}),
    },
    offerOf(asking.lasting, asking.alwaysAsks),
  )
  const draft = draftOf(card, input.action, asking.gate, asking.target?.key)
  return { kind: 'need-decision', card: draft, evidence: asking.evidence }
}

/** What a person's answer does: refuse the action outright, or write what it grants and then judge again. */
export type AnswerEffect =
  | Readonly<{ kind: 'decided'; decision: AdmissionDecision }>
  | Readonly<{ kind: 'grant'; scope: 'once'; card: DurableEvidence; source: DurableEvidence }>
  | Readonly<{
      kind: 'grant'
      scope: 'session'
      gate: AskedGate
      card: DurableEvidence
      source: DurableEvidence
    }>
  | Readonly<{
      kind: 'session-deny'
      gate: AskedGate
      card: DurableEvidence
      source: DurableEvidence
    }>
  | Readonly<{
      kind: 'lasting'
      effect: 'allow'
      option: 'allow-always'
      gate: AskedGate
      card: DurableEvidence
      source: DurableEvidence
    }>
  | Readonly<{
      kind: 'lasting'
      effect: 'deny'
      option: 'deny-always'
      gate: AskedGate
      card: DurableEvidence
      source: DurableEvidence
    }>

export function refusal(
  answered: Readonly<{ card: DurableEvidence; source: DurableEvidence }>,
  category: DenialCategory,
  reason: string,
  notice?: string,
): AdmissionDecision {
  const facts = { card: answered.card, answer: answered.source, reason }
  return {
    kind: 'deny',
    category,
    reason,
    evidence: decisionEvidence('action-answer', '1', facts),
    ...(notice === undefined ? {} : { notice }),
  }
}

/** The gate a release card was made for, as the card hands it back with a chosen option. */
export function gateOfAnswer(value: JsonValue | null): AskedGate | null {
  if (value?.kind !== 'object') return null
  const text = (key: string) => {
    const found = value.entries.find(entry => entry.key === key)?.value
    return found?.kind === 'string' && found.value.length > 0 ? found.value : null
  }
  const [capabilityId, enforcementKey, basis] = ['capabilityId', 'enforcementKey', 'basis'].map(
    text,
  )
  return capabilityId == null || enforcementKey == null || basis == null
    ? null
    : { capabilityId, enforcementKey, basis }
}

/** An answer that releases nothing refuses the action; the others name what is to be written. */
export function answerEffect(decision: NonNullable<Request['decision']>): AnswerEffect {
  const { card, answer } = decision
  const source = answer.evidence
  const refused = (category: DenialCategory, reason: string): AnswerEffect => ({
    kind: 'decided',
    decision: refusal({ card, source }, category, reason),
  })
  if (answer.kind === 'remark') return refused('guidance', 'human-guidance')
  if (answer.kind === 'declined') return refused('not-released', 'declined')
  const gate = gateOfAnswer(answer.value)
  switch (answer.option) {
    case 'deny-once':
      return refused('not-released', 'deny-once')
    case 'allow-once':
      return { kind: 'grant', scope: 'once', card, source }
  }
  if (gate !== null && answer.option === 'allow-session')
    return { kind: 'grant', scope: 'session', gate, card, source }
  if (gate !== null && answer.option === 'deny-session')
    return { kind: 'session-deny', gate, card, source }
  if (gate !== null && answer.option === 'allow-always')
    return { kind: 'lasting', effect: 'allow', option: 'allow-always', gate, card, source }
  if (gate !== null && answer.option === 'deny-always')
    return { kind: 'lasting', effect: 'deny', option: 'deny-always', gate, card, source }
  return {
    kind: 'decided',
    decision: {
      kind: 'undecidable',
      diagnostic: 'the answer chose an option the card did not offer',
    },
  }
}
