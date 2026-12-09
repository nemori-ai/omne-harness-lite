import { z } from 'zod'
import {
  GovernanceContributionCommandSchema,
  GovernanceDefinitionBundleSchema,
  GovernanceWithdrawalCommandSchema,
  GovernanceAdoptionCommandSchema,
  GovernanceOperationRefSchema,
  GovernanceIdSchema,
  GovernanceDigestSchema,
  GovernanceScopeSchema,
} from '@omne-harness/governance-contract'

const withdrawal = z.strictObject({
  owner: z.literal('withdraw'),
  command: GovernanceWithdrawalCommandSchema,
})
const adoption = z.strictObject({
  owner: z.literal('adopt'),
  command: GovernanceAdoptionCommandSchema,
})
export const requestSchema = z.discriminatedUnion('owner', [
  z.strictObject({ owner: z.literal('contribute'), command: GovernanceContributionCommandSchema }),
  withdrawal,
  adoption,
])
export type GovernanceRequest = z.infer<typeof requestSchema>
/** What builds before `governance-relations-2` stored: one declaration. Read as it is, never written. */
const singleContributionSchema = GovernanceContributionCommandSchema.omit({
  declarations: true,
}).extend({ declaration: GovernanceDefinitionBundleSchema })
export const storedRequestSchema = z.discriminatedUnion('owner', [
  z.strictObject({
    owner: z.literal('contribute'),
    command: z.union([GovernanceContributionCommandSchema, singleContributionSchema]),
  }),
  withdrawal,
  adoption,
])
export type StoredRequest = z.infer<typeof storedRequestSchema>
export type StoredContribution = Extract<StoredRequest, { owner: 'contribute' }>['command']
export const publicBindingSchema = z.strictObject({
  ref: GovernanceOperationRefSchema,
  requestDigest: GovernanceDigestSchema,
})
export type PublicOperationBinding = z.infer<typeof publicBindingSchema>
export const bindingSchema = z.strictObject({
  ref: GovernanceOperationRefSchema,
  requestDigest: GovernanceDigestSchema,
})
export type OperationBinding = z.infer<typeof bindingSchema>
export const acceptSchema = z.strictObject({
  principalRef: GovernanceIdSchema,
  epoch: GovernanceIdSchema,
  transactionDomain: GovernanceIdSchema,
  request: requestSchema,
})
export type AcceptOperation = z.infer<typeof acceptSchema>
export const bootstrapSchema = z.strictObject({
  scope: GovernanceScopeSchema,
  epoch: GovernanceIdSchema,
  previousEpoch: GovernanceIdSchema.nullable(),
})
export type Bootstrap = z.infer<typeof bootstrapSchema>
export const executionSchema = z.strictObject({
  combinationVersion: GovernanceIdSchema,
  manifestDigest: GovernanceDigestSchema,
  authority: z.json(),
})
export type Execution = z.infer<typeof executionSchema>
export const businessRequestSchema = z.strictObject({
  binding: bindingSchema,
  execution: executionSchema,
})
export type BusinessRequest = z.infer<typeof businessRequestSchema>
export const recordSchema = z.strictObject({
  request: storedRequestSchema,
  requestDigest: GovernanceDigestSchema,
  epoch: GovernanceIdSchema,
  sqlIdentity: z.strictObject({
    scope: z.strictObject({ kind: z.literal('tenant'), tenant: z.string() }),
    transactionDomain: GovernanceIdSchema,
    operation: GovernanceIdSchema,
    protocolVersion: z.literal('2'),
    operationKey: GovernanceDigestSchema,
  }),
  state: z.enum(['accepted', 'submitted', 'committed', 'aborted']),
  execution: executionSchema.nullable(),
  result: z.json().nullable(),
})
export const acceptanceReceiptSchema = z.strictObject({
  kind: z.literal('acceptance'),
  input: acceptSchema,
  outcome: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('found'), record: recordSchema }),
    z.strictObject({ kind: z.literal('conflict'), reason: z.enum(['operation', 'basis']) }),
    z.strictObject({ kind: z.literal('limited'), resource: z.string() }),
  ]),
})
export type OperationRecord = z.infer<typeof recordSchema>
export function requestRef<T extends StoredRequest>(
  principalRef: string,
  request: T,
): {
  scope: z.infer<typeof GovernanceScopeSchema>
  owner: T['owner']
  principalRef: string
  operationId: string
} {
  return {
    scope:
      request.owner === 'withdraw' ? request.command.contribution.scope : request.command.scope,
    owner: request.owner,
    principalRef,
    operationId: request.command.operationId,
  }
}
