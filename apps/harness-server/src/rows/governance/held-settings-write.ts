import { randomUUID } from 'node:crypto'
import { canonicalText } from '@omne-harness/authorization'
import { standingPrincipalRef, type ActingForTenantPrincipal } from '@omne-harness/identity'
import type { SettingDefinitions, SettingsTarget } from '@omne-harness/settings'
import {
  SettingsProjectionBindingSchema,
  SettingsValueProjectionSchema,
  type SettingsProjectionBinding,
} from '@omne-harness/settings-local'
import {
  createIdentityQualifiedSettingsPreparation,
  secretItemsOf,
  type IdentityQualifiedPreparationOptions,
} from '@omne-harness/settings-local/preparation'
import type { DomainRef, SqlStorage } from '@omne-harness/sql-contract'
import {
  HELD_SETTINGS_CONFIGURATION,
  heldSettingsCommands,
  heldSettingsCurrentMaterial,
  heldSettingsCurrentParticipant,
} from './held-settings-current.ts'
import {
  createRebaseBackend,
  observationOf,
  rebaseThrough,
  type Backend,
  type ReleaseSettingsObservation,
  type ReleaseSettingsRebaseDecision,
  type ReleaseSettingsRebaseResult,
} from './settings-rebase.ts'
import type { governanceStorageCombinations } from './storage-combinations.ts'
import type { SettingsCommandKind } from './tenant-settings-current.ts'

type Registration = Readonly<{ combinationVersion: string; manifestDigest: string }>
const reference = (value: Registration): Registration => ({
  combinationVersion: value.combinationVersion,
  manifestDigest: value.manifestDigest,
})
const failure = (reason: 'forbidden' | 'unavailable' | 'unsupported') =>
  ({ kind: 'rejected', reason }) as const

/** A permission item needs the governance declaration that interprets it; a held target has none. */
function governedItem(definition: SettingDefinitions, itemId: string): boolean {
  return definition.items.some(item => item.id === itemId && item.category === 'governance')
}

/** Changes to the asset targets no release governs: the current facts come from the holding. */
export function createHeldSettingsPreparation(options: {
  storage: SqlStorage
  domain: DomainRef
  deploymentRef: string
  identity: IdentityQualifiedPreparationOptions['identity']
  combinations: ReturnType<typeof governanceStorageCombinations>
  writer: ActingForTenantPrincipal
}) {
  const { storage, domain, combinations } = options
  const writerRef = standingPrincipalRef(options.writer)
  const unsupported = async () => failure('unsupported')

  function captureOf(target: SettingsTarget): SettingsProjectionBinding {
    return SettingsProjectionBindingSchema.parse({
      domain,
      principalRef: writerRef,
      captureId: randomUUID(),
      request: {
        deploymentRef: options.deploymentRef,
        mode: 'management',
        targets: [target],
        selectionRef: null,
      },
    })
  }

  async function valuesOf(capture: SettingsProjectionBinding) {
    const result = await storage.commit({
      identity: {
        ...domain,
        operation: 'harness.held-settings-plan',
        protocolVersion: '2',
        operationKey: randomUUID(),
      },
      ...reference(combinations.heldSettingsSnapshot),
      commands: heldSettingsCommands(capture),
    })
    if (result.kind !== 'committed') return undefined
    const values = SettingsValueProjectionSchema.safeParse(
      result.responses.find(value => value.participant === 'settings.value-projection')?.reply
        .response,
    )
    return values.success ? values.data : undefined
  }

  async function currentOf(target: SettingsTarget, commandKind: SettingsCommandKind) {
    const capture = captureOf(target)
    const values = await valuesOf(capture)
    return values === undefined
      ? undefined
      : heldSettingsCurrentMaterial(values, capture, HELD_SETTINGS_CONFIGURATION, commandKind)
  }

  /** What one target holds now: its values, or the ones stored under a declaration it no longer has. */
  async function viewOf(target: SettingsTarget) {
    const values = await valuesOf(captureOf(target))
    return values?.views.length === 1 ? values.views[0] : undefined
  }

  const mine = (principal: ActingForTenantPrincipal) =>
    standingPrincipalRef(principal) === writerRef

  const backend: Omit<Backend, 'standing'> = {
    storage,
    domain,
    destination: HELD_SETTINGS_CONFIGURATION.destination,
    registrations: {
      checkpoint: reference(combinations.tenantSettingsCheckpoint),
      ready: reference(combinations.heldSettingsReady),
      commit: reference(combinations.heldSettingsCommit),
      recovery: reference(combinations.tenantSettingsRecovery),
    },
    async plan(principal, { identity, intent }) {
      const target = identity.operation.target
      if (!mine(principal) || target.kind !== 'asset') return failure('forbidden')
      const material = await currentOf(target, intent.kind)
      if (material === undefined) return failure('unavailable')
      if (intent.kind === 'change' && governedItem(material.definition, intent.command.itemId))
        return failure('unsupported')
      const { basis, standing, sources, definition } = material
      return {
        kind: 'planned',
        purpose: { kind: 'target-change' },
        basis,
        standing,
        sources,
        secretItems: secretItemsOf(definition),
      }
    },
    currentCommands(_principal, { phase, binding }) {
      const capture = captureOf(binding.identity.operation.target)
      return [
        ...heldSettingsCommands(capture),
        {
          participant: heldSettingsCurrentParticipant(phase),
          facts: { request: JSON.parse(JSON.stringify({ binding, capture })) },
        },
      ]
    },
    access: {
      async authorize(principal, request) {
        return mine(principal) &&
          canonicalText(request.scope) === canonicalText(domain.scope) &&
          request.target.kind === 'asset'
          ? {
              kind: 'authorized',
              scope: request.scope,
              target: request.target,
              principalRef: writerRef,
            }
          : failure('forbidden')
      },
    },
    sources: { reserve: unsupported, settle: unsupported },
  }
  const prepared = createIdentityQualifiedSettingsPreparation({
    identity: options.identity,
    required: [],
    backend,
  })
  const maintenance = createRebaseBackend(backend)
  return {
    service: prepared.service,
    control: {
      destination: prepared.control.destination,
      changes: prepared.control.changes,
      async close() {
        await prepared.control.close()
        await maintenance.control.close()
      },
    },
    async observe(target: SettingsTarget): Promise<ReleaseSettingsObservation> {
      return observationOf(await viewOf(target))
    },
    async rebase(
      target: SettingsTarget,
      decide: ReleaseSettingsRebaseDecision,
    ): Promise<ReleaseSettingsRebaseResult> {
      return rebaseThrough(
        maintenance.service,
        options.writer,
        target,
        await viewOf(target),
        decide,
      )
    },
  }
}
