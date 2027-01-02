import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  standingPrincipalRef,
  type ActingForTenantPrincipal,
  type PrincipalVerifier,
  type StandingReservations,
  type Qualification,
} from '@omne-harness/identity'
import type { FactCommandV2, CommitResultV2 } from '@omne-harness/sql-contract'
import type {
  SettingsBasis,
  SettingsFailure,
  SettingsReadPort,
  SettingsRegistrySnapshot,
  SettingsTarget,
  SettingsViewRequest,
} from '@omne-harness/settings'
import {
  SettingDefinitionsSchema,
  SettingsDefinitionRefSchema,
  SettingsStateSchema,
  SettingsTargetSchema,
  SettingsReferenceSchema,
} from '@omne-harness/settings'
import { digest, equal, json, withinBudget } from './encoding.ts'
import {
  captureIdentity,
  captureRequest,
  recoverCaptures,
  releaseCapture,
} from './catalog-cleanup.ts'
import { failureSchema } from './schema.ts'
import {
  SnapshotInputSchema,
  snapshotOperation,
  SNAPSHOT_PARTICIPANT,
  type SnapshotInput,
} from './snapshot-schema.ts'
import { CATALOG_TERMINAL } from './catalog-terminal-schema.ts'
import { refusedWrite } from './storage-answers.ts'
import type { SettingsSqlTerminalOptions } from './terminal-schema.ts'
import type { SettingsSqlAccessGrant, SettingsSqlAccessRequest } from './types.ts'
import {
  SettingsPageSchema,
  SettingsProjectionBindingSchema,
  SettingsTargetProjectionSchema,
  type SettingsProjectionBinding,
} from './projection.ts'
export type SettingsProjectionCommands = (
  binding: SettingsProjectionBinding,
) => readonly FactCommandV2[]
export interface SettingsSelectionSource {
  resolve(
    principal: ActingForTenantPrincipal,
    selectionRef: string,
  ): Promise<
    | Readonly<{ deploymentRef: string; targets: SettingsViewRequest['targets']; revision: string }>
    | SettingsFailure
  >
}
export type SettingsCatalogOptions = SettingsSqlTerminalOptions &
  Readonly<{
    deploymentRef: string
    destination: string
    verifier: PrincipalVerifier
    reservations: StandingReservations
    required: readonly Qualification[]
    registry: Readonly<{ snapshot(): SettingsRegistrySnapshot }>
    /** Asset targets whose definition only a registered provider supplies; the others carry it. */
    registryTargets?: () => readonly SettingsTarget[]
    project: SettingsProjectionCommands
    selection?: SettingsSelectionSource
    clock: Readonly<{ now(): number }>
    cursorLifetimeMs: number
    warn?: (message: string) => void
  }>
const capturedView = {
  target: SettingsTargetSchema,
  asset: SettingsTargetProjectionSchema.shape.asset,
  enabled: z.boolean(),
  definition: SettingDefinitionsSchema,
  definitionRef: SettingsDefinitionRefSchema,
  sources: SettingsTargetProjectionSchema.shape.sources,
  grants: SettingsTargetProjectionSchema.shape.grants,
}
const BasisSchema = z.strictObject({
  scopeKey: SettingsReferenceSchema,
  revision: SettingsReferenceSchema,
  views: z
    .array(
      z.union([
        z.strictObject({ ...capturedView, state: SettingsStateSchema }),
        z.strictObject({
          ...capturedView,
          unsettled: z.strictObject({
            reason: z.enum(['definition_changed', 'basis_changed', 'incompatible']),
            stored: SettingsStateSchema,
          }),
        }),
      ]),
    )
    .max(128),
  completeness: z.enum(['complete', 'partial']),
  unavailableProviders: z.array(z.string()).max(128),
  page: SettingsPageSchema.exactOptional(),
})
function definitionRefOf(definition: SettingsRegistrySnapshot['definitions'][number]) {
  const { providerId, definitionId, version } = definition
  return { providerId, definitionId, version, digest: digest(definition) }
}
type Captured =
  | { kind: 'captured'; basis: SettingsBasis }
  | { kind: 'authority'; targets: SettingsViewRequest['targets']; principalRef: string }
  | SettingsFailure
const fail = (reason: SettingsFailure['reason']): SettingsFailure => ({
  kind: 'rejected',
  reason,
})
function response(result: CommitResultV2, capture: SnapshotInput): Captured {
  if (result.kind === 'rejected_before_accept') return refusedWrite(result)
  if (result.kind === 'committed') {
    const entry = result.responses.find(r => r.participant === SNAPSHOT_PARTICIPANT)?.reply.response
    if (capture.purpose === 'authority') {
      const parsed = z
        .object({ operation: z.unknown(), authority: z.array(SettingsTargetSchema).max(128) })
        .safeParse(entry)
      return parsed.success && equal(parsed.data.operation, snapshotOperation(capture))
        ? {
            kind: 'authority',
            targets: parsed.data.authority,
            principalRef: capture.binding.principalRef,
          }
        : fail('unavailable')
    }
    const parsed = z.object({ operation: z.unknown(), basis: BasisSchema }).safeParse(entry)
    return parsed.success && equal(parsed.data.operation, snapshotOperation(capture))
      ? { kind: 'captured', basis: parsed.data.basis }
      : fail('unavailable')
  }
  if (result.kind === 'rolled_back') {
    const last = result.responses.at(-1)?.reply
    if (last?.kind === 'conflict') {
      const parsed = failureSchema.safeParse(last.basis)
      if (parsed.success) return parsed.data
      const projection = z
        .strictObject({ binding: SettingsProjectionBindingSchema, failure: failureSchema })
        .safeParse(last.basis)
      if (projection.success && equal(projection.data.binding, capture.binding))
        return projection.data.failure
    }
  }
  return fail('unavailable')
}
export function createSettingsCatalog(
  input: SettingsCatalogOptions,
): SettingsReadPort<ActingForTenantPrincipal> & {
  access: {
    authorize(
      principal: ActingForTenantPrincipal,
      request: Pick<SettingsSqlAccessRequest, 'scope' | 'target'>,
    ): Promise<SettingsSqlAccessGrant | SettingsFailure>
  }
  close(): Promise<void>
} {
  if (!Number.isSafeInteger(input.cursorLifetimeMs) || input.cursorLifetimeMs < 1)
    throw new TypeError('Positive cursor lifetime required')
  const options = { ...input, required: [...input.required] },
    incarnation = randomUUID()
  const active = new Set<Promise<Captured>>()
  let closing: Promise<void> | undefined
  let recovered: Promise<void> | undefined
  let observedTime = 0
  async function selection(
    principal: ActingForTenantPrincipal,
    request: SettingsViewRequest,
  ): Promise<string | null | SettingsFailure> {
    if (request.mode === 'management') return null
    if (!request.selectionRef || !request.targets.length) return fail('invalid_input')
    if (!options.selection) return fail('unsupported')
    const selected = await options.selection.resolve(principal, request.selectionRef)
    if ('kind' in selected) return selected
    if (
      selected.deploymentRef !== request.deploymentRef ||
      !equal(selected.targets, request.targets)
    )
      return fail('forbidden')
    return digest(selected)
  }
  async function prepareCapture(
    principal: ActingForTenantPrincipal,
    request: SettingsViewRequest,
    purpose: 'values' | 'authority',
  ) {
    const verified = await options.verifier.verify(principal)
    if (verified.kind === 'unavailable') return fail('unavailable')
    if (verified.kind !== 'verified' || verified.principal.kind !== 'acting-for-tenant')
      return fail('forbidden')
    const tenant = tenantCodec.encode(verified.principal.tenant)
    if (
      !tenant.ok ||
      options.domain.scope.kind !== 'tenant' ||
      options.domain.scope.tenant !== tenant.value ||
      request.deploymentRef !== options.deploymentRef ||
      request.targets.some(t => t.scopeRef !== tenant.value)
    )
      return fail('forbidden')
    const selected = await selection(verified.principal, request)
    if (selected && typeof selected !== 'string') return selected
    const clockTime = options.clock.now()
    if (!Number.isSafeInteger(clockTime) || clockTime < 0) return fail('unavailable')
    const now = (observedTime = Math.max(observedTime, clockTime))
    const before = options.registry.snapshot()
    const capture = SnapshotInputSchema.parse({
      purpose,
      binding: {
        domain: options.domain,
        principalRef: standingPrincipalRef(verified.principal),
        captureId: randomUUID(),
        request,
      },
      availability: before.definitions.map(definitionRefOf),
      registryTargets: options.registryTargets?.() ?? [],
      incarnation,
      registryRevision: before.revision,
      expiryEpoch: Math.floor(now / options.cursorLifetimeMs),
      selectionDigest: selected,
    })
    return { capture, before, principal: verified.principal }
  }
  async function captureView(
    principal: ActingForTenantPrincipal,
    request: SettingsViewRequest,
    purpose: 'values' | 'authority',
  ): Promise<Captured> {
    await (recovered ??= recoverCaptures(options, options.deploymentRef))
    const prepared = await prepareCapture(principal, request, purpose)
    if ('kind' in prepared) return prepared
    const { capture, before, principal: verifiedPrincipal } = prepared
    const operation = snapshotOperation(capture)
    const held = await options.reservations.reserve({
      principal: verifiedPrincipal,
      ...captureRequest(options, operation),
    })
    if (held.kind !== 'held')
      return fail(
        held.kind === 'denied'
          ? 'forbidden'
          : held.kind === 'blocked'
            ? 'basis_changed'
            : 'unavailable',
      )
    let result: Captured
    try {
      const committed = await options.storage.commit({
        identity: captureIdentity(options, operation),
        combinationVersion: options.combinationVersion,
        manifestDigest: options.manifestDigest,
        commands: [
          {
            participant: CATALOG_TERMINAL.participant,
            facts: { kind: 'consume', binding: json(operation) },
          },
          ...options.project(capture.binding),
          { participant: SNAPSHOT_PARTICIPANT, facts: { input: json(capture) } },
        ],
      })
      result = response(committed, capture)
    } catch {
      result = fail('unavailable')
    }
    const settled = await options.reservations.settle(held.reservation)
    if (settled.kind !== 'terminal' || settled.outcome !== 'committed')
      return result.kind === 'rejected' ? result : fail('basis_changed')
    await releaseCapture(options, operation)
    if (before.revision !== options.registry.snapshot().revision) return fail('basis_changed')
    return result
  }
  function run(
    principal: ActingForTenantPrincipal,
    request: SettingsViewRequest,
    purpose: 'values' | 'authority',
  ): Promise<Captured> {
    if (closing) return Promise.resolve(fail('closing'))
    if (!withinBudget(request)) return Promise.resolve(fail('limit_exceeded'))
    const pending = captureView(principal, structuredClone(request), purpose).catch(() =>
      fail('unavailable'),
    )
    active.add(pending)
    void pending.then(() => active.delete(pending))
    return pending
  }
  return {
    async read(principal, request) {
      const result = await run(principal, request, 'values')
      return result.kind === 'captured'
        ? result.basis
        : result.kind === 'rejected'
          ? result
          : fail('unavailable')
    },
    access: {
      async authorize(principal, request) {
        if (!equal(request.scope, options.domain.scope)) return fail('forbidden')
        const result = await run(
          principal,
          {
            deploymentRef: options.deploymentRef,
            mode: 'management',
            targets: [request.target],
            selectionRef: null,
          },
          'authority',
        )
        if (result.kind === 'rejected') return result
        if (
          result.kind !== 'authority' ||
          !result.targets.some(target => equal(target, request.target))
        )
          return fail('forbidden')
        return {
          kind: 'authorized',
          scope: request.scope,
          target: request.target,
          principalRef: result.principalRef,
        }
      },
    },
    close() {
      return (closing ??= Promise.allSettled(active).then(() => undefined))
    },
  }
}
