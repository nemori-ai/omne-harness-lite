import {
  decodeAgentInstanceId,
  judgeAdoption,
  judgeEvidence,
  type Failure,
  type StructureFailure,
} from '@omne-harness/agent-contract'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import type { AgentConfiguration, AgentRuntimeOptions } from './construction.ts'

type JointCommitKind = AgentConfiguration['jointCommits'][number]

const JOINT_COMMIT_KINDS: readonly unknown[] = [
  'message',
  'context-transition',
  'custody',
  'processed',
] satisfies readonly JointCommitKind[]

const COORDINATION_MODES: readonly unknown[] = [
  'standalone',
  'coordinated',
] satisfies readonly AgentConfiguration['coordination'][]

const POSITIVE_SAFE = [
  'observerBufferBytes',
  'reconciliationBatchLimit',
  'toolConcurrency',
] as const
const NON_NEGATIVE = ['denialBackoffMs'] as const

const invalid = (field: string, reason: string): Failure => ({ kind: 'invalid', field, reason })

// Fifty steps of the official loop at four calls a step: take, model, act, batch_ready.
const DEFAULT_MAX_LOOP_CALLS = 200

export function maxLoopCallsOf(configuration: Pick<AgentConfiguration, 'maxLoopCalls'>): number {
  return configuration.maxLoopCalls ?? DEFAULT_MAX_LOOP_CALLS
}

const DEFAULT_BROKEN_REPLY_DELAYS_MS = [1_000, 5_000, 15_000, 60_000] as const

export function brokenReplyDelaysOf(
  configuration: Pick<AgentConfiguration, 'brokenReplyDelaysMs'>,
): readonly number[] {
  return configuration.brokenReplyDelaysMs ?? DEFAULT_BROKEN_REPLY_DELAYS_MS
}

// A wake of the official loop walks a handful of transitions; a map over a long list walks a few per item.
const DEFAULT_MAX_WAKE_TRANSITIONS = 10_000

export function maxWakeTransitionsOf(
  configuration: Pick<AgentConfiguration, 'maxWakeTransitions'>,
): number {
  return configuration.maxWakeTransitions ?? DEFAULT_MAX_WAKE_TRANSITIONS
}

function isPositiveSafeInteger(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function isNonNegativeInteger(value: unknown): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isDelayList(value: unknown): value is readonly number[] {
  return Array.isArray(value) && value.every(isNonNegativeInteger)
}

function isDelaySequence(value: unknown): value is readonly number[] {
  return isDelayList(value) && value.length > 0
}

function structure(
  path: string,
  judged: Outcome<unknown, StructureFailure>,
  name: 'Adoption' | 'Evidence',
): Failure | undefined {
  if (!('failure' in judged)) return undefined
  const { field, reason } = judged.failure
  return invalid(field === name ? path : `${path}.${field}`, reason)
}

function judgeJointCommits(value: unknown): Failure | undefined {
  const field = 'configuration.jointCommits'
  if (!Array.isArray(value)) return invalid(field, 'type')
  const seen = new Set<unknown>()
  for (const kind of value) {
    if (!JOINT_COMMIT_KINDS.includes(kind)) return invalid(field, 'unknown-kind')
    if (seen.has(kind)) return invalid(field, 'duplicate')
    seen.add(kind)
  }
  return undefined
}

function judgeConfiguration(configuration: AgentConfiguration): Failure | undefined {
  const compaction = configuration.compactionProvider
  if (
    typeof compaction !== 'object' ||
    compaction === null ||
    typeof compaction.authority !== 'string' ||
    compaction.authority.length === 0
  )
    return invalid('configuration.compactionProvider', 'type')
  const rejected = structure(
    'configuration.compactionProvider.adoption',
    judgeAdoption(compaction.adoption),
    'Adoption',
  )
  if (rejected !== undefined) return rejected
  for (const key of POSITIVE_SAFE)
    if (!isPositiveSafeInteger(configuration[key])) return invalid(`configuration.${key}`, 'range')
  for (const key of NON_NEGATIVE)
    if (!isNonNegativeInteger(configuration[key])) return invalid(`configuration.${key}`, 'range')
  if (!isDelaySequence(configuration.reconciliationDelaysMs))
    return invalid('configuration.reconciliationDelaysMs', 'range')
  if (
    configuration.brokenReplyDelaysMs !== undefined &&
    !isDelayList(configuration.brokenReplyDelaysMs)
  )
    return invalid('configuration.brokenReplyDelaysMs', 'range')
  if (
    configuration.maxLoopCalls !== undefined &&
    !isPositiveSafeInteger(configuration.maxLoopCalls)
  )
    return invalid('configuration.maxLoopCalls', 'range')
  if (
    configuration.maxWakeTransitions !== undefined &&
    !isPositiveSafeInteger(configuration.maxWakeTransitions)
  )
    return invalid('configuration.maxWakeTransitions', 'range')
  if (!COORDINATION_MODES.includes(configuration.coordination))
    return invalid('configuration.coordination', 'unknown-mode')
  return (
    judgeJointCommits(configuration.jointCommits) ??
    structure(
      'configuration.loopGuardPolicy',
      judgeAdoption(configuration.loopGuardPolicy),
      'Adoption',
    )
  )
}

export function isTenantId(value: unknown): value is TenantId {
  return tenantCodec.encode(value as TenantId).ok
}

function judgeBinding(binding: AgentRuntimeOptions['binding']): Failure | undefined {
  const instance = decodeAgentInstanceId(binding.instance)
  if ('failure' in instance) return invalid('binding.instance', instance.failure.reason)
  if (!isTenantId(binding.tenant)) return invalid('binding.tenant', 'type')
  return (
    structure('binding.scope', judgeEvidence(binding.scope), 'Evidence') ??
    structure('binding.definition', judgeAdoption(binding.definition), 'Adoption')
  )
}

export function judgeOptions(options: AgentRuntimeOptions): Failure | undefined {
  if (typeof options.configuration !== 'object' || options.configuration === null)
    return invalid('configuration', 'type')
  if (typeof options.binding !== 'object' || options.binding === null)
    return invalid('binding', 'type')
  return judgeConfiguration(options.configuration) ?? judgeBinding(options.binding)
}
