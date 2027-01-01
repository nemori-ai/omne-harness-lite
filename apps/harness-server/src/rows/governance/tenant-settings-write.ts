import { randomUUID } from 'node:crypto'
import { canonicalText } from '@omne-harness/authorization'
import {
  standingPrincipalRef,
  type ActingForTenantPrincipal,
  type PrincipalVerifier,
  type StandingReservations,
  type TenantStandingSource,
} from '@omne-harness/identity'
import {
  evaluateSettings,
  type ChangeSignal,
  type SettingDefinitions,
  type SettingSource,
  type SettingsTarget,
  type TenantSettingsWriter,
} from '@omne-harness/settings'
import {
  createIdentityQualifiedSettingsPreparation,
  secretItemsOf,
} from '@omne-harness/settings-local/preparation'
import { assetsPublicationCommand } from '@omne-harness/assets-local'
import {
  SettingsProjectionBindingSchema,
  SettingsValueProjectionSchema,
  settingsValueProjectionCommand,
  type SettingsValueProjection,
  standaloneSettingsPublicationCommand,
} from '@omne-harness/settings-local'
import type { DomainRef, SqlStorage } from '@omne-harness/sql-contract'
import type { GovernanceScope } from '@omne-harness/governance-contract'
import {
  declarationOfTarget,
  governedDeclarations,
  type PermissionDeclaration,
} from '../../entry/permission-declarations.ts'
import type { ToolRelease } from '../../entry/tool-release.ts'
import { INDEPENDENT_SETTINGS_CONFIGURATION } from './independent-settings.ts'
import { createIndependentSettingsPreparation } from './independent-settings-write.ts'
import { HELD_SETTINGS_CONFIGURATION } from './held-settings-current.ts'
import { createHeldSettingsPreparation } from './held-settings-write.ts'
import type {
  Backend,
  ReleaseSettingsRebaseDecision,
  ReleaseSettingsRebaseResult,
} from './settings-rebase.ts'
import type { UnsettledSettings } from './settings-settling.ts'
import { secretRevisionCommand } from './secret-revision.ts'
import { capturedBy } from './settings-capture.ts'
import { governanceStorageCombinations } from './storage-combinations.ts'
import { GOVERNANCE_PROJECTION_READ } from './storage-materials.ts'
import { NAMED_TARGETS, type GovernedCapture } from './governed-capture.ts'
import { readProjection } from './projection-read.ts'
import {
  TARGET_SNAPSHOT,
  targetSnapshotCommands,
  targetSnapshotSchema,
  type TargetSnapshot,
} from './target-snapshot.ts'
import {
  TENANT_SETTINGS_CONFIGURATION,
  tenantSettingsCurrentMaterial,
  tenantSettingsCurrentParticipant,
} from './tenant-settings-current.ts'

type Principal = ActingForTenantPrincipal
type Registration = Readonly<{ combinationVersion: string; manifestDigest: string }>

export type TenantSettingsWriteOptions = Readonly<{
  scope: GovernanceScope
  domain: DomainRef
  storage: SqlStorage
  materials: Parameters<typeof governanceStorageCombinations>[0]
  identity: Readonly<{
    verifier: PrincipalVerifier
    standing: TenantStandingSource
    reservations: StandingReservations
  }>
  writer: Principal
  capture: GovernedCapture
  release(): ToolRelease | undefined
  declared?(): readonly PermissionDeclaration[]
  epoch(): Promise<string | undefined>
  warn?: ((message: string) => void) | undefined
}>

const reference = (value: Registration): Registration => ({
  combinationVersion: value.combinationVersion,
  manifestDigest: value.manifestDigest,
})
const failure = (reason: 'forbidden' | 'unavailable' | 'unsupported') =>
  ({ kind: 'rejected', reason }) as const

const unsupported = async () => failure('unsupported')

export type SetLayers =
  | Readonly<{ definition: SettingDefinitions; sources: readonly SettingSource[] }>
  | 'unknown'
/** What was set for one target, by item. A default nobody set is not among them. */
export type SetValues = Readonly<Record<string, unknown>> | 'unknown'

type Prepared = ReturnType<typeof createIdentityQualifiedSettingsPreparation>

type Writing = Parameters<TenantSettingsWriter['write']>[0]

async function writeOnce(
  service: Prepared['service'],
  writer: Principal,
  { command, beforeWrite }: Writing,
) {
  const operation = { target: command.target, operationId: command.operationId }
  const known = await service.getOperation(writer, operation)
  if (known.kind === 'not_found' || known.kind === 'pending') {
    const refused = await beforeWrite()
    if (refused !== null) return { kind: 'refused' as const, outcome: refused }
  } else if (known.kind === 'rejected') return known
  const staged = await service.prepareChange(writer, command)
  if (staged.kind !== 'prepared') return staged
  return service.commitChange(writer, {
    requestId: command.requestId,
    preparation: staged.preparation,
  })
}

const PREPARED_AT_MOST = 5

/** Runs one change through a preparation: recall, the caller's last check, prepare, commit. The same command is prepared again where only its basis moved on, as it does with any governance change of the tenant. */
export async function writeThrough(
  service: Prepared['service'],
  writer: Principal,
  input: Writing,
): ReturnType<typeof writeOnce> {
  for (let time = 1; ; time += 1) {
    const answer = await writeOnce(service, writer, input)
    const moved = answer.kind === 'rejected' && answer.reason === 'basis_changed'
    if (!moved || time === PREPARED_AT_MOST) return answer
  }
}

type Shared = Readonly<{
  options: TenantSettingsWriteOptions
  scope: GovernanceScope
  domain: DomainRef
  combinations: ReturnType<typeof governanceStorageCombinations>
  writerRef: string
  entryOf(target: SettingsTarget): PermissionDeclaration | undefined
}>

function snapshotBinding(
  { scope, domain, writerRef }: Shared,
  epoch: string,
  entry: PermissionDeclaration,
  target: SettingsTarget,
) {
  return {
    scope,
    epoch,
    mode: 'management' as const,
    principalRef: writerRef,
    captureId: randomUUID(),
    transactionDomain: domain.transactionDomain,
    definition: entry.governance.declaration.reference,
    target,
  }
}

async function snapshotOf(
  shared: Shared,
  epoch: string,
  entry: PermissionDeclaration,
  target: SettingsTarget,
): Promise<TargetSnapshot | undefined> {
  const receipt = await capturedBy(
    shared.options.storage,
    {
      identity: {
        ...shared.domain,
        operation: 'harness.tenant-settings-plan',
        protocolVersion: '2',
        operationKey: randomUUID(),
      },
      ...reference(shared.combinations.tenantSettingsSnapshot),
      commands: targetSnapshotCommands(snapshotBinding(shared, epoch, entry, target)),
    },
    shared.options.warn,
  )
  if (receipt === undefined) return undefined
  const parsed = targetSnapshotSchema.safeParse(
    receipt.responses.find(value => value.participant === TARGET_SNAPSHOT.participant)?.reply
      .response,
  )
  return parsed.success ? parsed.data : undefined
}

type TargetView = SettingsValueProjection['views'][number]

/** The named targets as they are stored, or every one when none is named, by a read alone: a read of the settings catalog
 * commits five times. `unfit` where one read does not hold them, or one named is gone; `unknown` where the store refused. */
async function viewsOf(
  shared: Shared,
  targets: readonly SettingsTarget[],
): Promise<readonly TargetView[] | 'unfit' | 'unknown'> {
  const handler = shared.options.materials.readHandlers.find(
    item => item.handler === GOVERNANCE_PROJECTION_READ,
  )
  if (handler === undefined) return 'unknown'
  const { scope, domain, writerRef } = shared
  const capture = SettingsProjectionBindingSchema.parse({
    domain,
    principalRef: writerRef,
    captureId: randomUUID(),
    request: {
      deploymentRef: scope.deploymentId,
      mode: 'management',
      targets,
      selectionRef: null,
    },
  })
  const whole = targets.length === 0 ? shared.options.capture() : NAMED_TARGETS
  const read = await readProjection(shared.options.storage, domain, handler, [
    assetsPublicationCommand(capture, whole),
    standaloneSettingsPublicationCommand(capture),
    settingsValueProjectionCommand(capture),
  ])
  if (read.kind === 'unavailable' && read.reason !== null) return 'unknown'
  if (read.kind !== 'completed') return 'unfit'
  const parsed = SettingsValueProjectionSchema.safeParse(read.response)
  return parsed.success ? parsed.data.views : 'unfit'
}

async function viewOf(shared: Shared, target: SettingsTarget): Promise<TargetView | undefined> {
  const views = await viewsOf(shared, [target])
  return Array.isArray(views) && views.length === 1 ? views[0] : undefined
}

async function unsettledOf(
  shared: Shared,
  targets: readonly SettingsTarget[],
): Promise<readonly UnsettledSettings[] | 'unfit' | 'unknown'> {
  const views = await viewsOf(shared, targets)
  if (typeof views === 'string') return views
  return views.flatMap(each => {
    if (each.presence !== 'unavailable' || each.reason !== 'definition_changed') return []
    const { target, asset, definitionRef } = each.view
    const name =
      asset === undefined
        ? `${definitionRef.providerId}/${definitionRef.definitionId}`
        : `${asset.category}:${asset.name}`
    return [{ target, name, stored: each.stored, declared: definitionRef }]
  })
}

/** The last layer that set an item gives it. */
export function setValuesIn(stored: SetLayers): SetValues {
  if (stored === 'unknown') return stored
  const evaluated = evaluateSettings(stored)
  if (evaluated.kind !== 'complete') return 'unknown'
  return Object.fromEntries(
    evaluated.entries.flatMap(({ itemId, source, value }) =>
      source !== 'default' && value.kind === 'value' ? [[itemId, value.value]] : [],
    ),
  )
}

async function layersOf(shared: Shared, target: SettingsTarget): Promise<SetLayers> {
  const read = await viewOf(shared, target)
  if (read === undefined || read.presence === 'unavailable') return 'unknown'
  const { definition, state } = read.view
  return { definition, sources: state.sources }
}

/** Changes to a release tool's targets: its governance declaration and adoption are current facts. */
function createReleaseSettingsPreparation(shared: Shared) {
  const { options, domain, combinations, writerRef, entryOf } = shared
  let planned: string | undefined

  const plan: Backend['plan'] = async (principal, { identity, intent }) => {
    if (standingPrincipalRef(principal) !== writerRef) return failure('forbidden')
    const target = identity.operation.target
    const entry = entryOf(target)
    if (entry === undefined) return failure('forbidden')
    const epoch = await options.epoch()
    if (epoch === undefined) return failure('unavailable')
    const snapshot = await snapshotOf(shared, epoch, entry, target)
    const material =
      snapshot === undefined
        ? undefined
        : tenantSettingsCurrentMaterial(snapshot, TENANT_SETTINGS_CONFIGURATION, intent.kind)
    if (material === undefined) return failure('unavailable')
    planned = epoch
    const { basis, standing, sources, definition } = material
    return {
      kind: 'planned',
      purpose: { kind: 'target-change' },
      basis,
      standing,
      sources,
      secretItems: secretItemsOf(definition),
    }
  }

  const currentCommands: Backend['currentCommands'] = (_principal, { phase, binding }) => {
    const target = binding.identity.operation.target
    const entry = entryOf(target)
    const epoch = planned
    if (entry === undefined || epoch === undefined)
      throw new Error('A tenant Settings write has no current before its plan')
    const snapshot = snapshotBinding(shared, epoch, entry, target)
    return [
      ...targetSnapshotCommands(snapshot),
      {
        participant: tenantSettingsCurrentParticipant(phase),
        facts: { request: JSON.parse(JSON.stringify({ binding, snapshot })) },
      },
    ]
  }

  const backend: Omit<Backend, 'standing'> = {
    storage: options.storage,
    domain,
    destination: TENANT_SETTINGS_CONFIGURATION.destination,
    registrations: {
      checkpoint: reference(combinations.tenantSettingsCheckpoint),
      ready: reference(combinations.tenantSettingsReady),
      commit: reference(combinations.tenantSettingsCommit),
      recovery: reference(combinations.tenantSettingsRecovery),
    },
    plan,
    currentCommands,
    access: {
      async authorize(principal, request) {
        return standingPrincipalRef(principal) === writerRef &&
          canonicalText(request.scope) === canonicalText(domain.scope) &&
          entryOf(request.target) !== undefined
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

  return {
    control: prepared.control,
    async write(input: Parameters<TenantSettingsWriter['write']>[0]) {
      planned = (await options.epoch()) ?? planned
      return writeThrough(prepared.service, options.writer, input)
    },
  }
}

/** One writer, three kinds of target: governed capabilities, the other held assets, independent targets. */
export function createTenantSettingsWrite(options: TenantSettingsWriteOptions) {
  const scope = structuredClone(options.scope)
  const domain = structuredClone(options.domain)
  const combinations = governanceStorageCombinations(options.materials)
  function entryOf(target: SettingsTarget): PermissionDeclaration | undefined {
    if (target.scopeRef !== scope.tenantRef) return undefined
    return declarationOfTarget(
      governedDeclarations(options.release(), options.declared?.() ?? []),
      target,
    )
  }
  const writerRef = standingPrincipalRef(options.writer)
  const shared = { options, scope, domain, combinations, writerRef, entryOf }
  const release = createReleaseSettingsPreparation(shared)
  const independent = createIndependentSettingsPreparation({ ...options, domain, combinations })
  const held = createHeldSettingsPreparation({
    ...options,
    domain,
    combinations,
    deploymentRef: scope.deploymentId,
  })
  const writer: TenantSettingsWriter = {
    async write(input) {
      const target = input.command.target
      if (target.kind === 'independent')
        return writeThrough(independent.service, options.writer, input)
      if (entryOf(target) === undefined) return writeThrough(held.service, options.writer, input)
      return release.write(input)
    },
  }
  const controlOf = (destination: string) =>
    destination === INDEPENDENT_SETTINGS_CONFIGURATION.destination
      ? independent.control
      : destination === HELD_SETTINGS_CONFIGURATION.destination
        ? held.control
        : release.control
  const controls = [release.control, independent.control, held.control]
  const changes: ChangeSignal<SettingsTarget> = {
    subscribe(listener) {
      const leaving = controls.map(control => control.changes.subscribe(listener))
      return () => leaving.forEach(leave => leave())
    },
  }
  async function secretWritten(): Promise<void> {
    await options.storage.commit({
      identity: {
        ...domain,
        operation: 'harness.secret-revision',
        protocolVersion: '2',
        operationKey: randomUUID(),
      },
      ...reference(combinations.secretRevision),
      commands: [secretRevisionCommand(scope.tenantRef)],
    })
  }
  return {
    writer,
    layersOf: (target: SettingsTarget) => layersOf(shared, target),
    changes,
    secretWritten,
    unsettled: (targets: readonly SettingsTarget[]) => unsettledOf(shared, targets),
    rebase: async (
      target: SettingsTarget,
      decide: ReleaseSettingsRebaseDecision,
    ): Promise<ReleaseSettingsRebaseResult> =>
      target.kind === 'independent'
        ? independent.rebase(target, await viewOf(shared, target), decide)
        : held.rebase(target, decide),
    destination: {
      seal: (reservation: Parameters<typeof release.control.destination.seal>[0]) =>
        controlOf(reservation.binding.destination).destination.seal(reservation),
    },
    close: async () => {
      await release.control.close()
      await independent.control.close()
      await held.control.close()
    },
  }
}
