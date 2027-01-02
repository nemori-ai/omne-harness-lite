import { isIndependentTargetInDomain } from './standalone-records.ts'
import {
  sourceWriteIsOpen,
  sourceWriteManyIsOpen,
  sourceTargetProvisionManyBindings,
  sourceTargetWriteBinding,
} from './source-write.ts'
import { readStandaloneSettingsRecord as row } from './standalone-records.ts'
import {
  defineSettings,
  settingsIdentity,
  type SettingDefinitions,
  type SettingsDefinitionRef,
  type SettingsTarget,
} from '@omne-harness/settings'
import type { ParticipantModule, ParticipantPort } from '@omne-harness/sql-contract/worker'
import { canonical, digest, equal, stateKey, withinBudget } from './encoding.ts'
import { domainSchema } from './schema.ts'
import {
  StandaloneMutationSchema,
  StandaloneProvisionManySchema,
  STANDALONE_PARTICIPANT,
  STANDALONE_PROTOCOL,
  type StandaloneMutation,
} from './standalone-schema.ts'
const fail = (reason: string) => ({
  kind: 'conflict' as const,
  basis: { kind: 'rejected', reason },
})
function adoptDefinition(
  port: ParticipantPort,
  record: Extract<
    ReturnType<typeof StandaloneMutationSchema.parse>,
    { kind: 'provision' }
  >['record'],
  /** Whether a version that is known already may come back worded otherwise. */
  reworded: (definition: SettingDefinitions) => boolean = () => false,
) {
  const defined = defineSettings(record.definition)
  if (defined.kind !== 'defined') return fail('invalid_input')
  if (record.grants.some(g => !record.sources.some(source => source.sourceId === g.sourceId)))
    return fail('invalid_input')
  const definition = defined.definition
  const definitionRef = {
    providerId: definition.providerId,
    definitionId: definition.definitionId,
    version: definition.version,
    digest: digest(definition),
  }
  const definitionKey = canonical([
    definition.providerId,
    definition.definitionId,
    definition.version,
  ])
  const existing = port.execute(
    'SELECT digest FROM st_definitions WHERE definition_key = ? LIMIT 1',
    [definitionKey],
  ).rows[0]?.[0]
  if (existing !== undefined && existing !== definitionRef.digest && !reworded(definition))
    return fail('definition_changed')
  port.execute(
    'INSERT INTO st_definitions (definition_key, digest) VALUES (?, ?) ON CONFLICT(definition_key) DO UPDATE SET digest = excluded.digest',
    [definitionKey, definitionRef.digest],
  )
  return { definition, definitionRef }
}
function rewordedFrom(previous: ReturnType<typeof row>) {
  return (definition: SettingDefinitions): boolean => {
    const held = previous?.projection.definition
    return (
      held?.version !== definition.version ||
      equal(settingsIdentity(held), settingsIdentity(definition))
    )
  }
}
function nextOwnerRevision(
  previous: ReturnType<typeof row>,
  expectedRevision: number | null,
  kind: StandaloneMutation['kind'],
) {
  if (previous?.projection.ownerRevision !== (expectedRevision ?? undefined))
    return fail('revision_conflict')
  if (previous?.retired) return fail('forbidden')
  if ((previous?.withdrawn === true) !== (kind === 'restore')) {
    if (kind === 'withdraw' || kind === 'restore') return fail('invalid_input')
    return fail('forbidden')
  }
  if ((previous?.projection.ownerRevision ?? 0) >= Number.MAX_SAFE_INTEGER - 1)
    return fail('limit_exceeded')
  const revision = (previous?.projection.ownerRevision ?? 0) + 1
  return { kind: 'revision' as const, revision }
}
function definitionBefore(previous: ReturnType<typeof row>, next: SettingsDefinitionRef) {
  if (previous === null) return undefined
  const { definition, definitionRef } = previous.projection
  return equal(definitionRef, next) ? previous.before : definition
}
function mutate(facts: Readonly<Record<string, unknown>>, port: ParticipantPort) {
  const domain = domainSchema.parse(facts['domain'])
  const command = StandaloneMutationSchema.parse(facts['command'])
  if (!sourceWriteIsOpen(port, sourceTargetWriteBinding(domain, command))) return fail('forbidden')
  const target = command.kind === 'provision' ? command.record.target : command.target
  if (!isIndependentTargetInDomain(domain, target)) return fail('forbidden')
  const key = stateKey(domain.scope, target)
  const previous = row(port, key)
  const nextRevision = nextOwnerRevision(previous, command.expectedRevision, command.kind)
  if (nextRevision.kind === 'conflict') return nextRevision
  const revision = nextRevision.revision
  let next
  if (command.kind !== 'provision') {
    if (!previous) return fail('forbidden')
    const { withdrawn: _withdrawn, ...held } = previous
    next = {
      ...held,
      retired: command.kind === 'retire',
      ...(command.kind === 'withdraw' ? { withdrawn: true as const } : {}),
      projection: { ...previous.projection, ownerRevision: revision },
    }
  } else {
    const record = command.record
    const adopted = adoptDefinition(port, record)
    if ('kind' in adopted) return adopted
    const { definition, definitionRef } = adopted
    const before = definitionBefore(previous, definitionRef)
    next = {
      retired: false,
      ...(before === undefined ? {} : { before }),
      projection: {
        target,
        definition,
        definitionRef,
        sourceLayout: record.sources,
        publicationRef: record.publicationRef,
        grants: record.grants,
        ownerRevision: revision,
      },
    }
  }
  port.execute(
    'INSERT INTO st_targets (target_key, scope_ref, retired, record) VALUES (?, ?, ?, ?) ON CONFLICT(target_key) DO UPDATE SET retired=excluded.retired, record=excluded.record',
    [key, target.scopeRef, next.retired || next.withdrawn === true ? 1 : 0, canonical(next)],
  )
  return { kind: 'participated' as const, response: { kind: 'changed', revision } }
}
function provisionMany(facts: Readonly<Record<string, unknown>>, port: ParticipantPort) {
  const domain = domainSchema.parse(facts['domain'])
  const command = StandaloneProvisionManySchema.parse(facts['command'])
  const bindings = sourceTargetProvisionManyBindings(domain, command)
  for (const binding of bindings)
    if (!sourceWriteManyIsOpen(port, binding)) return fail('forbidden')
  const outcomes: {
    target: SettingsTarget
    status: 'ready' | 'inactive'
    revision: number
    changed: boolean
  }[] = []
  for (const item of command.items) {
    const record = item.record
    const target = record.target
    if (!isIndependentTargetInDomain(domain, target)) return fail('forbidden')
    const key = stateKey(domain.scope, target)
    const previous = row(port, key)
    if (previous?.retired) {
      const revision = previous.projection.ownerRevision
      outcomes.push({ target, status: 'inactive', revision, changed: false })
      continue
    }
    if (previous !== null && !equal(previous.projection.sourceLayout, record.sources))
      return fail('basis_changed')
    if (
      previous !== null &&
      (previous.projection.definition.providerId !== record.definition.providerId ||
        previous.projection.definition.definitionId !== record.definition.definitionId)
    )
      return fail('definition_changed')
    const adopted = adoptDefinition(
      port,
      record,
      item.versionOfMeaning === true ? rewordedFrom(previous) : undefined,
    )
    if ('kind' in adopted) return adopted
    const { definition, definitionRef } = adopted
    if (
      item.allowUpdate === false &&
      previous !== null &&
      !equal(previous.projection.definitionRef, definitionRef)
    )
      return fail('definition_changed')
    const sameRecord =
      previous !== null &&
      equal(previous.projection.definitionRef, definitionRef) &&
      equal(previous.projection.publicationRef, record.publicationRef)
    if (previous !== null && previous.withdrawn !== true && sameRecord) {
      outcomes.push({
        target,
        status: 'ready',
        revision: previous.projection.ownerRevision,
        changed: false,
      })
      continue
    }
    let base = previous?.projection.ownerRevision ?? 0
    if (previous?.withdrawn === true) {
      if (base >= Number.MAX_SAFE_INTEGER - 1) return fail('limit_exceeded')
      base += 1
      if (sameRecord) {
        const { withdrawn: _withdrawn, ...held } = previous
        const restored = {
          ...held,
          retired: false,
          projection: { ...previous.projection, ownerRevision: base },
        }
        port.execute(
          'INSERT INTO st_targets (target_key, scope_ref, retired, record) VALUES (?, ?, ?, ?) ON CONFLICT(target_key) DO UPDATE SET retired=excluded.retired, record=excluded.record',
          [key, target.scopeRef, 0, canonical(restored)],
        )
        outcomes.push({ target, status: 'ready', revision: base, changed: true })
        continue
      }
    }
    if (base >= Number.MAX_SAFE_INTEGER - 1) return fail('limit_exceeded')
    const revision = base + 1
    const before = definitionBefore(previous, definitionRef)
    const next = {
      retired: false,
      ...(before === undefined ? {} : { before }),
      projection: {
        target,
        definition,
        definitionRef,
        sourceLayout: record.sources,
        publicationRef: record.publicationRef,
        grants: previous === null ? record.grants : previous.projection.grants,
        ownerRevision: revision,
      },
    }
    port.execute(
      'INSERT INTO st_targets (target_key, scope_ref, retired, record) VALUES (?, ?, ?, ?) ON CONFLICT(target_key) DO UPDATE SET retired=excluded.retired, record=excluded.record',
      [key, target.scopeRef, 0, canonical(next)],
    )
    outcomes.push({ target, status: 'ready', revision, changed: true })
  }
  return { kind: 'participated' as const, response: { kind: 'changed', items: outcomes } }
}
export default {
  participant: STANDALONE_PARTICIPANT,
  protocol: STANDALONE_PROTOCOL,
  execute(facts, port) {
    if (!withinBudget(facts)) return fail('limit_exceeded')
    try {
      if (facts['kind'] === 'mutate') return mutate(facts, port)
      if (facts['kind'] === 'provisionMany') return provisionMany(facts, port)
      return fail('invalid_input')
    } catch {
      return { kind: 'failed', diagnostic: 'settings_target_invalid_data' }
    }
  },
} satisfies ParticipantModule
