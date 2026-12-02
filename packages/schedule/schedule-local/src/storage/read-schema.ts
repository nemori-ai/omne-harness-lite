import { z } from 'zod'
import {
  ScheduleIdSchema,
  ScheduleListRequestSchema,
  ScheduleOperationRefSchema,
  ScheduleOwnerSchema,
  ScheduleRevisionsRequestSchema,
} from '@omne-harness/schedule-contract'
import { readAccessSchema, recoveryScopeSchema, storageScopeSchema } from './schema.ts'
import { jobRequestSchema, pendingRequestSchema } from './dispatch-schema.ts'
import { historyRequestSchemas } from './history-read.ts'
export const readRequestSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('schedule'),
    scope: storageScopeSchema,
    owner: ScheduleOwnerSchema,
    scheduleId: ScheduleIdSchema,
  }),
  z.strictObject({
    kind: z.literal('get'),
    scope: storageScopeSchema,
    access: readAccessSchema,
    scheduleId: ScheduleIdSchema,
  }),
  z.strictObject({
    kind: z.literal('list'),
    scope: storageScopeSchema,
    access: readAccessSchema,
    request: ScheduleListRequestSchema,
  }),
  z.strictObject({
    kind: z.literal('revisions'),
    scope: storageScopeSchema,
    access: readAccessSchema,
    request: ScheduleRevisionsRequestSchema,
  }),
  z.strictObject({
    kind: z.literal('subscribed'),
    scope: storageScopeSchema,
    owner: ScheduleOwnerSchema,
    feature: z.string().min(1),
  }),
  z.strictObject({
    kind: z.literal('intending'),
    scope: storageScopeSchema,
    owner: ScheduleOwnerSchema,
    drb: z.string().min(1),
  }),
  z.strictObject({
    kind: z.literal('operation'),
    scope: storageScopeSchema,
    recovery: recoveryScopeSchema,
    operationRef: ScheduleOperationRefSchema,
  }),
  pendingRequestSchema,
  jobRequestSchema,
  ...historyRequestSchemas,
])
export type RepositoryRequest = z.infer<typeof readRequestSchema>
export type PageRequest = Extract<RepositoryRequest, { kind: 'list' | 'revisions' }>
