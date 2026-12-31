import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { SettingsFailure } from '@omne-harness/settings'
import { commitAnswer, type DomainRef, type SqlStorage } from '@omne-harness/sql-contract'
import { accessGrantSchema, domainSchema, failureSchema } from './schema.ts'
import type { SettingsSqlAccessGrant } from './types.ts'
import type { PreparationRegistration } from './preparation-types.ts'
import {
  sourcePageSchema,
  sourceReferenceSchema,
  type SourceReference,
  sourceRequestSchema,
  SOURCE_SNAPSHOT_PARTICIPANT,
  SOURCE_RETENTION_OWNER,
  type SourceRequest,
  type SourcePage,
} from './source-retention-schema.ts'
import { sourceCustodyReceiptSchema } from './source-custody-schema.ts'
import {
  SOURCE_SERVICE_READ,
  sourceDestinationResultSchema,
  sourceRecognitionSchema,
  sourceReservationObservationSchema,
  sourceHeldPageSchema,
  sourcePendingPageSchema,
  type SettingsSourceDestination,
  type sourceServiceReadSchema,
} from './source-service-schema.ts'
import { notTaken, readOutput, StoreNotTaken, storeUnavailable } from './storage-answers.ts'
import { equal, json, withinBudget } from './encoding.ts'
type Receipt = z.infer<typeof sourceCustodyReceiptSchema>
type Reply = Receipt | SettingsFailure
export type SettingsSourceOptions<Context> = {
  storage: SqlStorage
  domain: DomainRef
  registration: PreparationRegistration
  access: {
    authorize(
      context: Context,
      request: SourceRequest,
    ): Promise<SettingsSqlAccessGrant | SettingsFailure>
  }
  destination: SettingsSourceDestination
}
const failure = (reason: SettingsFailure['reason']): SettingsFailure => ({
  kind: 'rejected',
  reason,
})
const unavailableFor = (error: unknown): SettingsFailure =>
  error instanceof StoreNotTaken ? error.failure : failure('unavailable')
function observation(raw: unknown): Reply {
  const result = sourceReservationObservationSchema.parse(raw)
  switch (result.kind) {
    case 'held':
    case 'settled':
      return result
    case 'not_found':
      return failure('unavailable')
    case 'conflict':
      return failure('operation_conflict')
    case 'blocked':
      return failure('basis_changed')
    case 'limited':
      return failure('limit_exceeded')
    case 'unavailable':
      return failure(result.reason)
  }
}
export function createSettingsSourceReservations<Context>(input: SettingsSourceOptions<Context>) {
  const options = {
    ...input,
    domain: domainSchema.parse(input.domain),
    registration: { ...input.registration },
    authorize: input.access.authorize,
    seal: input.destination.seal.bind(input.destination),
    recognize: input.destination.recognize.bind(input.destination),
  }
  const active = new Set<Promise<unknown>>()
  let closing: Promise<void> | undefined
  function run<T>(task: () => Promise<T>): Promise<T | SettingsFailure> {
    if (closing) return Promise.resolve(failure('closing'))
    const pending = task().catch(unavailableFor)
    active.add(pending)
    void pending.then(() => active.delete(pending))
    return pending
  }
  function parse(raw: SourceRequest) {
    if (!withinBudget(raw)) return failure('limit_exceeded')
    const result = sourceRequestSchema.safeParse(raw)
    if (!result.success) return failure('invalid_input')
    return equal(result.data.source.domain, options.domain) ? result.data : failure('forbidden')
  }
  async function read(request: z.infer<typeof sourceServiceReadSchema>) {
    const result = await options.storage.read({
      domain: options.domain,
      ...SOURCE_SERVICE_READ,
      requestKey: randomUUID(),
      input: json(request),
    })
    return readOutput(result)
  }
  async function write(
    facts:
      | { kind: 'reserve'; request: SourceRequest }
      | {
          kind: 'settlement'
          settlement: { request: SourceRequest; outcome: 'committed' | 'aborted' }
        },
  ): Promise<Reply> {
    const result = await options.storage.commit({
      identity: {
        ...options.domain,
        operation: 'settings.source',
        protocolVersion: '2',
        operationKey: randomUUID(),
      },
      ...options.registration,
      commands: [SOURCE_SNAPSHOT_PARTICIPANT, SOURCE_RETENTION_OWNER].map(participant => ({
        participant,
        facts:
          facts.kind === 'reserve'
            ? { kind: facts.kind, request: json(facts.request) }
            : { kind: facts.kind, settlement: json(facts.settlement) },
      })),
    })
    // A reservation or its settlement is found again by its request, so one not known to stand is written again.
    const answer = commitAnswer(result)
    if (answer.kind === 'not-done') return notTaken(answer)
    if (answer.kind === 'unknown') return storeUnavailable(answer.said)
    if (answer.receipt.kind !== 'committed') return storeUnavailable('the write was rolled back')
    return observation(
      answer.receipt.responses.find(response => response.participant === SOURCE_RETENTION_OWNER)
        ?.reply.response,
    )
  }
  async function reserve(context: Context, request: SourceRequest): Promise<Reply> {
    const access = await options.authorize(context, request)
    if (access.kind === 'rejected') return failureSchema.parse(access)
    const grant = accessGrantSchema.parse(access)
    if (
      !equal(grant.scope, options.domain.scope) ||
      !equal(grant.target, request.source.target) ||
      grant.principalRef !== request.destination.identity.principalRef
    )
      return failure('forbidden')
    const previous = sourceReservationObservationSchema.parse(
      await read({ kind: 'reservation', request }),
    )
    if (previous.kind !== 'not_found') return observation(previous)
    const recognized = sourceRecognitionSchema.parse(await options.recognize(request))
    if (recognized.kind !== 'known') return failure('unavailable')
    if (!equal(recognized.request, request)) return failure('operation_conflict')
    return write({ kind: 'reserve', request })
  }
  async function settle(request: SourceRequest): Promise<Reply> {
    const previous = sourceReservationObservationSchema.parse(
      await read({ kind: 'reservation', request }),
    )
    if (previous.kind !== 'held' && previous.kind !== 'not_found') return observation(previous)
    const result = sourceDestinationResultSchema.parse(await options.seal(request))
    if (result.kind !== 'terminal') return failure('unavailable')
    if (!equal(result.request, request)) return failure('operation_conflict')
    return write({ kind: 'settlement', settlement: { request, outcome: result.outcome } })
  }
  async function recover(
    request: Extract<z.infer<typeof sourceServiceReadSchema>, { kind: 'holds' | 'source-holds' }>,
  ) {
    const page = sourceHeldPageSchema.parse(await read(request))
    const items: { request: SourceRequest; result: Reply }[] = []
    for (const item of page.items) {
      if (request.kind === 'source-holds' && !equal(item.request.source, request.source))
        throw new Error('Settings source recovery scope mismatch')
      const result = await settle(item.request).catch(unavailableFor)
      items.push({ request: item.request, result })
    }
    return { kind: 'recovered' as const, items, after: page.after }
  }
  return {
    service: {
      reserve(context: Context, raw: SourceRequest): Promise<Reply> {
        const request = parse(raw)
        return 'kind' in request ? Promise.resolve(request) : run(() => reserve(context, request))
      },
      settle(raw: SourceRequest): Promise<Reply> {
        const request = parse(raw)
        return 'kind' in request ? Promise.resolve(request) : run(() => settle(request))
      },
    },
    control: {
      recover(raw: SourcePage) {
        const parsed = sourcePageSchema.safeParse(raw)
        if (!parsed.success) return Promise.resolve(failure('invalid_input'))
        return run(() => recover({ kind: 'holds', page: parsed.data }))
      },
      recoverSource(rawSource: SourceReference, rawPage: SourcePage) {
        const source = sourceReferenceSchema.safeParse(rawSource)
        const page = sourcePageSchema.safeParse(rawPage)
        if (!source.success || !page.success) return Promise.resolve(failure('invalid_input'))
        if (!equal(source.data.domain, options.domain)) return Promise.resolve(failure('forbidden'))
        return run(() => recover({ kind: 'source-holds', source: source.data, page: page.data }))
      },
      pendingUpdates(raw: SourcePage) {
        const parsed = sourcePageSchema.safeParse(raw)
        if (!parsed.success) return Promise.resolve(failure('invalid_input'))
        return run(async () => ({
          kind: 'page' as const,
          ...sourcePendingPageSchema.parse(await read({ kind: 'updates', page: parsed.data })),
        }))
      },
      close() {
        return (closing ??= Promise.allSettled(active).then(() => undefined))
      },
    },
  }
}
