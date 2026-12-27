import { tenantCodec, type Access, type TenantId } from '@omne-harness/legal-identity'
import type { Adoption, DurableEvidence } from '@omne-harness/exchange-refs'
import type { JsonValue } from '@omne-harness/json-text'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  identityMember,
  ownMembers,
  refusal,
  textMember,
  unknownMember,
  type OwnMembers,
} from './structure.ts'

declare const agentIdentity: unique symbol
export type AgentIdentity<K extends string> = string & { readonly [agentIdentity]: K }
export type AgentInstanceId = AgentIdentity<'AgentInstanceId'>
export type StepId = AgentIdentity<'AgentStepId'>
export type ActionId = AgentIdentity<'AgentActionId'>
export type PassageId = AgentIdentity<'AgentPassageId'>
export type CardRoundId = AgentIdentity<'AgentCardRoundId'>
export type ActionBatchId = AgentIdentity<'AgentActionBatchId'>
export type AgentExecutionId = AgentIdentity<'AgentExecutionId'>
export type ExecutionAttachmentId = AgentIdentity<'ExecutionAttachmentId'>
export type AgentRegistrationId = AgentIdentity<'AgentRegistrationId'>
export type AgentOperationId = AgentIdentity<'AgentOperationId'>
export type ExecutionRevision = AgentIdentity<'ExecutionRevision'>
export type InputId = AgentIdentity<'AgentInputId'>
export type InputBatchId = AgentIdentity<'AgentInputBatchId'>
export type ConsumptionId = AgentIdentity<'AgentConsumptionId'>
export type CompactionTaskId = AgentIdentity<'CompactionTaskId'>
export type CompactionOperationId = AgentIdentity<'CompactionOperationId'>
export type ReplyAdmissionSequence = AgentIdentity<'ReplyAdmissionSequence'>
export type ReplyAdmissionPageCursor = AgentIdentity<'ReplyAdmissionPageCursor'>
export type { Adoption, ConsumerRef, DurableEvidence } from '@omne-harness/exchange-refs'
export type { Access } from '@omne-harness/legal-identity'
export type Authority = Readonly<{
  execution: AgentExecutionId
  executionAttachment: ExecutionAttachmentId
  instance: AgentInstanceId
  generation: string
  source: DurableEvidence
}>
export type Continuation = Readonly<{
  position: string
  definition: Adoption
  schema: Adoption
  value: JsonValue
}>
export type AgentInstant = string
declare const utcInstantText: unique symbol
export type UtcInstantText = string & { readonly [utcInstantText]: 'UtcInstantText' }

export type IdentityFailure<K extends string = string> = Readonly<{
  field: K
  reason: 'type' | 'empty' | 'length' | 'character'
}>

export type StructureFailure = Readonly<{
  field: string
  reason: 'type' | 'empty' | 'unknown-field' | 'missing' | 'identity'
}>

export const AGENT_IDENTITY_MAX_LENGTH = 256

const IDENTITY_TEXT = /^[\x21-\x7e]+$/u

type IdentityDecoder<T extends AgentIdentity<string>, N extends string> = (
  value: unknown,
) => Outcome<T, IdentityFailure<N>>

function decoderOf<T extends AgentIdentity<string>, N extends string>(
  name: N,
): IdentityDecoder<T, N> {
  return value => {
    if (typeof value !== 'string') return fail({ field: name, reason: 'type' })
    if (value.length === 0) return fail({ field: name, reason: 'empty' })
    if (value.length > AGENT_IDENTITY_MAX_LENGTH) return fail({ field: name, reason: 'length' })
    if (!IDENTITY_TEXT.test(value)) return fail({ field: name, reason: 'character' })
    return succeed(value as T)
  }
}

export const decodeAgentInstanceId = decoderOf<AgentInstanceId, 'AgentInstanceId'>(
  'AgentInstanceId',
)
export const decodeStepId = decoderOf<StepId, 'StepId'>('StepId')
export const decodeActionId = decoderOf<ActionId, 'ActionId'>('ActionId')
export const decodePassageId = decoderOf<PassageId, 'PassageId'>('PassageId')
const TOOL_ACTION_SUFFIX = /\/tool\/(?:0|[1-9]\d*)$/u

export function toolActionOf(step: StepId, ordinal: number): ReturnType<typeof decodeActionId> {
  if (!Number.isSafeInteger(ordinal) || ordinal < 0)
    return fail({ field: 'ActionId', reason: 'type' })
  return decodeActionId(`${step}/tool/${ordinal}`)
}

/** The Agent step that published this action, as named by the original consumer reference. */
export function stepOfToolAction(position: string): StepId | null {
  const suffix = TOOL_ACTION_SUFFIX.exec(position)
  if (suffix === null) return null
  const step = decodeStepId(position.slice(0, suffix.index))
  return 'ok' in step ? step.ok : null
}

const MEMBER_ACT = /^loop-member-([1-9]\d*)-(0|[1-9]\d*)-(0|[1-9]\d*)$/u
const LOOP_CALL = /^loop-call-(?:0|[1-9]\d*)(?:-a[1-9]\d*)?$/u
const LOOP_DETACH = /^loop-detach-(?:0|[1-9]\d*)(?:-a[1-9]\d*)?$/u

const counts = (value: number) => Number.isSafeInteger(value) && value >= 0

/** The action of a call a loop makes for itself; made again after the callee took none, each attempt has its own. */
export function loopCallAction(call: number, attempt = 0): ReturnType<typeof decodeActionId> {
  if (!counts(call) || !counts(attempt)) return fail({ field: 'ActionId', reason: 'type' })
  return decodeActionId(attempt === 0 ? `loop-call-${call}` : `loop-call-${call}-a${attempt}`)
}

/** The action of a call a loop makes without waiting for it: its final outcome comes back as an input. */
export function loopDetachAction(call: number, attempt = 0): ReturnType<typeof decodeActionId> {
  if (!counts(call) || !counts(attempt)) return fail({ field: 'ActionId', reason: 'type' })
  return decodeActionId(attempt === 0 ? `loop-detach-${call}` : `loop-detach-${call}-a${attempt}`)
}

export function loopLiveAction(call: number): ReturnType<typeof decodeActionId> {
  if (!counts(call)) return fail({ field: 'ActionId', reason: 'type' })
  return decodeActionId(`loop-live-${call}`)
}

/** The action of a read a loop makes: it has no effect and answers at once. */
export function loopReadAction(call: number): ReturnType<typeof decodeActionId> {
  if (!counts(call)) return fail({ field: 'ActionId', reason: 'type' })
  return decodeActionId(`loop-read-${call}`)
}

export type MemberActPlace = Readonly<{ call: number; member: number; ordinal: number }>

/** The action a trusted member of the pass before the end has done for it, one after another. */
export function memberActAction({
  call,
  member,
  ordinal,
}: MemberActPlace): ReturnType<typeof decodeActionId> {
  if (![call, member, ordinal].every(counts)) return fail({ field: 'ActionId', reason: 'type' })
  return decodeActionId(`loop-member-${call}-${member}-${ordinal}`)
}

export function memberActPlace(action: string): MemberActPlace | null {
  const [, call, member, ordinal] = MEMBER_ACT.exec(action) ?? []
  return call === undefined
    ? null
    : { call: Number(call), member: Number(member), ordinal: Number(ordinal) }
}

export const isLoopDetachAction = (position: string): boolean => LOOP_DETACH.test(position)

/** Whether a node of a loop, or a member of its end, waits at this consumer position for the outcome of its own call: moved to the background, the outcome is still theirs. */
export function awaitsOutcome(position: string): boolean {
  return LOOP_CALL.test(position) || MEMBER_ACT.test(position)
}

const ADMISSION_SUFFIX = '/admission'

export function admissionPassageOf(action: ActionId): ReturnType<typeof decodePassageId> {
  return decodePassageId(`${action}${ADMISSION_SUFFIX}`)
}

export function admissionActionOf(passage: PassageId): ActionId | null {
  if (!passage.endsWith(ADMISSION_SUFFIX)) return null
  const action = decodeActionId(passage.slice(0, -ADMISSION_SUFFIX.length))
  return 'ok' in action ? action.ok : null
}

const NESTED = /^(.+)\/nested\/(0|[1-9]\d*)$/u

/** The action a program makes at one position under a running tool call (its parent action). */
export function nestedActionOf(
  parent: ActionId,
  ordinal: number,
): ReturnType<typeof decodeActionId> {
  return decodeActionId(`${parent}/nested/${String(ordinal)}`)
}

export function nestedPositionOf(
  action: ActionId,
): Readonly<{ parent: ActionId; ordinal: number }> | null {
  const [, parent, ordinal] = NESTED.exec(action) ?? []
  const decoded = parent === undefined ? null : decodeActionId(parent)
  return decoded === null || 'failure' in decoded
    ? null
    : { parent: decoded.ok, ordinal: Number(ordinal) }
}

export const decodeCardRoundId = decoderOf<CardRoundId, 'CardRoundId'>('CardRoundId')
export const decodeActionBatchId = decoderOf<ActionBatchId, 'ActionBatchId'>('ActionBatchId')
export const decodeAgentExecutionId = decoderOf<AgentExecutionId, 'AgentExecutionId'>(
  'AgentExecutionId',
)
export const decodeExecutionAttachmentId = decoderOf<
  ExecutionAttachmentId,
  'ExecutionAttachmentId'
>('ExecutionAttachmentId')
export const decodeAgentRegistrationId = decoderOf<AgentRegistrationId, 'AgentRegistrationId'>(
  'AgentRegistrationId',
)
export const decodeAgentOperationId = decoderOf<AgentOperationId, 'AgentOperationId'>(
  'AgentOperationId',
)
export const decodeExecutionRevision = decoderOf<ExecutionRevision, 'ExecutionRevision'>(
  'ExecutionRevision',
)
export const decodeInputId = decoderOf<InputId, 'InputId'>('InputId')
export const decodeInputBatchId = decoderOf<InputBatchId, 'InputBatchId'>('InputBatchId')
export const decodeConsumptionId = decoderOf<ConsumptionId, 'ConsumptionId'>('ConsumptionId')
export const decodeCompactionTaskId = decoderOf<CompactionTaskId, 'CompactionTaskId'>(
  'CompactionTaskId',
)
export const decodeCompactionOperationId = decoderOf<
  CompactionOperationId,
  'CompactionOperationId'
>('CompactionOperationId')
export const decodeReplyAdmissionPageCursor = decoderOf<
  ReplyAdmissionPageCursor,
  'ReplyAdmissionPageCursor'
>('ReplyAdmissionPageCursor')

const CANONICAL_DECIMAL = /^(?:0|[1-9][0-9]*)$/u

export function decodeReplyAdmissionSequence(
  value: unknown,
): Outcome<ReplyAdmissionSequence, IdentityFailure<'ReplyAdmissionSequence'>> {
  const field = 'ReplyAdmissionSequence'
  if (typeof value !== 'string') return fail({ field, reason: 'type' })
  if (value.length === 0) return fail({ field, reason: 'empty' })
  if (value.length > AGENT_IDENTITY_MAX_LENGTH) return fail({ field, reason: 'length' })
  if (!CANONICAL_DECIMAL.test(value)) return fail({ field, reason: 'character' })
  return succeed(value as ReplyAdmissionSequence)
}

function judgeTextRecord<K extends string>(
  value: unknown,
  structure: string,
  names: readonly K[],
): Outcome<Readonly<Record<K, string>>, StructureFailure> {
  const members = ownMembers(value)
  if (members === undefined) return refusal(structure, 'type')
  const copy = {} as Record<K, string>
  for (const name of names) {
    const text = textMember(members, name)
    if ('failure' in text) return text
    copy[name] = text.ok
  }
  const extra = unknownMember(members, names)
  if (extra !== undefined) return refusal(extra, 'unknown-field')
  return succeed(Object.freeze(copy))
}

const ADOPTION_FIELDS = ['owner', 'name', 'revision', 'digest'] as const
const EVIDENCE_FIELDS = ['owner', 'record', 'revision', 'digest'] as const

export function judgeAdoption(value: unknown): Outcome<Adoption, StructureFailure> {
  return judgeTextRecord(value, 'Adoption', ADOPTION_FIELDS)
}

export function judgeEvidence(value: unknown): Outcome<DurableEvidence, StructureFailure> {
  return judgeTextRecord(value, 'Evidence', EVIDENCE_FIELDS)
}

function isTenantId(value: unknown): value is TenantId {
  return tenantCodec.encode(value as TenantId).ok
}

export function judgeAccess<P>(
  value: unknown,
  judgePrincipal: (value: unknown) => Outcome<P, StructureFailure>,
): Outcome<Access<P>, StructureFailure> {
  const members = ownMembers(value)
  if (members === undefined) return refusal('Access', 'type')
  if (!Object.hasOwn(members, 'principal')) return refusal('principal', 'missing')
  if (!Object.hasOwn(members, 'tenant')) return refusal('tenant', 'missing')
  const principal = judgePrincipal(members['principal'])
  if ('failure' in principal) {
    return refusal(`principal.${principal.failure.field}`, principal.failure.reason)
  }
  if (!isTenantId(members['tenant'])) return refusal('tenant', 'type')
  const extra = unknownMember(members, ['principal', 'tenant'])
  if (extra !== undefined) return refusal(extra, 'unknown-field')
  return succeed(Object.freeze({ principal: principal.ok, tenant: members['tenant'] }))
}

const AUTHORITY_FIELDS = [
  'execution',
  'executionAttachment',
  'instance',
  'generation',
  'source',
] as const

function sourceMember(members: OwnMembers): Outcome<DurableEvidence, StructureFailure> {
  if (!Object.hasOwn(members, 'source')) return refusal('source', 'missing')
  const source = judgeEvidence(members['source'])
  if (!('failure' in source)) return source
  const { field, reason } = source.failure
  return refusal(field === 'Evidence' ? 'source' : `source.${field}`, reason)
}

export function judgeAuthority(value: unknown): Outcome<Authority, StructureFailure> {
  const members = ownMembers(value)
  if (members === undefined) return refusal('Authority', 'type')
  const execution = identityMember(members, 'execution', decodeAgentExecutionId)
  if ('failure' in execution) return execution
  const attachment = identityMember(members, 'executionAttachment', decodeExecutionAttachmentId)
  if ('failure' in attachment) return attachment
  const instance = identityMember(members, 'instance', decodeAgentInstanceId)
  if ('failure' in instance) return instance
  const generation = textMember(members, 'generation')
  if ('failure' in generation) return generation
  const source = sourceMember(members)
  if ('failure' in source) return source
  const extra = unknownMember(members, AUTHORITY_FIELDS)
  if (extra !== undefined) return refusal(extra, 'unknown-field')
  return succeed(
    Object.freeze({
      execution: execution.ok,
      executionAttachment: attachment.ok,
      instance: instance.ok,
      generation: generation.ok,
      source: source.ok,
    }),
  )
}
