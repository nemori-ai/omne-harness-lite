import type { Context } from '@deepseek-ai/cordis'
import { createAgentCompactionCustodyEvidence } from '@omne-harness/agent'
import type {
  AgentAccessCheck,
  AgentReceivedRecords,
  CompactionInputReader,
  CompactionProviderBinding,
  CompactionReply,
  CompactionRequest,
  Access,
} from '@omne-harness/agent-contract'
import {
  agentAccessCheckKey,
  agentCompactionInputsKey,
  agentCompactionKey,
  agentReceivedRecordsKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import {
  createCompactionSqlStore,
  type CompactionExecutor,
  type CompactionStore,
} from '@omne-harness/context-compaction'
import {
  createContextCompactionPlugin,
  type CompactionPluginInput,
} from '@omne-harness/context-compaction/cordis'
import type { PrincipalIssuer } from '@omne-harness/identity'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { fail, failureWords, succeed } from '@omne-harness/operation-result'
import type { SqlStorage } from '@omne-harness/sql-contract'
import { storageKey } from '@omne-harness/sql-contract/cordis'
import { COMPACTION_COMPONENT, COMPACTION_WORK_OWNER } from '../../model/principals.ts'
import { localityKey, type Locality } from '../../locality/index.ts'
import { defineRow } from '../../row.ts'

/** The standing a provider works on a task with: it acts for the tenant of the task, and its work is the task. */
export type CompactionStanding = (request: CompactionRequest) => CompactionReply<Access<unknown>>

function standingOf(ctx: Context): CompactionStanding {
  const issuer = ctx.get(principalIssuerKey) as PrincipalIssuer
  const actor = issuer.issueSystem({ component: COMPACTION_COMPONENT })
  if ('failure' in actor) throw new Error('context-compaction: cannot issue provider principal')
  return async request => {
    const { tenant, task } = request.ref
    const work = { owner: COMPACTION_WORK_OWNER, work: task }
    const issued = issuer.issueActingForTenant({ actor: actor.ok, tenant, work })
    return 'failure' in issued
      ? fail({
          kind: 'unavailable',
          dependency: 'principal-issuer',
          diagnostic: issued.failure.reason,
        })
      : succeed({ principal: issued.ok, tenant })
  }
}

export type ContextCompactionRowInput = Readonly<{
  binding: CompactionProviderBinding
  inject: readonly string[]
  provides?: readonly string[]
  Config?: NonNullable<CompactionPluginInput['Config']>
  executor(
    ctx: Context,
    store: CompactionStore,
    standing: CompactionStanding,
    config: unknown,
  ): Promise<CompactionExecutor> | CompactionExecutor
}>

/** A task is reconciled by the process that holds its tenant; that process looks again when another commits. */
export function heldTenants(ctx: Context) {
  const held: { locality: Locality | undefined } = { locality: undefined }
  const wakes = new Set<() => void>()
  ctx.inject([localityKey], child => {
    const locality = child.get(localityKey) as Locality
    if (locality.selfSlot() === undefined) return
    child.effect(() => {
      const job = locality.job('context-compaction', () => {
        for (const wake of wakes) wake()
      })
      held.locality = locality
      return () => {
        held.locality = undefined
        job.withdraw()
      }
    }, 'context-compaction.held')
  })
  return {
    async mine(ref: Readonly<{ tenant: Parameters<typeof tenantCodec.encode>[0] }>) {
      const tenant = tenantCodec.encode(ref.tenant)
      return held.locality === undefined || !tenant.ok || held.locality.ownsTenant(tenant.value)
    },
    follow(wake: () => void) {
      wakes.add(wake)
      return () => void wakes.delete(wake)
    },
  }
}

export function createContextCompactionRow(input: ContextCompactionRowInput) {
  const inject = [
    ...new Set([
      principalIssuerKey,
      storageKey,
      agentAccessCheckKey,
      agentReceivedRecordsKey,
      agentCompactionInputsKey,
      ...input.inject,
    ]),
  ]
  return defineRow({
    row: 'context-compaction',
    implementation: 'real',
    swap: 'rerun',
    manifest: {
      provides: [agentCompactionKey, ...(input.provides ?? [])],
      injects: inject,
      sameProviderGroup: null,
    },
    lifecycle: { kind: 'none' },
    plugin: createContextCompactionPlugin({
      inject,
      holding: heldTenants,
      ...(input.Config === undefined ? {} : { Config: input.Config }),
      async create(ctx, config) {
        const storage = ctx.get(storageKey) as SqlStorage
        const access = ctx.get(agentAccessCheckKey) as AgentAccessCheck<unknown>
        const received = ctx.get(agentReceivedRecordsKey) as AgentReceivedRecords<unknown>
        const store = await createCompactionSqlStore(storage)
        if ('failure' in store)
          throw new Error(`compaction storage unavailable: ${store.failure.kind}`)
        const custody = createAgentCompactionCustodyEvidence(received)
        const inputs = ctx.get(agentCompactionInputsKey) as CompactionInputReader<unknown>
        const standing = standingOf(ctx)
        return {
          ...input.binding,
          store: store.ok,
          executor: await input.executor(ctx, store.ok, standing, config),
          async input(request) {
            const access = await standing(request)
            if ('failure' in access)
              return fail({
                kind: 'unavailable',
                owner: 'context-compaction',
                diagnostic: `no standing to read the input: ${failureWords(access.failure)}`,
              })
            return inputs.read({ ...access.ok, reference: request.input })
          },
          async authorize(given) {
            const { authority, task, requestDigest } = given.ref
            const decision = await access.check({
              access: given,
              operation: `compaction.${given.operation}`,
              target: { kind: 'compaction', task: { authority, task, requestDigest } },
            })
            if (decision.kind === 'allowed') return succeed(undefined)
            return decision.kind === 'denied'
              ? fail({ kind: 'denied', action: `compaction.${given.operation}` })
              : fail({
                  kind: 'unavailable',
                  dependency: 'agent-access-check',
                  diagnostic: decision.diagnostic,
                })
          },
          async custody(given) {
            const verified = await custody.verify(given)
            return 'failure' in verified ? verified : succeed(undefined)
          },
        }
      },
    }),
  })
}
