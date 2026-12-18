import type { Context, Plugin } from '@deepseek-ai/cordis'
import {
  agentAccessCheckKey,
  agentMessageHandoffKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import type { Principal } from '@omne-harness/identity'
import { tenantCodec } from '@omne-harness/legal-identity'
import { createSessionMessageHandoffPlugin } from '@omne-harness/session-adapters/cordis'
import { sessionKey, sessionWorkPrincipalsKey } from '@omne-harness/session-cordis-contract/cordis'
import {
  sessionDomainLookupKey,
  storageKey,
  tenantDomainLookupKey,
} from '@omne-harness/sql-contract/cordis'
import { defineRow } from '../../row.ts'
import { writerGenerationOf } from '../session-storage/writer-generation.ts'
import {
  agentJournalCombination,
  combinationConfig,
  type CombinationConfig,
} from '../agent-journal/config.ts'
import { coordinatorPrincipalsOf } from '../session-adapters/coordinator.ts'

export const MESSAGE_HANDOFF_PROVIDER = Object.freeze({
  owner: '@omne-harness/session-adapters',
  name: 'message-handoff',
  revision: '1',
  digest: 'session-adapters:message-handoff/1',
})

export const sessionHandoffConfig = combinationConfig
export type SessionHandoffConfig = CombinationConfig

export function principalIdentityOf(principal: unknown): string {
  const value = principal as Principal | null | undefined
  if (value?.kind === 'system') return `system:${value.component}`
  if (value?.kind === 'acting-for-tenant') {
    const tenant = tenantCodec.encode(value.tenant)
    return `acting:${value.actor.component}@${tenant.ok ? tenant.value : 'unminted-tenant'}/${value.work.owner}:${value.work.work}`
  }
  return 'unknown-principal'
}

const INJECTS = [
  sessionWorkPrincipalsKey,
  sessionKey,
  agentAccessCheckKey,
  storageKey,
  tenantDomainLookupKey,
  sessionDomainLookupKey,
]

const plugin: Plugin.Object = {
  name: 'session-handoff',
  inject: INJECTS,
  Config: sessionHandoffConfig,
  async apply(ctx: Context, config: SessionHandoffConfig) {
    await ctx.plugin(
      createSessionMessageHandoffPlugin<unknown>({
        coordinator: coordinatorPrincipalsOf(ctx),
        principalIdentity: principalIdentityOf,
        provider: MESSAGE_HANDOFF_PROVIDER,
        writerGeneration: writerGenerationOf(ctx),
      }),
      agentJournalCombination(config.combinationVersion),
    )
  },
}

export const sessionHandoffRow = defineRow({
  row: 'session-handoff',
  implementation: 'real',
  swap: 'rerun',
  manifest: { provides: [agentMessageHandoffKey], injects: INJECTS, sameProviderGroup: null },
  lifecycle: { kind: 'none' },
  plugin,
})
