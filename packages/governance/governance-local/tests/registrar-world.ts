import type { SqlStorage, JsonValue } from '@omne-harness/sql-contract'
import type {
  GovernanceDefinitionBundle,
  GovernanceDefinitionSource,
} from '@omne-harness/governance-contract'
import type { StandingReservations } from '@omne-harness/identity'
import { access } from '@omne-harness/legal-identity'
import { GovernanceAdmission } from '../src/admission.ts'
import { GovernanceRegistrar } from '../src/registrar.ts'
import { SqlOperationCoordinator } from '../src/sql-coordinator.ts'
import {
  GovernanceStandingCoordinator,
  GovernanceStandingDestination,
} from '../src/standing-coordinator.ts'
import { controlRequestSchema } from '../src/activation-schema.ts'
import { requestRef } from '../src/operation-schema.ts'
import { digest } from '../src/encoding.ts'
import type { MutationCombination } from '../src/registrar-execution.ts'
import { openActivation } from './activation-world.ts'
import { openStandingWorld } from './standing-world.ts'
import { declaration } from './definition-fixture.ts'

function sqlFor(world: Awaited<ReturnType<typeof openActivation>>, storage = world.storage) {
  const { combinationVersion, manifestDigest } = world.combination('metadata')
  return new SqlOperationCoordinator({
    storage,
    domain: world.domain,
    metadata: { combinationVersion, manifestDigest },
  })
}
export async function openRegistrarWorld(
  extra?: NonNullable<Parameters<typeof openActivation>[1]>['extraMaterials'],
  storageConfig?: NonNullable<Parameters<typeof openActivation>[1]>['storageConfig'],
) {
  let activation: Awaited<ReturnType<typeof openActivation>> | undefined
  let reopenOptions: Parameters<typeof openActivation>[1]
  const base = await openStandingWorld({
    async openWorld(options) {
      reopenOptions = {
        ...options,
        ...(storageConfig === undefined ? {} : { storageConfig }),
        extraMaterials: {
          participants: [
            ...(options.extraMaterials?.participants ?? []),
            ...(extra?.participants ?? []),
          ],
          migrations: [...(options.extraMaterials?.migrations ?? []), ...(extra?.migrations ?? [])],
          readHandlers: [
            ...(options.extraMaterials?.readHandlers ?? []),
            ...(extra?.readHandlers ?? []),
          ],
        },
      }
      const opened = await openActivation(undefined, reopenOptions)
      activation = opened
      return { ...opened, call: raw => opened.control(controlRequestSchema.parse(raw)) }
    },
    resolver(world) {
      if (activation === undefined) throw new Error('fixture activation')
      return new GovernanceStandingDestination(sqlFor(activation), {
        destination: 'governance-contributions',
        transactionDomain: world.domain.transactionDomain,
      })
    },
  })
  if (activation === undefined) throw new Error('fixture activation')
  let current = activation
  let identity = base.identity
  const published = declaration()
  const identityOf = ({
    ownerId,
    definitionId,
    version,
  }: GovernanceDefinitionBundle['reference']) => JSON.stringify([ownerId, definitionId, version])
  /** What the original source publishes now, by complete identity; `publish` adds or replaces one. */
  const publications = new Map([[identityOf(published.reference), published]])
  let available = true
  let reads = 0
  const source: GovernanceDefinitionSource = {
    async resolve(identity) {
      reads++
      const found = publications.get(identityOf({ ...identity, digest: '' }))
      return available && found !== undefined
        ? { kind: 'definition', declaration: structuredClone(found) }
        : { kind: 'unavailable' }
    },
  }
  const context = access(base.principal, base.principal.tenant)
  function command(
    operationId: string,
    declarations: readonly GovernanceDefinitionBundle[] = [published],
  ) {
    return {
      scope: base.scope,
      contributorId: 'feature',
      generation: 'generation-1',
      operationId,
      declarations: structuredClone([...declarations]),
    }
  }
  function binding(operationId: string, declarations?: readonly GovernanceDefinitionBundle[]) {
    const request = { owner: 'contribute' as const, command: command(operationId, declarations) }
    return { ref: requestRef(base.principalRef, request), requestDigest: digest(request) }
  }
  function services(
    options: {
      storage?: SqlStorage
      source?: GovernanceDefinitionSource
      mutation?: MutationCombination
      epoch?: string
      reservations?: StandingReservations
      current?: (
        input: Parameters<import('../src/registrar-execution.ts').AdoptionProjection>[0],
      ) => JsonValue
    } = {},
  ) {
    const sql = sqlFor(current, options.storage)
    const admission = new GovernanceAdmission({
      tenantRef: base.scope.tenantRef,
      verifier: base.verifier,
      standing: identity.standing,
      grants: [
        {
          principalRef: base.principalRef,
          scope: base.scope,
          action: 'contribute',
          required: [],
          owners: [
            {
              ownerId: published.reference.ownerId,
              enforcementBindings: published.enforcementBindings,
            },
          ],
        },
        { principalRef: base.principalRef, scope: base.scope, action: 'withdraw', required: [] },
        { principalRef: base.principalRef, scope: base.scope, action: 'adopt', required: [] },
        {
          principalRef: base.principalRef,
          scope: base.scope,
          action: 'catalog-management',
          required: [],
        },
        {
          principalRef: base.principalRef,
          scope: base.scope,
          action: 'catalog-runtime',
          required: [],
        },
        {
          principalRef: base.principalRef,
          scope: base.scope,
          action: 'operation-read',
          required: [],
        },
      ],
    })
    const standing = new GovernanceStandingCoordinator(
      sql,
      options.reservations ?? identity.reservations,
    )
    const { combinationVersion, manifestDigest } = current.combination('mutation')
    const registrar = new GovernanceRegistrar({
      scope: base.scope,
      epoch: options.epoch ?? 'first',
      transactionDomain: current.domain.transactionDomain,
      destination: base.destination,
      mutation: options.mutation ?? { combinationVersion, manifestDigest },
      adoption: {
        combinationVersion: current.combination('adoption').combinationVersion,
        manifestDigest: current.combination('adoption').manifestDigest,
      },
      current: input => [
        {
          participant: 'fixture.governance-current',
          facts: { evidence: options.current?.(input) ?? null },
        },
      ],
      definitions: options.source ?? source,
      sql,
      admission,
      standing,
    })
    return { registrar, sql, standing, admission }
  }
  return {
    ...base,
    context,
    command,
    binding,
    services,
    get sourceReads() {
      return reads
    },
    get activation() {
      return current
    },
    get identity() {
      return identity
    },
    setSourceAvailable(value: boolean) {
      available = value
    },
    publish(...declarations: GovernanceDefinitionBundle[]) {
      for (const each of declarations) publications.set(identityOf(each.reference), each)
    },
    async reopen() {
      identity.stop()
      await current.close(false)
      current = await openActivation(base.root, reopenOptions)
      const sql = sqlFor(current)
      identity = base.reassemble(
        current.storage,
        new GovernanceStandingDestination(sql, {
          destination: base.destination,
          transactionDomain: current.domain.transactionDomain,
        }),
      )
    },
    async close() {
      identity.stop()
      await current.close(false)
      await base.close()
    },
  }
}
