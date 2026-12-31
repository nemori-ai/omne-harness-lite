import { z } from 'zod'
import {
  ScheduleRefSchema as ref,
  ScheduleIdSchema,
  ScheduleOwnerSchema,
  ScheduleInstantSchema,
  ScheduleRevisionSchema,
  ScheduleOperationRefSchema,
  ScheduleCallContextSchema,
} from './values.ts'
import { ScheduleDefinitionSchema } from './definition.ts'
import { ScheduleCandidateSchema } from './candidates.ts'
import { ScheduleSubscriptionSchema } from './features.ts'
import type { SchedulePurpose } from './work.ts'
export const ScheduleAuthorSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('human'), actorRef: ref }),
  z.strictObject({
    kind: z.literal('agent'),
    actorRef: ref,
    originatingSessionRef: ref,
    originatingCallRef: ref,
  }),
  z.strictObject({ kind: z.literal('system'), principalRef: ref }),
])
export const ScheduleAuthorityEvidenceSchema = z.strictObject({
  authorityRef: ref,
  subjectRef: ref,
  version: ref,
  disposition: z.enum(['allowed', 'denied', 'unavailable', 'terminallyInvalidated']),
  observedAt: ScheduleInstantSchema,
  reasonCode: ref,
})
export const ScheduleControlSchema = z.enum([
  'draft',
  'active',
  'paused',
  'stopped',
  'exhausted',
  'discarded',
  'superseded',
])
export const ScheduleStandingKindSchema = z.enum(['ready', 'blocked', 'terminallyInvalidated'])
const standing = {
  generation: z.int().nonnegative(),
  authorityEvidence: z.array(ScheduleAuthorityEvidenceSchema),
  since: ScheduleInstantSchema,
  observedAt: ScheduleInstantSchema,
}
export const ScheduleStandingSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...standing, kind: z.literal('ready'), reasons: z.array(ref).length(0) }),
  z.strictObject({
    ...standing,
    kind: z.enum(['blocked', 'terminallyInvalidated']),
    reasons: z.array(ref).min(1),
  }),
])
/** The owner's word that a schedule an agent made may archive: who, when, and the target it is of. */
export const ScheduleArchiveConfirmationSchema = z.strictObject({
  by: ref,
  at: ScheduleInstantSchema,
  targetRef: ref,
})
export const ScheduleViewSchema = z.strictObject({
  scheduleId: ScheduleIdSchema,
  owner: ScheduleOwnerSchema,
  author: ScheduleAuthorSchema,
  createdBy: ref,
  createdAt: ScheduleInstantSchema,
  definition: ScheduleDefinitionSchema,
  revision: ScheduleRevisionSchema,
  definitionRevision: ScheduleRevisionSchema,
  stateRevision: ScheduleRevisionSchema,
  timeRuleRevision: ScheduleRevisionSchema,
  control: ScheduleControlSchema,
  standing: ScheduleStandingSchema,
  nextOccurrence: ScheduleCandidateSchema.nullable(),
  predecessorId: ScheduleIdSchema.nullable(),
  successorId: ScheduleIdSchema.nullable(),
  promotedBy: ref.nullable(),
  promotedAt: ScheduleInstantSchema.nullable(),
  discardedBy: ref.nullable(),
  discardedAt: ScheduleInstantSchema.nullable(),
  sourceScheduleKey: ref.nullable(),
  subscription: ScheduleSubscriptionSchema.nullable().default(null),
  archiveConfirmation: ScheduleArchiveConfirmationSchema.nullable().default(null),
  eligibleConsumed: z.int().nonnegative(),
  acceptedJobCount: z.int().nonnegative(),
  observedAt: ScheduleInstantSchema,
})
export const ScheduleRevisionViewSchema = z.strictObject({
  scheduleId: ScheduleIdSchema,
  revision: ScheduleRevisionSchema,
  stateRevision: ScheduleRevisionSchema,
  definitionRevision: ScheduleRevisionSchema,
  actor: ScheduleCallContextSchema.unwrap().shape.actor,
  action: z.enum([
    'create',
    'update',
    'reviseDraft',
    'pause',
    'resume',
    'stop',
    'promote',
    'discard',
    'replace',
    'confirmArchive',
    'withdrawArchiveConfirmation',
  ]),
  occurredAt: ScheduleInstantSchema,
  reason: z.string().nullable(),
  beforeDefinitionRef: ref.nullable(),
  afterDefinitionRef: ref,
  operationRef: ScheduleOperationRefSchema,
})
export type ScheduleView = z.infer<typeof ScheduleViewSchema>
export type ScheduleArchiveConfirmation = z.infer<typeof ScheduleArchiveConfirmationSchema>
export type ScheduleRevisionView = z.infer<typeof ScheduleRevisionViewSchema>
export type ScheduleAuthorityEvidence = z.infer<typeof ScheduleAuthorityEvidenceSchema>
export type ScheduleAuthor = z.infer<typeof ScheduleAuthorSchema>
export type ScheduleStanding = z.infer<typeof ScheduleStandingSchema>
export type ScheduleControl = z.infer<typeof ScheduleControlSchema>

/** Who an author is, without the call it created in: an agent in one session is one author. */
export function scheduleAuthorIdentity(author: ScheduleAuthor) {
  if (author.kind !== 'agent') return author
  const { kind, actorRef, originatingSessionRef } = author
  return { kind, actorRef, originatingSessionRef }
}

/** A session made anew for each period is no place a person knows; where it returns to, or was arranged in, is. */
export function sessionBehind(
  purpose: SchedulePurpose,
  author: ScheduleAuthor | null,
): string | null {
  const work = purpose.kind === 'execution' ? purpose.work : null
  if (work?.kind === 'agent') {
    if (work.session.mode === 'existing') return work.session.sessionRef
    if (work.returnTo !== null) return work.returnTo.targetRef
  }
  return author?.kind === 'agent' ? author.originatingSessionRef : null
}
