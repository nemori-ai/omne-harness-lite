import type { AssetsLocal } from '@omne-harness/assets-local'
import type {
  CapabilityIdentity,
  DeclarationRefusal,
  DeclarationStateRead,
  PermissionDeclaration,
} from '../../entry/permission-declarations.ts'
import type { ToolRelease } from '../../entry/tool-release.ts'
import { createPermissionBasisRead, type PermissionOrigins } from './permission-basis-read.ts'
import { GOVERNANCE_PROJECTION_READ } from './storage-materials.ts'
import type { Published } from './category-capabilities.ts'
import { leftBehind, notingRefusals } from './refused-reads.ts'
import { readProjection } from './projection-read.ts'
import type { SessionPermissionLogin } from '../authorization/session-permission-write.ts'
import type { ActingForTenantPrincipal, StandingDestinationResolver } from '@omne-harness/identity'
import { access, tenantCodec } from '@omne-harness/legal-identity'
import { GovernanceScopeSchema } from '@omne-harness/governance-contract'
import { type ReadUnavailableReason, type SqlMaterialCatalog } from '@omne-harness/sql-contract'
import { registerKnown, registrationText } from '@omne-harness/sql-contract/register'
import type {
  ChangeSignal,
  SettingsBasis,
  SettingsFailure,
  SettingsTarget,
  SettingsViewRequest,
  TenantSettingsWriter,
} from '@omne-harness/settings'
import {
  createGovernanceCatalog,
  createGovernanceLocal,
  createGovernanceLocalDestination,
  GovernanceAdmission,
  observeGovernanceScope,
  type GovernanceLocalOptions,
  type GovernanceProviderClose,
} from '@omne-harness/governance-local'
import type { TenantUnitGate } from '../../unit-gate.ts'
import type { SetLayers } from './tenant-settings-write.ts'
import type { SessionPermissionSettingsResolver } from './session-permission-settings.ts'
import { governanceStorageCombinations } from './storage-combinations.ts'
import { createGovernanceAdoptionProjection } from './adoption-current.ts'
import { governanceCatalogProjection } from './catalog-current.ts'
import type { GovernedCapture, GovernedScope } from './governed-capture.ts'
import { createSessionPermissionBasisSource } from './session-permission-basis-source.ts'

export type TenantGovernanceOptions = Omit<
  GovernanceLocalOptions,
  'metadata' | 'combinations' | 'current' | 'projection'
> &
  Readonly<{
    materials: SqlMaterialCatalog
    catalogPrincipal: ActingForTenantPrincipal
    permissionRelease?: () => ToolRelease
    permissionDeclarations?: () => readonly PermissionDeclaration[]
    permissionDeclared?: () => readonly PermissionDeclaration[]
    permissionOrigins?: () => PermissionOrigins | undefined
    login?: () => SessionPermissionLogin | undefined
    holder?: () => ReturnType<TenantUnitGate['holder']>
    settings?: SessionPermissionSettingsResolver
    capture: GovernedCapture
    governed?: GovernedScope
  }>
const governedOf = ({ governed, capture }: TenantGovernanceOptions): GovernedScope =>
  governed ?? (() => ({ assets: capture(), independent: {} }))

type Combinations = ReturnType<typeof governanceStorageCombinations>
const unavailable = (phase: 'binding' | 'registration' | 'startup', reason: string) => ({
  kind: 'unavailable' as const,
  owner: 'harness.tenant-governance',
  phase,
  reason,
})

function reference(registration: Combinations['metadata']) {
  return {
    combinationVersion: registration.combinationVersion,
    manifestDigest: registration.manifestDigest,
    participants: registration.participants,
  }
}

const manifestOf = (registration: Combinations['metadata']) => {
  const { combinationVersion, manifestDigest } = reference(registration)
  return { combinationVersion, manifestDigest }
}

async function readerFault(options: TenantGovernanceOptions): Promise<string | undefined> {
  const tenant = tenantCodec.encode(options.catalogPrincipal.tenant)
  if (
    !tenant.ok ||
    tenant.value !== options.scope.tenantRef ||
    options.domain.scope.kind !== 'tenant' ||
    options.domain.scope.tenant !== tenant.value
  )
    return 'catalog reader is not of this tenant'
  const verified = await options.identity.verifier.verify(options.catalogPrincipal)
  if (verified.kind !== 'verified') return `catalog reader verification answered ${verified.kind}`
  return verified.principal === options.catalogPrincipal
    ? undefined
    : 'catalog reader verified as another principal'
}

async function registrationFault(
  options: TenantGovernanceOptions,
  combinations: Combinations,
): Promise<string | undefined> {
  const entries = Object.entries(combinations).sort(([left], [right]) => left.localeCompare(right))
  const faults = await Promise.all(
    entries.map(async ([name, combination]) => {
      const result = await registerKnown(options.storage, {
        ...options.domain,
        ...combination,
      })
      return result.kind === 'registered'
        ? undefined
        : `combination ${name} registration ${registrationText(result)}`
    }),
  )
  return faults.find(fault => fault !== undefined)
}

export type TenantGovernanceMode = 'provider' | 'reader'

async function notOpen(scope: 'absent' | 'closed', holder: TenantGovernanceOptions['holder']) {
  const held = await holder?.().catch(() => undefined)
  const who =
    held === undefined
      ? 'who holds the tenant cannot be told'
      : held === null
        ? 'nobody holds the tenant'
        : `${held.owner}, which holds the tenant, ${held.live ? 'has not opened it' : 'is gone'}`
  const answer = unavailable('startup', `the governance scope is ${scope}: ${who}`)
  return held === undefined || held?.live === true
    ? { ...answer, holderOpens: true as const }
    : answer
}

/** The governance runtime of a process that may only read: the scope's provider stays with the process that opened it. */
async function openReader(
  options: TenantGovernanceOptions,
  handler: SqlMaterialCatalog['readHandlers'][number] | undefined,
) {
  const seen = await observeGovernanceScope({
    storage: options.storage,
    domain: options.domain,
    scope: options.scope,
  })
  if (seen.kind === 'unavailable')
    return unavailable('startup', `the governance scope is unavailable (${seen.reason})`)
  if (seen.kind !== 'open') return notOpen(seen.kind, options.holder)
  let closed = false
  let refused = false
  const storage = notingRefusals(options.storage, handler, () => (refused = true))
  const admission = new GovernanceAdmission({
    tenantRef: options.scope.tenantRef,
    ...options.identity,
    grants: options.grants,
  })
  const catalog = createGovernanceCatalog({
    domain: options.domain,
    scope: options.scope,
    epoch: seen.epoch,
    admission,
    current: governanceCatalogProjection(governedOf(options)),
    projection: {
      read: async commands => {
        if (handler === undefined) return { kind: 'unavailable' }
        const read = await readProjection(storage, options.domain, handler, commands)
        return read.kind === 'completed' ? read : { kind: 'unavailable' }
      },
    },
    accepting: () => !closed,
  })
  const readCatalog: typeof catalog = async (caller, request) => {
    const answer = await catalog(caller, request)
    if (answer.kind === 'unavailable') refused = true
    return answer
  }
  const notAProvider = () =>
    Promise.resolve({ kind: 'unavailable' as const, owner: 'governance-reader' })
  const service = Object.freeze({
    contribute: notAProvider,
    withdraw: notAProvider,
    adopt: notAProvider,
    readCatalog,
    queryOperation: notAProvider,
  })
  const permissionBasis =
    options.permissionDeclarations === undefined || handler === undefined
      ? undefined
      : createPermissionBasisRead({
          scope: options.scope,
          declarations: options.permissionDeclarations,
          storage,
          domain: options.domain,
          epoch: seen.epoch,
          identity: options.identity,
          read: handler,
          origins: options.permissionOrigins ?? (() => undefined),
          accepting: () => !closed,
        })
  const sessionPermissionBasis = createSessionPermissionBasisSource({
    scope: options.scope,
    domain: options.domain,
    epoch: seen.epoch,
    storage,
    ...(handler === undefined ? {} : { read: handler }),
    ...(options.login === undefined ? {} : { login: options.login }),
    ...(options.settings === undefined ? {} : { settings: options.settings }),
    readCatalog: request =>
      readCatalog(access(options.catalogPrincipal, options.catalogPrincipal.tenant), request),
    combinations: {
      clear: reference(governanceStorageCombinations(options.materials).sessionClear),
      unmapped: reference(governanceStorageCombinations(options.materials).sessionUnmapped),
      mapped: reference(governanceStorageCombinations(options.materials).sessionMapped),
    },
  })
  return {
    kind: 'created' as const,
    mode: 'reader' as const,
    epoch: seen.epoch,
    service,
    permissionBasis,
    sessionPermissionBasis,
    readRefusal: () => null,
    suspect(): void {
      refused = true
    },
    /** Whether the provider opened the scope on another epoch since: looked up only after a read of this reader was refused. */
    async superseded(): Promise<boolean> {
      if (!refused) return false
      const { domain, scope } = options
      const now = await observeGovernanceScope({ storage: options.storage, domain, scope })
      const left = leftBehind(seen.epoch, now)
      refused = left === undefined
      return left === true
    },
    async close(): Promise<GovernanceProviderClose> {
      closed = true
      return { kind: 'closed' }
    },
  }
}

function permissionBasisOf(
  options: TenantGovernanceOptions,
  handler: Parameters<typeof createPermissionBasisRead>[0]['read'] | undefined,
  epoch: Parameters<typeof createPermissionBasisRead>[0]['epoch'],
  accepting: () => boolean,
) {
  if (options.permissionDeclarations === undefined || handler === undefined) return undefined
  return createPermissionBasisRead({
    scope: options.scope,
    declarations: options.permissionDeclarations,
    storage: options.storage,
    domain: options.domain,
    epoch,
    identity: options.identity,
    read: handler,
    origins: options.permissionOrigins ?? (() => undefined),
    accepting,
  })
}

async function open(
  options: TenantGovernanceOptions,
  combinations: Combinations,
  mode: TenantGovernanceMode,
) {
  let phase: 'binding' | 'registration' | 'startup' = 'binding'
  try {
    const reader = await readerFault(options)
    if (reader !== undefined) return unavailable(phase, reader)
    phase = 'registration'
    const registration = await registrationFault(options, combinations)
    if (registration !== undefined) return unavailable(phase, registration)
    phase = 'startup'
    const handler = options.materials.readHandlers.find(
      item => item.handler === GOVERNANCE_PROJECTION_READ,
    )
    if (mode === 'reader') return await openReader(options, handler)
    let refused: ReadUnavailableReason | null = null
    const runtime = await createGovernanceLocal({
      ...options,
      metadata: manifestOf(combinations.metadata),
      combinations: {
        mutation: manifestOf(combinations.mutation),
        adoption: manifestOf(combinations.adoption),
      },
      projection: {
        read: async commands => {
          if (handler === undefined) return { kind: 'unavailable' }
          const read = await readProjection(options.storage, options.domain, handler, commands)
          refused = read.kind === 'unavailable' ? read.reason : null
          return read.kind === 'completed' ? read : { kind: 'unavailable' }
        },
      },
      current: {
        adoption: createGovernanceAdoptionProjection(options.domain.transactionDomain),
        catalog: governanceCatalogProjection(governedOf(options)),
      },
    })
    if (runtime.kind !== 'created')
      return unavailable(phase, `${runtime.owner} ${runtime.step} (${runtime.reason})`)
    const { service } = runtime
    let closed = false
    const permissionBasis = permissionBasisOf(options, handler, runtime.epoch, () => !closed)
    return {
      kind: runtime.kind,
      mode: 'provider' as const,
      epoch: runtime.epoch,
      service,
      permissionBasis,
      sessionPermissionBasis: createSessionPermissionBasisSource({
        scope: options.scope,
        domain: options.domain,
        epoch: runtime.epoch,
        storage: options.storage,
        ...(handler === undefined ? {} : { read: handler }),
        ...(options.login === undefined ? {} : { login: options.login }),
        ...(options.settings === undefined ? {} : { settings: options.settings }),
        readCatalog: request =>
          service.readCatalog(
            access(options.catalogPrincipal, options.catalogPrincipal.tenant),
            request,
          ),
        combinations: {
          clear: reference(combinations.sessionClear),
          unmapped: reference(combinations.sessionUnmapped),
          mapped: reference(combinations.sessionMapped),
        },
      }),
      /** Why the store refused the latest projection read; null when it answered. */
      readRefusal: () => refused,
      close: () => {
        closed = true
        return runtime.close()
      },
    }
  } catch {
    return unavailable(phase, 'threw')
  }
}

export type TenantSettingsAccess = Readonly<{
  read(request: SettingsViewRequest): Promise<SettingsBasis | SettingsFailure>
  /** Reads and never commits; `unknown` when the stored values cannot be told, or are of another declaration. */
  layersOf(target: SettingsTarget): Promise<SetLayers>
  writer: TenantSettingsWriter
  settle(target: SettingsTarget): Promise<void>
  refusalOf?(named: CapabilityIdentity): DeclarationRefusal | undefined
  refusalNow?(published: Published): Promise<DeclarationRefusal | undefined>
  /** One signal after each committed change of a tenant setting. */
  changes: ChangeSignal<SettingsTarget>
  secretWritten(): Promise<void>
}>

export type TenantAssetsAccess = Pick<AssetsLocal, 'readHolding' | 'readHeldCapability'>

/** Publish the durable settlement routes before open() can begin historical recovery. */
export type TenantGovernanceAssembly = Readonly<{
  destination: StandingDestinationResolver
  settings?: TenantSettingsAccess
  assets?: TenantAssetsAccess
  open(mode?: TenantGovernanceMode): Promise<
    | (Awaited<ReturnType<typeof open>> & Readonly<{ declarationState?: DeclarationStateRead }>)
    | Readonly<{
        kind: 'unavailable'
        owner: 'harness.tenant-governance'
        phase: 'unit'
        reason: string
      }>
    | Readonly<{
        kind: 'unavailable'
        owner: 'harness.tenant-governance'
        phase: 'installation'
        reason: string
        close: Extract<Awaited<ReturnType<typeof open>>, { kind: 'created' }>['close']
      }>
  >
}>

export function prepareTenantGovernance(input: TenantGovernanceOptions): TenantGovernanceAssembly {
  const options = {
    ...input,
    scope: GovernanceScopeSchema.parse(input.scope),
    domain: structuredClone(input.domain),
    grants: typeof input.grants === 'function' ? input.grants : structuredClone(input.grants),
    identity: { ...input.identity },
  }
  const combinations = governanceStorageCombinations(input.materials)
  const coordination = {
    storage: options.storage,
    domain: options.domain,
    metadata: manifestOf(combinations.metadata),
    destination: options.destination,
  }
  let opening: ReturnType<typeof open> | undefined
  return {
    destination: createGovernanceLocalDestination(coordination),
    open: (mode: TenantGovernanceMode = 'provider') =>
      (opening ??= Promise.resolve().then(() => open(options, combinations, mode))),
  }
}
