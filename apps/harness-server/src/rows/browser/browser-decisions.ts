import type { Context } from '@deepseek-ai/cordis'
import type { BrowserDecisionOracle } from '@omne-harness/browser'
import {
  createBrowserDecisions,
  type BrowserDecisionPolicy,
  type BrowserDecisionWork,
} from '@omne-harness/browser-decisions'
import { tenantCodec, tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import type { ModelRuntime } from '@omne-harness/model-contract'
import type { ModelDecisionPreparation } from '@omne-harness/model-contract/provider'
import {
  modelDecisionPreparationKey,
  modelRuntimeKey,
} from '@omne-harness/model-cordis-contract/cordis'
import type { ScopeRef } from '@omne-harness/runtime-context-contract'
import type { SessionWorkPrincipals } from '@omne-harness/session-contract'
import type { SessionScopeOwnershipSource } from '../../entry/session-scope-source.ts'
import { modelSessionWorkOf } from '../../model/ports.ts'
import { monotonicClock } from '../../shutdown.ts'
import { toolHitlHolder } from '../tool-hitl/holder.ts'

export const BROWSER_DECISIONS_POLICY: BrowserDecisionPolicy = Object.freeze({
  model: 'typesafe/jev-1.14',
  pollMs: 50,
  deadlineMs: 8_000,
})

export type BrowserDecisionSources = Readonly<{
  owners(): SessionScopeOwnershipSource | undefined
  sessionWork(): SessionWorkPrincipals<unknown> | undefined
}>

/** The work a scope of this tenant's browser belongs to: the session that owns it now, acted for as that session's work. */
export function browserDecisionWork(
  tenant: TenantId,
  sources: BrowserDecisionSources,
): (scope: string) => Promise<BrowserDecisionWork<unknown> | undefined> {
  return async scope => {
    const owner = await sources.owners()?.lookup({ ref: scope } as ScopeRef)
    if (owner?.kind !== 'bound' || !tenantEquals(owner.tenant, tenant)) return undefined
    const work = { actor: 'coordinator', tenant, session: owner.session } as const
    const issued = await sources.sessionWork()?.forSession(work)
    if (issued === undefined || 'failure' in issued) return undefined
    return { tenant, session: owner.session, principal: issued.ok }
  }
}

/** The semantic rerank of a tenant's browser: a decision call through Model, as the work of the session whose tab it is. */
export function browserDecisionsFor(
  ctx: Context,
  policy: BrowserDecisionPolicy = BROWSER_DECISIONS_POLICY,
): (tenant: string) => BrowserDecisionOracle | undefined {
  const sources: BrowserDecisionSources = {
    owners: () => toolHitlHolder(ctx).scopeOwners(),
    sessionWork: () => modelSessionWorkOf(ctx),
  }
  return tenantText => {
    const decoded = tenantCodec.parse(tenantText)
    if (!decoded.ok) return undefined
    return createBrowserDecisions<unknown>({
      model: () => ctx.get(modelRuntimeKey, false) as ModelRuntime<unknown> | undefined,
      preparation: () =>
        ctx.get(modelDecisionPreparationKey, false) as
          | ModelDecisionPreparation<unknown>
          | undefined,
      workOf: browserDecisionWork(decoded.value, sources),
      policy,
      now: () => monotonicClock.now(),
      wait: ms => monotonicClock.after(ms).promise,
    })
  }
}
