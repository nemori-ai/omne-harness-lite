import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  ScheduleIdSchema,
  ScheduleListPageSchema,
  ScheduleRevisionsPageSchema,
  ScheduleViewSchema,
} from '@omne-harness/schedule-contract'
import type { ReadResult, ScheduleManagementStore } from '@omne-harness/schedule'
import type { ScheduleId, ScheduleOwner } from '@omne-harness/schedule-contract'
import type { SqlStorage, StorageScope } from '@omne-harness/sql-contract'
import { domainError, json, ownerMatches } from './encoding.ts'
import { HANDLER, PROTOCOL, recordSchema } from './schema.ts'
import { readRequestSchema, type RepositoryRequest } from './read-schema.ts'

export async function readRepository<T>(
  storage: SqlStorage,
  transactionDomain: string,
  request: RepositoryRequest,
  schema: z.ZodType<T>,
): Promise<ReadResult<T>> {
  try {
    const input = readRequestSchema.parse(request)
    const owner =
      'owner' in input
        ? input.owner
        : input.kind === 'operation'
          ? input.recovery.owner
          : input.access.owner
    if (!ownerMatches(input.scope, owner))
      return {
        kind: 'unavailable',
        error: domainError(
          'forbidden',
          'schedule.management.read',
          'Owner is outside the configured storage scope',
        ),
      }
    const requestKey = randomUUID()
    const result = await storage.read({
      domain: { scope: request.scope, transactionDomain },
      handler: HANDLER,
      protocol: PROTOCOL,
      requestKey,
      input: json(input),
    })
    if (result.kind !== 'read')
      return {
        kind: 'unavailable',
        error: domainError(
          'provider_failure',
          requestKey,
          result.kind === 'unavailable' ? result.reason : 'cancelled',
        ),
      }
    if (result.requestKey !== requestKey) throw new Error('Read correlation mismatch')
    return z
      .discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('ok'), value: schema }),
        z.strictObject({ kind: z.literal('absent') }),
        z.strictObject({ kind: z.literal('changed') }),
      ])
      .parse(result.output)
  } catch {
    return {
      kind: 'unavailable',
      error: domainError(
        'provider_failure',
        'schedule.management.read',
        'Repository input or result was invalid',
      ),
    }
  }
}
const snapshotSchema = z.strictObject({
  observationRevision: z.string().min(1),
  value: recordSchema,
})
export function managementStore(
  storage: SqlStorage,
  scope: StorageScope,
  transactionDomain: string,
): ScheduleManagementStore {
  const read = <T>(request: RepositoryRequest, schema: z.ZodType<T>) =>
    readRepository(storage, transactionDomain, request, schema)
  return {
    readSchedule: input => read({ ...input, kind: 'schedule', scope }, snapshotSchema),
    getSchedule: input => read({ ...input, kind: 'get', scope }, snapshotSchema),
    listSchedules: input => read({ ...input, kind: 'list', scope }, ScheduleListPageSchema),
    readRevisions: input =>
      read({ ...input, kind: 'revisions', scope }, ScheduleRevisionsPageSchema),
    readSubscribed: input =>
      read({ ...input, kind: 'subscribed', scope }, z.array(ScheduleViewSchema)),
  }
}

/** The schedules of an owner, not ended, whose new session selects the DRB: what DRB's port «intending» asks. */
export function intendingReader(
  storage: SqlStorage,
  scope: StorageScope,
  transactionDomain: string,
): (owner: ScheduleOwner, drb: string) => Promise<ReadResult<readonly ScheduleId[]>> {
  return (owner, drb) =>
    readRepository(
      storage,
      transactionDomain,
      { kind: 'intending', scope, owner, drb } as RepositoryRequest,
      z.array(ScheduleIdSchema),
    )
}
