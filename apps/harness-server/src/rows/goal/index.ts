import { z } from 'zod'
import {
  goalCheckingKey,
  goalReconcilingKey,
  goalStandingKey,
  goalsKey,
} from '@omne-harness/goal-cordis-contract/cordis'
import { independentSettingsPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import { agentBodyContract } from '@omne-harness/agent-contract'
import { agentDefinitionsPoint } from '@omne-harness/agent-cordis-contract/cordis'
import {
  OFFICIAL_AGENTS,
  goalJudgeSettings,
  goalPersistenceParticipant,
  goalPolicySchema,
} from '@omne-harness/goal-local'
import { createGoalAims } from '@omne-harness/goal-schedule'
import { scheduleAimsKey } from '@omne-harness/schedule-cordis-contract/cordis'
import { createGoalLocalPlugin } from '@omne-harness/goal-local/cordis'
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
import { bringOfficialPackages } from '../../assets/official-packages.ts'
import { instantTextOf, runTimeOf } from '../../entry/time.ts'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../entry/tenant-domain-scanner.ts'
import { defineRow } from '../../row.ts'
import { GOAL_COMPONENT } from '../authorization/grants.ts'
import { installRowGrant } from '../authorization/row-grants.ts'
import { tenantIndependentSettingsKey } from '../governance/independent-settings-service.ts'
import {
  tenantDomainRegistrationKey,
  type TenantDomainRegistration,
} from '../governance/tenant-domain-registration-service.ts'
import { productionStorageCatalog } from '../storage/production-catalog.ts'
import { createDomainBindings, type Combination } from '../storage/tenant-bindings.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { localityKey, type HeldJob, type Locality } from '../../locality/index.ts'
import { createGoalChangePublisher } from './changes.ts'
import { goalHolder } from './holder.ts'
import { createGoalCards } from './cards.ts'
import {
  createGoalAuthority,
  type AuthorityOptions,
  lateCalls,
  lateClosures,
  lateDecisions,
  lateExamining,
  lateHistory,
  lateLines,
  lateSessions,
} from './ports.ts'
import { putGoalStanding } from './standing.ts'
import { examinationSettingsFor, releaseJudging } from './judging.ts'

export const goalConfig = z.strictObject({ policy: goalPolicySchema })
const PARTICIPANTS = [goalPersistenceParticipant]

/** The storage combination of the goal participant, from the catalogue of the running code. */
export async function goalCombination(): Promise<Combination> {
  const catalog = await productionStorageCatalog()
  const manifest = combinationManifest({ catalog, participants: PARTICIPANTS })
  if (manifest.kind !== 'manifest') throw new Error('goal combination is not registrable')
  const digest = manifestDigest(manifest.manifest)
  return { combinationVersion: `harness-goal/${digest.slice(0, 16)}`, manifestDigest: digest }
}

/** The goal row; `agentSets` is whether the agent of a session may set its own goal, which the release does not let it. */
export function goalRowWith(options: AuthorityOptions) {
  return defineRow({
    row: 'goal',
    implementation: 'real',
    swap: 'rerun',
    manifest: {
      provides: [goalsKey, goalCheckingKey, goalReconcilingKey, goalStandingKey],
      injects: [
        storageKey,
        tenantDomainLookupKey,
        tenantDomainsKey,
        TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY,
      ],
      sameProviderGroup: null,
    },
    lifecycle: { kind: 'body', phase: 'composition' },
    Config: goalConfig,
    async body(ctx, raw) {
      const { policy } = goalConfig.parse(raw)
      const logger = ctx.logger('goal')
      const directory = ctx.get(tenantDomainsKey) as TenantDomains<unknown>
      const scanner: unknown = ctx.get(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY)
      installRowGrant(ctx, GOAL_COMPONENT)
      const holder = goalHolder(ctx)
      const changes = createGoalChangePublisher()
      holder.changes = changes
      // A goal of a tenant another process wrote: whoever watches one of its sessions here reads again.
      ctx.inject([localityKey], function goalElsewhere(child) {
        const locality = child.get(localityKey) as Locality
        child.effect(() => {
          const signal = locality.signal('goal.elsewhere')
          const unsub = signal.subscribe(tenant => changes.changedTenant(tenant))
          return () => {
            unsub()
            signal.withdraw()
          }
        }, 'goal.elsewhere')
      })
      const settings = () => ctx.get(tenantIndependentSettingsKey)
      holder.examination = tenant => examinationSettingsFor(settings, tenant)
      const bindings = createDomainBindings<string>(
        {
          storage: ctx.get(storageKey) as SqlStorage,
          lookup: ctx.get(tenantDomainLookupKey) as TenantDomainLookup,
          registration: () =>
            ctx.get(tenantDomainRegistrationKey) as TenantDomainRegistration | undefined,
          combination: goalCombination,
          listing: () => directory.enumerate({ principal: scanner }),
          report: (tenant, reason) =>
            logger.warn('no goal storage for tenant %s: %s', tenant, reason),
        },
        PARTICIPANTS,
        text => text,
      )
      // Settling what the goals of a tenant owe is its tenant-wide work: one process of the deployment does it.
      let held: HeldJob | undefined
      ctx.inject([localityKey], child => {
        const locality = child.get(localityKey) as Locality
        child.effect(() => {
          const job = locality.job('goal', tenant => {
            ctx.get(goalReconcilingKey, false)?.reconcile(tenant)
          })
          held = job
          return () => {
            job.withdraw()
            held = undefined
          }
        }, 'goal.tenant-job')
      })
      const provider = ctx.plugin(createGoalLocalPlugin(), {
        policy,
        sql: bindings,
        ports: {
          owns: tenant => held?.owns(tenant) ?? Promise.resolve(false),
          authority: createGoalAuthority(
            { verifier: () => toolRuntimeHolder(ctx).verifier() },
            options,
          ),
          lines: lateLines(holder),
          sessions: lateSessions(holder),
          cards: createGoalCards(ctx),
          calls: lateCalls(holder),
          history: lateHistory(holder),
          decisions: lateDecisions(holder),
          judging: releaseJudging(settings),
          examining: lateExamining(holder),
          changes,
          closures: lateClosures(holder),
        },
        clock: { now: () => instantTextOf(ctx, 'goal') },
        timers: runTimeOf(ctx),
        report: error => logger.warn('goal work failed: %s', String(error)),
      })
      await provider.await()
      // Goals declare the setting; the assembly hands it to the independent settings point.
      ctx.plugin(independentSettingsPlugin('goal-judge-settings', goalJudgeSettings))
      await bringOfficialPackages(
        ctx,
        'goal-official-agents',
        { contract: agentBodyContract(), point: agentDefinitionsPoint.name },
        OFFICIAL_AGENTS,
      )
      putGoalStanding(ctx, options.agentSets)
      ctx.inject([scheduleAimsKey], child => {
        const rules = async (tenant: string) => (await holder.examination?.(tenant)) ?? null
        child[scheduleAimsKey].register(createGoalAims({ goals: () => ctx.get(goalsKey), rules }))
      })
      return {
        async stop() {
          holder.changes = null
          holder.examination = null
          changes.close()
          await provider.dispose()
          return { kind: 'settled' }
        },
      }
    },
  })
}

export const goalRow = goalRowWith({ agentSets: false })
