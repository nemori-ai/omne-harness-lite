import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type {
  LlmModelRequest,
  MediaMeasurementFact,
  MeterRepresentation,
  ModelProfile,
} from '@omne-harness/model-contract'
import { decodeRevision } from '@omne-harness/model-contract'
import { judgeModelRequest } from '@omne-harness/model-contract/provider'
import { composeFamilies, type PiChatBinding } from '@omne-harness/pi-ai-transport'
import {
  XIAOMI_RECORDS,
  officialXiaomiProfiles,
  type XiaomiRecord,
} from '@omne-harness/pi-ai-xiaomi'
import { FAMILY } from './xiaomi.ts'

export const RECORDS: readonly XiaomiRecord[] = XIAOMI_RECORDS
export const RECORDINGS = fileURLToPath(new URL('../fixtures/records/', import.meta.url))

export function recordingOf(record: XiaomiRecord): string {
  return join(RECORDINGS, encodeURIComponent(record.name), record.revision)
}

/** The request of the real recording of a record, as the plain value it was written. */
export function recordedRequest(record: XiaomiRecord): Record<string, unknown> {
  const file = JSON.parse(readFileSync(join(recordingOf(record), 'request.json'), 'utf8')) as {
    request: Record<string, unknown>
  }
  return file.request
}

export function checked(value: object): LlmModelRequest {
  const result = judgeModelRequest('llm', value)
  if (!('ok' in result)) throw new Error(JSON.stringify(result.failure))
  return result.ok
}

export async function withBinding(
  request: LlmModelRequest,
  fn: (binding: PiChatBinding) => Promise<void>,
): Promise<void> {
  const acquired = await composeFamilies([FAMILY]).acquire(
    request.suppliers[0],
    new AbortController().signal,
  )
  if (!('ok' in acquired)) throw new Error(JSON.stringify(acquired.failure))
  try {
    await fn(acquired.ok)
  } finally {
    await acquired.ok.release()
  }
}

function profileOf(request: LlmModelRequest): ModelProfile<'llm'> {
  const revision = decodeRevision('1')
  if (!('ok' in revision)) throw new Error('revision')
  const definition = officialXiaomiProfiles({
    retryPolicy: request.retryPolicy,
    compactionTriggerPercent: '80',
  }).find(candidate => candidate.suppliers[0].model === request.suppliers[0].model)
  if (definition === undefined) throw new Error('profile')
  return {
    identity: { kind: 'llm', scope: { kind: 'factory' }, route: request.suppliers[0].model },
    adoption: request.profile,
    revision: revision.ok,
    updatedAt: '2026-12-17T00:00:00Z',
    availability: 'active',
    definition,
  }
}

export function plan(binding: PiChatBinding, request: LlmModelRequest) {
  const profile = profileOf(request)
  return {
    profile,
    outcome: binding.rules.plan({ profile, supplier: request.suppliers[0], assembled: request }),
  }
}

export function planned(binding: PiChatBinding, request: LlmModelRequest) {
  const { profile, outcome } = plan(binding, request)
  if (!('ok' in outcome)) throw new Error(JSON.stringify(outcome.failure))
  return { profile, ...outcome.ok }
}

export async function measured(
  binding: PiChatBinding,
  request: LlmModelRequest,
  media: readonly MediaMeasurementFact[] = [],
) {
  const planning = planned(binding, request)
  const representation: MeterRepresentation = { ...planning.representation, media }
  return binding.meter.measure({
    profile: planning.profile.adoption,
    supplier: planning.profile.definition.suppliers[0],
    context: planning.profile.definition.context,
    limits: planning.profile.definition.limits,
    assembled: request,
    parameters: planning.parameters,
    representation,
  })
}

/** The whole-request input estimate of a measurement: its amount and margin. */
export function inputEstimate(result: Awaited<ReturnType<typeof measured>>) {
  if (!('ok' in result)) throw new Error(JSON.stringify(result.failure))
  const input = result.ok.checks.find(check => check.metric === 'input-tokens')
  if (input?.measurement.kind !== 'estimate') throw new Error('no input token estimate')
  return { amount: BigInt(input.measurement.amount), margin: BigInt(input.measurement.margin) }
}
