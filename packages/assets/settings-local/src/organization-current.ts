import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { standingPrincipalRef, type ActingForTenantPrincipal } from '@omne-harness/identity'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  commitAnswer,
  type SqlMaterialCatalog,
  type DomainRef,
  type SqlStorage,
} from '@omne-harness/sql-contract'
import type { SettingsPreparationOptions, PreparationRegistration } from './preparation-types.ts'
import { COMMIT_CURRENT } from './commit-current.ts'
import { PREPARATION_CURRENT } from './finalization-schema.ts'
import { preparationPlanSchema } from './preparation-observation.ts'
import { domainSchema, failureSchema } from './schema.ts'
import {
  organizationCurrentConfigurationSchema,
  organizationCurrentPhaseSchema,
  type OrganizationCurrentPhase,
  organizationCurrentRequestSchema,
  type OrganizationCurrentConfiguration,
  standaloneCurrentParticipant,
  type StandaloneCurrentRule,
} from './organization-current-schema.ts'
import { matchesStandaloneCurrentSource } from './organization-current-material.ts'
import { notTaken, storeUnavailable } from './storage-answers.ts'
import { digest, equal, json } from './encoding.ts'
export function settingsOrganizationCurrentMaterials(
  configuration: OrganizationCurrentConfiguration,
): SqlMaterialCatalog['participants'] {
  return settingsStandaloneCurrentMaterials('organization', configuration)
}
/** The current participants of independent targets that an actor tenant writes under one rule. */
export function settingsStandaloneCurrentMaterials(
  rule: StandaloneCurrentRule,
  configuration: OrganizationCurrentConfiguration,
): SqlMaterialCatalog['participants'] {
  const parsed = organizationCurrentConfigurationSchema.parse(configuration)
  const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js'
  const file = new URL(`./organization-current-participant.${extension}`, import.meta.url)
  return organizationCurrentPhaseSchema.options.map(phase => {
    const url = new URL(file)
    url.searchParams.set('phase', phase)
    if (rule !== 'organization') url.searchParams.set('rule', rule)
    url.searchParams.set('configuration', JSON.stringify(parsed))
    return {
      participant: standaloneCurrentParticipant(rule, phase),
      protocol: `settings-${rule}-current/1/${phase}/${digest(parsed)}`,
      moduleUrl: url.href,
      codeDigest: createHash('sha256').update(readFileSync(file)).digest('hex'),
      ownedTables: [],
      readTables: ['st_targets', 'st_states'],
      allowedFunctions: [],
      grouping: 'groupable',
      requiresFacts: [],
      providesFacts:
        phase === 'capture' ? [] : [phase === 'ready' ? PREPARATION_CURRENT : COMMIT_CURRENT],
    }
  })
}
type NativeAdapter = Pick<
  SettingsPreparationOptions<ActingForTenantPrincipal>,
  'access' | 'plan' | 'currentCommands'
>
type CurrentOptions = {
  storage: SqlStorage
  domain: DomainRef
  capture: PreparationRegistration
  configuration: OrganizationCurrentConfiguration
}
export function createOrganizationSettingsCurrent(options: CurrentOptions): NativeAdapter {
  const domain = domainSchema.parse(options.domain)
  if (domain.scope.kind !== 'system' || domain.transactionDomain !== 'system.settings')
    throw new TypeError('Organization settings require system.settings')
  return createStandaloneSettingsCurrent('organization', options)
}
/** Writes to the independent targets of the actor's own tenant, kept in that tenant's domain. */
export function createTenantSettingsCurrent(options: CurrentOptions): NativeAdapter {
  if (domainSchema.parse(options.domain).scope.kind !== 'tenant')
    throw new TypeError('Tenant settings require a tenant domain')
  return createStandaloneSettingsCurrent('tenant', options)
}
function createStandaloneSettingsCurrent(
  rule: StandaloneCurrentRule,
  options: CurrentOptions,
): NativeAdapter {
  const domain = domainSchema.parse(options.domain)
  const configuration = organizationCurrentConfigurationSchema.parse(options.configuration)
  const capture = { ...options.capture }
  function actor(
    principal: ActingForTenantPrincipal,
    identity: Parameters<NativeAdapter['plan']>[1]['identity'],
  ) {
    const tenant = tenantCodec.encode(principal.tenant)
    if (
      !tenant.ok ||
      !equal(identity.domain, domain) ||
      identity.principalRef !== standingPrincipalRef(principal) ||
      !matchesStandaloneCurrentSource(
        rule,
        { domain, target: identity.operation.target },
        tenant.value,
      )
    )
      throw new Error('Standalone settings principal and target mismatch')
    return tenant.value
  }
  function command(
    phase: OrganizationCurrentPhase,
    request: ReturnType<typeof organizationCurrentRequestSchema.parse>,
  ) {
    return {
      participant: standaloneCurrentParticipant(rule, phase),
      facts: { request: json(organizationCurrentRequestSchema.parse(request)) },
    }
  }
  return {
    access: {
      async authorize(principal, request) {
        const tenant = tenantCodec.encode(principal.tenant)
        if (
          !tenant.ok ||
          !equal(request.scope, domain.scope) ||
          !matchesStandaloneCurrentSource(rule, { domain, target: request.target }, tenant.value)
        )
          return { kind: 'rejected', reason: 'forbidden' }
        return {
          kind: 'authorized',
          scope: domain.scope,
          target: request.target,
          principalRef: standingPrincipalRef(principal),
        }
      },
    },
    async plan(principal, { identity, intent }) {
      const actorTenantRef = actor(principal, identity)
      const result = await options.storage.commit({
        identity: {
          ...domain,
          operation: `settings.${rule}-current`,
          protocolVersion: '2',
          operationKey: randomUUID(),
          recall: 'never',
        },
        ...capture,
        commands: [
          command('capture', { identity, commandKind: intent.kind, actorTenantRef, attempt: null }),
        ],
      })
      // The capture writes nothing and has a key of its own each time: not known is as good as not done.
      const answer = commitAnswer(result)
      if (answer.kind === 'not-done') return notTaken(answer)
      if (answer.kind === 'unknown') return storeUnavailable(answer.said)
      if (answer.receipt.kind !== 'committed')
        return storeUnavailable('the capture was rolled back')
      const response = answer.receipt.responses.find(
        r => r.participant === standaloneCurrentParticipant(rule, 'capture'),
      )?.reply.response
      const failure = failureSchema.safeParse(response)
      if (failure.success) return failure.data
      const plan = preparationPlanSchema.parse(response)
      const upkeep = rule === 'tenant' && intent.kind === 'rebase'
      const stands = upkeep
        ? plan.standing.kind === 'maintenance'
        : plan.standing.kind === 'identity' &&
          plan.standing.destination === configuration.destination
      if (!stands || plan.sources.route !== configuration.sourceRoute)
        throw new Error('Standalone current configuration mismatch')
      return plan
    },
    currentCommands(principal, { phase, binding }) {
      return [
        command(phase, {
          identity: binding.identity,
          commandKind: binding.commandKind,
          actorTenantRef: actor(principal, binding.identity),
          attempt: binding,
        }),
      ]
    },
  }
}
