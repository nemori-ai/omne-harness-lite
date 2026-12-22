import { z } from 'zod'
import { SettingsTargetSchema } from '@omne-harness/settings'
import type { DomainRef, FactCommandV2 } from '@omne-harness/sql-contract'
import type { ParticipantPort } from '@omne-harness/sql-contract/worker'
import { operationBindingSchema } from './schema.ts'
import type { StandaloneMutation, StandaloneProvisionManyCommand } from './standalone-schema.ts'
import { digest, equal, json } from './encoding.ts'
import { SOURCE_RETENTION_OWNER, SOURCE_SNAPSHOT_PARTICIPANT } from './source-retention-schema.ts'

export const SOURCE_WRITE_FACT = {
  key: 'settings.source-write-open',
  protocol: 'settings-source-write/1',
}
export const sourceWriteBindingSchema = z.strictObject({
  kind: z.literal('target'),
  operation: operationBindingSchema.extend({ subject: SettingsTargetSchema }),
})
export const sourceWriteObservationSchema = z.strictObject({
  kind: z.literal('write'),
  binding: sourceWriteBindingSchema,
})
const sourceWriteOpenSchema = z.strictObject({
  kind: z.literal('open'),
  binding: sourceWriteBindingSchema,
})
export const sourceWriteManyObservationSchema = z.strictObject({
  kind: z.literal('writeMany'),
  bindings: z.array(sourceWriteBindingSchema).min(1).max(128),
})
const sourceWriteManyOpenSchema = z.strictObject({
  kind: z.literal('openMany'),
  bindings: z.array(sourceWriteBindingSchema).min(1).max(128),
})
export type SourceWriteBinding = z.infer<typeof sourceWriteBindingSchema>
export function sourceWriteCommands(binding: SourceWriteBinding): FactCommandV2[] {
  const facts = { kind: 'write', binding: json(binding) }
  return [
    { participant: SOURCE_SNAPSHOT_PARTICIPANT, facts },
    { participant: SOURCE_RETENTION_OWNER, facts },
  ]
}
export function sourceTargetWriteBinding(
  domain: DomainRef,
  command: StandaloneMutation,
): SourceWriteBinding {
  return {
    kind: 'target',
    operation: {
      domain,
      principalRef: 'capability/settings.targets',
      subject: command.kind === 'provision' ? command.record.target : command.target,
      operationId: command.operationId,
      commandDigest: digest(command),
    },
  }
}
export function sourceWriteIsOpen(port: ParticipantPort, binding: SourceWriteBinding) {
  const fact = sourceWriteOpenSchema.safeParse(port.requireFact(SOURCE_WRITE_FACT))
  return fact.success && equal(fact.data.binding, binding)
}
export function sourceWriteManyCommands(bindings: readonly SourceWriteBinding[]): FactCommandV2[] {
  const facts = { kind: 'writeMany', bindings: json(bindings) }
  return [
    { participant: SOURCE_SNAPSHOT_PARTICIPANT, facts },
    { participant: SOURCE_RETENTION_OWNER, facts },
  ]
}
export function sourceWriteManyIsOpen(port: ParticipantPort, binding: SourceWriteBinding) {
  const fact = sourceWriteManyOpenSchema.safeParse(port.requireFact(SOURCE_WRITE_FACT))
  return fact.success && fact.data.bindings.some(item => equal(item, binding))
}
export function sourceTargetProvisionManyBindings(
  domain: DomainRef,
  command: StandaloneProvisionManyCommand,
): SourceWriteBinding[] {
  return command.items.map(item => ({
    kind: 'target' as const,
    operation: {
      domain,
      principalRef: 'capability/settings.targets',
      subject: item.record.target,
      operationId: command.operationId,
      commandDigest: digest(item),
    },
  }))
}
