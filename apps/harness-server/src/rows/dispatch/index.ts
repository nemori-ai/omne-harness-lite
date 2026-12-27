import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import {
  instantSchema,
  tenantIdSchema,
  type Instant,
  type TenantId,
} from '@omne-harness/dispatch-contract'
import {
  workflowBodyContract,
  workflowDefinitionCategoryDisplay,
} from '@omne-harness/agent-contract'
import { categoryContributionPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import {
  dispatchReconcilingKey,
  dispatchWorkflowsPoint,
  dispatchingKey,
} from '@omne-harness/dispatch-cordis-contract/cordis'
import { WORKFLOW_DEFINITION_RULES } from '@omne-harness/dispatch-tools'
import { dispatchPersistenceParticipant, dispatchPolicySchema } from '@omne-harness/dispatch-local'
import { createDispatchLocalPlugin } from '@omne-harness/dispatch-local/cordis'
import {
  combinationManifest,
  manifestDigest,
  type SqlStorage,
  type TenantDomainLookup,
  type TenantDomains,
} from '@omne-harness/sql-contract'
import {
  storageKey,
  tenantDomainLookupKey,
  tenantDomainsKey,
} from '@omne-harness/sql-contract/cordis'
import { DISPATCH_PRINCIPAL_KEY } from '../../entry/dispatch-principal.ts'
import { instantTextOf, runTimeOf } from '../../entry/time.ts'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../entry/tenant-domain-scanner.ts'
import { defineRow } from '../../row.ts'
import { localityKey, type HeldJob, type Locality } from '../../locality/index.ts'
import { agentDefinitionCatalogKey } from '../agent-adoptions/definition-catalog.ts'
import { loopFactsOf } from '../agent-adoptions/loop-facts.ts'
import type { SessionId } from '@omne-harness/session-contract'
import { LOOP_CATEGORY } from '../agent-loops/catalog.ts'
import { WORKFLOW_CATEGORY } from './workflows.ts'
import { askerLayersOf } from '../tenant-assets/asker-layers.ts'
import { DISPATCH_COMPONENT } from '../authorization/grants.ts'
import { installRowGrant } from '../authorization/row-grants.ts'
import {
  tenantDomainRegistrationKey,
  type TenantDomainRegistration,
} from '../governance/tenant-domain-registration-service.ts'
import { productionStorageCatalog } from '../storage/production-catalog.ts'
import { createDomainBindings, type Combination } from '../storage/tenant-bindings.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { dispatchHolder, isolationOf } from './holder.ts'
import { ownPermissionsOf } from './own-permissions.ts'
import {
  lateCopies,
  lateDefaultModels,
  createDispatchAuthority,
  definitionsOf,
  lateReports,
  lateSessions,
  lateWaits,
  modelChoicesOf,
} from './ports.ts'
import { modelTargets } from '../session-access/model-targets.ts'

export const dispatchConfig = z.strictObject({ policy: dispatchPolicySchema })
const PARTICIPANTS = [dispatchPersistenceParticipant]

const nowOf = (ctx: Context) => (): Instant => instantSchema.parse(instantTextOf(ctx, 'dispatch'))

/** The storage combination of the dispatch participant, from the catalogue of the running code. */
export async function dispatchCombination(): Promise<Combination> {
  const catalog = await productionStorageCatalog()
  const manifest = combinationManifest({ catalog, participants: PARTICIPANTS })
  if (manifest.kind !== 'manifest') throw new Error('dispatch combination is not registrable')
  const digest = manifestDigest(manifest.manifest)
  return { combinationVersion: `harness-dispatch/${digest.slice(0, 16)}`, manifestDigest: digest }
}

export const dispatchRow = defineRow({
  row: 'dispatch',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [dispatchingKey, dispatchReconcilingKey],
    injects: [
      storageKey,
      tenantDomainLookupKey,
      tenantDomainsKey,
      TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY,
      DISPATCH_PRINCIPAL_KEY,
    ],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'composition' },
  Config: dispatchConfig,
  async body(ctx, raw) {
    const { policy } = dispatchConfig.parse(raw)
    const logger = ctx.logger('dispatch')
    const directory = ctx.get(tenantDomainsKey) as TenantDomains<unknown>
    const scanner: unknown = ctx.get(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY)
    const system: unknown = ctx.get(DISPATCH_PRINCIPAL_KEY)
    installRowGrant(ctx, DISPATCH_COMPONENT)
    const holder = dispatchHolder(ctx)
    const loopLayersOf = askerLayersOf(ctx, LOOP_CATEGORY)
    const workflowLayersOf = askerLayersOf(ctx, WORKFLOW_CATEGORY)
    ctx.plugin(
      categoryContributionPlugin(
        'workflow-definition-category',
        {
          contract: workflowBodyContract(WORKFLOW_DEFINITION_RULES),
          display: workflowDefinitionCategoryDisplay(WORKFLOW_DEFINITION_RULES),
        },
        dispatchWorkflowsPoint,
      ),
    )
    const bindings = createDomainBindings<TenantId>(
      {
        storage: ctx.get(storageKey) as SqlStorage,
        lookup: ctx.get(tenantDomainLookupKey) as TenantDomainLookup,
        registration: () =>
          ctx.get(tenantDomainRegistrationKey) as TenantDomainRegistration | undefined,
        combination: dispatchCombination,
        listing: () => directory.enumerate({ principal: scanner }),
        report: (tenant, reason) =>
          logger.warn('no dispatch storage for tenant %s: %s', tenant, reason),
      },
      PARTICIPANTS,
      text => tenantIdSchema.parse(text),
    )
    // Taking up what the dispatches of a tenant left unfinished is tenant-wide work: one process does it.
    let held: HeldJob | undefined
    ctx.inject([localityKey], child => {
      const locality = child.get(localityKey) as Locality
      child.effect(() => {
        const job = locality.job('dispatch', tenant => {
          const parsed = tenantIdSchema.safeParse(tenant)
          if (parsed.success) ctx.get(dispatchReconcilingKey, false)?.reconcile(parsed.data)
        })
        held = job
        return () => {
          job.withdraw()
          held = undefined
        }
      }, 'dispatch.tenant-job')
    })
    const provider = ctx.plugin(createDispatchLocalPlugin(), {
      policy,
      sql: bindings,
      ports: {
        owns: tenant => held?.owns(tenant) ?? Promise.resolve(false),
        authority: createDispatchAuthority({
          verifier: () => toolRuntimeHolder(ctx).verifier(),
          system: () => system,
        }),
        sessions: lateSessions(holder),
        waits: lateWaits(holder),
        copies: lateCopies(holder),
        reports: lateReports(holder),
        isolation: () => isolationOf(holder),
        permissions: ownPermissionsOf(ctx),
        definitions: definitionsOf(
          () => ctx.get(agentDefinitionCatalogKey),
          () => holder.turns,
          tenant => loopLayersOf({ tenant }),
          async (tenant, dispatcher, turn, asks) => {
            const coordinator = await toolRuntimeHolder(ctx)
              .workPrincipals()
              ?.forSession({ actor: 'coordinator', tenant, session: dispatcher as SessionId })
            if (coordinator === undefined || 'failure' in coordinator) return undefined
            const asker = { principal: coordinator.ok, tenant, ...(turn === null ? {} : { turn }) }
            return loopFactsOf(ctx, asker, asks)
          },
          tenant => workflowLayersOf({ tenant }),
        ),
        models: modelChoicesOf({
          targets: () => modelTargets(ctx, () => toolRuntimeHolder(ctx).workPrincipals()),
          defaultOf: lateDefaultModels(holder),
        }),
      },
      clock: { now: nowOf(ctx) },
      timers: runTimeOf(ctx),
      report: error => logger.warn('dispatch work failed: %s', String(error)),
    })
    await provider.await()
    return {
      async stop() {
        await provider.dispose()
        return { kind: 'settled' }
      },
    }
  },
})
