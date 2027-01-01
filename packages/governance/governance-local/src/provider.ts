import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  GovernanceScopeSchema,
  GovernanceIdSchema,
  type GovernanceScope,
  type GovernanceDefinitionSource,
  type GovernanceContributions,
} from '@omne-harness/governance-contract'
import type {
  ActingForTenantPrincipal,
  PrincipalVerifier,
  TenantStandingSource,
  StandingReservations,
} from '@omne-harness/identity'
import type { SqlStorage, DomainRef } from '@omne-harness/sql-contract'
import { GovernanceAdmission, type AdmissionGrants } from './admission.ts'
import { SqlOperationCoordinator } from './sql-coordinator.ts'
import {
  GovernanceStandingCoordinator,
  GovernanceStandingDestination,
} from './standing-coordinator.ts'
import { GovernanceScopeLifecycle, type ScopeFaultReason } from './scope-lifecycle.ts'
import { GovernanceProviderLifetime } from './provider-lifetime.ts'
import { GovernanceContributionLifetime } from './contribution-lifetime.ts'
import { GovernanceContributionCleanup } from './contribution-cleanup.ts'
import { GovernanceRegistrar } from './registrar.ts'
import {
  createGovernanceCatalog,
  type GovernanceCatalogOptions,
  type GovernanceProjectionRead,
} from './catalog.ts'
import {
  mutationCombinationSchema,
  type MutationCombination,
  type AdoptionProjection,
} from './registrar-execution.ts'

type Principal = ActingForTenantPrincipal
export type GovernanceLocalCoordination = Readonly<{
  storage: SqlStorage
  domain: DomainRef
  metadata: MutationCombination
  destination: string
}>
export type GovernanceLocalOptions = GovernanceLocalCoordination &
  Readonly<{
    scope: GovernanceScope
    identity: Readonly<{
      verifier: PrincipalVerifier
      standing: TenantStandingSource
      reservations: StandingReservations
    }>
    grants: AdmissionGrants
    definitions: GovernanceDefinitionSource
    combinations: Readonly<{
      mutation: MutationCombination
      adoption: MutationCombination
    }>
    current: Readonly<{
      adoption: AdoptionProjection
      catalog: GovernanceCatalogOptions['current']
    }>
    projection: GovernanceProjectionRead
    recoveryPagesPerPass: number
    closeTimeoutMs: number
  }>

export function createGovernanceLocalDestination(options: GovernanceLocalCoordination) {
  return new GovernanceStandingDestination(new SqlOperationCoordinator(options), {
    destination: GovernanceIdSchema.parse(options.destination),
    transactionDomain: options.domain.transactionDomain,
  })
}

/** Where the startup of a provider ended, and the closed reason there; no text the store wrote is among them. */
export type GovernanceStartupStep =
  | 'read-epoch'
  | 'open-scope'
  | 'recover-history'
  | 'confirm-scope'
export type GovernanceStartupReason = ScopeFaultReason | 'unsettled' | 'page-budget' | 'threw'

/** Settles what earlier epochs left; the answer is why it could not, if it could not. */
async function recoverHistory(
  lifecycle: GovernanceScopeLifecycle,
  budget: number,
): Promise<GovernanceStartupReason | undefined> {
  let cursor: Parameters<GovernanceScopeLifecycle['recoverHistoricalPage']>[0] = null
  let unsettled = 0
  for (let page = 0; page < budget; page++) {
    const result = await lifecycle.recoverHistoricalPage(cursor)
    if (result.kind !== 'page') return result.reason
    unsettled += result.unsettled
    if (result.next === null) return unsettled === 0 ? undefined : 'unsettled'
    cursor = result.next
  }
  return 'page-budget'
}

function services(
  registrar: GovernanceRegistrar,
  catalog: ReturnType<typeof createGovernanceCatalog>,
  lifetime: GovernanceProviderLifetime,
): GovernanceContributions<Principal, Principal, Principal> {
  return Object.freeze<GovernanceContributions<Principal, Principal, Principal>>({
    contribute: (access, command) => lifetime.invoke(() => registrar.contribute(access, command)),
    withdraw: (access, command) => lifetime.invoke(() => registrar.withdraw(access, command)),
    adopt: (access, command) => lifetime.invoke(() => registrar.adopt(access, command)),
    readCatalog: (access, request) => lifetime.invoke(() => catalog(access, request)),
    queryOperation: (access, query) =>
      lifetime.invoke(() => registrar.queryOperation(access, query)),
  })
}

export async function createGovernanceRuntime(input: GovernanceLocalOptions) {
  const options = {
    ...input,
    scope: GovernanceScopeSchema.parse(input.scope),
    domain: structuredClone(input.domain),
    destination: GovernanceIdSchema.parse(input.destination),
    current: { ...input.current },
    closeTimeoutMs: z.number().int().min(0).max(60_000).parse(input.closeTimeoutMs),
    combinations: {
      mutation: mutationCombinationSchema.parse(input.combinations.mutation),
      adoption: mutationCombinationSchema.parse(input.combinations.adoption),
    },
  }
  const epoch = randomUUID()
  const sql = new SqlOperationCoordinator(options)
  const admission = new GovernanceAdmission({
    tenantRef: options.scope.tenantRef,
    ...options.identity,
    grants: options.grants,
  })
  const standing = new GovernanceStandingCoordinator(sql, options.identity.reservations)
  const lifecycle = new GovernanceScopeLifecycle({ ...options, epoch, sql, standing })
  const registrarOptions = {
    ...options,
    epoch,
    sql,
    standing,
    admission,
    transactionDomain: options.domain.transactionDomain,
    mutation: options.combinations.mutation,
    adoption: options.combinations.adoption,
    current: options.current.adoption,
  }
  const registrar = new GovernanceRegistrar(registrarOptions)
  const lifetime = new GovernanceProviderLifetime({
    lifecycle,
    stopAccepting: () => {
      registrar.stopAccepting()
      contributions.stopAccepting()
    },
    recoveryPagesPerPass: options.recoveryPagesPerPass,
  })
  const contributions = new GovernanceContributionLifetime({
    registrar: () => new GovernanceRegistrar(registrarOptions),
    invoke: call => lifetime.invoke(call),
    cleanup: new GovernanceContributionCleanup(sql, standing),
    closeTimeoutMs: options.closeTimeoutMs,
    retryDelayMs: 100,
    retryBatchSize: 8,
  })
  const catalog = createGovernanceCatalog({
    domain: options.domain,
    scope: options.scope,
    epoch,
    admission,
    current: options.current.catalog,
    projection: options.projection,
    accepting: () => lifetime.accepting,
  })
  let step: GovernanceStartupStep = 'read-epoch'
  const ended = (reason: GovernanceStartupReason) => ({
    kind: 'unavailable' as const,
    owner: 'governance-startup',
    step,
    reason,
  })
  const endedOpen = async (reason: GovernanceStartupReason) => {
    await lifetime.close(options.closeTimeoutMs)
    return ended(reason)
  }
  try {
    const previous = await lifecycle.observeEpoch()
    if (previous.kind !== 'epoch') return ended(previous.reason)
    step = 'open-scope'
    const opened = await lifecycle.open(previous.epoch)
    if (opened.kind !== 'opened') return ended(opened.reason)
    step = 'recover-history'
    const left = await recoverHistory(lifecycle, options.recoveryPagesPerPass)
    if (left !== undefined) return await endedOpen(left)
    step = 'confirm-scope'
    const still = await lifecycle.open(previous.epoch)
    if (still.kind !== 'opened') return await endedOpen(still.reason)
    return {
      kind: 'created' as const,
      epoch,
      service: services(registrar, catalog, lifetime),
      contributions,
      async close() {
        const [provider, callers] = await Promise.all([
          lifetime.close(options.closeTimeoutMs),
          contributions.close(),
        ])
        if (provider.kind !== 'closed') return provider
        return callers.kind === 'closed'
          ? provider
          : {
              kind: 'pending' as const,
              phase: 'contributions' as const,
              inFlight: contributions.pending,
            }
      },
    }
  } catch {
    return endedOpen('threw')
  }
}

export async function createGovernanceLocal(input: GovernanceLocalOptions) {
  const runtime = await createGovernanceRuntime(input)
  if (runtime.kind !== 'created') return runtime
  return {
    kind: runtime.kind,
    epoch: runtime.epoch,
    service: runtime.service,
    close: runtime.close,
  }
}
