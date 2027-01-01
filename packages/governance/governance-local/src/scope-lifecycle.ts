import { z } from 'zod'
import type {
  CommitRejectReason,
  DomainRef,
  SqlIdentity,
  SqlStorage,
} from '@omne-harness/sql-contract'
import {
  GovernanceScopeSchema,
  GovernanceIdSchema,
  type GovernanceScope,
} from '@omne-harness/governance-contract'
import { closeScopeSchema, readFault, SCOPE_HANDLER, type ReadFault } from './scope.ts'
import { METADATA_PLANNER, type ControlRequest } from './activation-schema.ts'
import { GOVERNANCE_OWNER } from './migration.ts'
import { bootstrapSchema, bindingSchema, type Bootstrap } from './operation-schema.ts'
import { digest, equal, json } from './encoding.ts'
import { submitSql, type SqlSubmission } from './sql-submission.ts'
import { mutationCombinationSchema, type MutationCombination } from './registrar-execution.ts'
import { RECOVERY_HANDLER, recoveryPageSchema, recoveryPageRequestSchema } from './recovery-read.ts'
import { RELEASE_HANDLER, releasePageRequestSchema, releasePageSchema } from './release-read.ts'
import { operationReceipts } from './sql-stage-binding.ts'
import type { SqlOperationCoordinator } from './sql-coordinator.ts'
import type { GovernanceStandingCoordinator } from './standing-coordinator.ts'
import { isTerminal } from './registrar-results.ts'

export type ScopeLifecycleOptions = Readonly<{
  storage: SqlStorage
  domain: DomainRef
  metadata: MutationCombination
  scope: GovernanceScope
  epoch: string
  sql: SqlOperationCoordinator
  standing: GovernanceStandingCoordinator
}>
/** Why a scope could not be read, opened or recovered: the closed reason of the store, or what was found instead. */
export type ScopeFaultReason =
  | ReadFault
  | CommitRejectReason
  | Exclude<SqlSubmission['kind'], 'applied' | 'unavailable'>
  | 'malformed'
  | 'not-open'
  | 'operation-unread'
const unavailable = (reason: ScopeFaultReason) => ({
  kind: 'unavailable' as const,
  owner: 'governance-lifecycle',
  reason,
})
/** The reason a commit that was not applied gives; one the store did not refuse is named by how it ended. */
const reasonOf = (result: Exclude<SqlSubmission, { kind: 'applied' }>): ScopeFaultReason =>
  result.kind === 'unavailable' ? (result.reason ?? 'malformed') : result.kind

export class GovernanceScopeLifecycle {
  private readonly options: ScopeLifecycleOptions
  constructor(input: ScopeLifecycleOptions) {
    const scope = GovernanceScopeSchema.parse(input.scope)
    if (input.domain.scope.kind !== 'tenant' || input.domain.scope.tenant !== scope.tenantRef)
      throw new TypeError('Governance lifecycle requires its tenant domain')
    this.options = {
      ...input,
      scope,
      epoch: GovernanceIdSchema.parse(input.epoch),
      domain: structuredClone(input.domain),
      metadata: mutationCombinationSchema.parse(input.metadata),
    }
  }
  private command(
    operation: string,
    request: ControlRequest,
    releases: readonly SqlIdentity[] = [],
    pageKey?: unknown,
  ) {
    const { domain, metadata, scope, epoch } = this.options
    return submitSql(this.options.storage, {
      identity: {
        ...domain,
        operation,
        protocolVersion: '2',
        operationKey: digest(pageKey === undefined ? { scope, epoch } : { scope, epoch, pageKey }),
        recall: 'never',
      },
      ...metadata,
      commands: [
        { participant: METADATA_PLANNER, facts: { request: json(request) } },
        { participant: GOVERNANCE_OWNER, facts: { requestDigest: digest(request) } },
      ],
      releases,
    })
  }
  async open(previousEpoch: Bootstrap['previousEpoch']) {
    const input = bootstrapSchema.parse({
      scope: this.options.scope,
      epoch: this.options.epoch,
      previousEpoch,
    })
    const result = await this.command('governance.scope-open', { kind: 'bootstrap', input })
    if (result.kind !== 'applied') {
      const now = await this.currentlyOpen()
      return now.kind === 'opened' ? now : unavailable(reasonOf(result))
    }
    const parsed = z
      .union([
        z.strictObject({
          kind: z.literal('opened'),
          scope: GovernanceScopeSchema,
          epoch: GovernanceIdSchema,
        }),
        z.object({
          kind: z.literal('observed'),
          epoch: GovernanceIdSchema,
          state: z.enum(['open', 'closed', 'isolated']),
        }),
      ])
      .safeParse(result.response)
    if (!parsed.success) return unavailable('malformed')
    if (parsed.data.epoch !== input.epoch) return unavailable('not-open')
    if (parsed.data.kind === 'opened' && !equal(parsed.data.scope, input.scope))
      return unavailable('malformed')
    if (parsed.data.kind === 'observed' && parsed.data.state !== 'open')
      return unavailable('not-open')
    return this.currentlyOpen()
  }
  private async currentScope() {
    const observed = await this.options.storage.read({
      domain: this.options.domain,
      ...SCOPE_HANDLER,
      requestKey: digest({ scope: this.options.scope, epoch: this.options.epoch }),
      input: json(this.options.scope),
    })
    if (observed.kind !== 'read') return unavailable(readFault(observed))
    const state = z
      .object({
        scope: GovernanceScopeSchema,
        current: z
          .object({ epoch: GovernanceIdSchema, state: z.enum(['open', 'closed', 'isolated']) })
          .nullable(),
      })
      .safeParse(observed.output)
    return state.success && equal(state.data.scope, this.options.scope)
      ? { kind: 'scope' as const, current: state.data.current }
      : unavailable('malformed')
  }
  async observeEpoch() {
    const found = await this.currentScope()
    return found.kind === 'scope'
      ? { kind: 'epoch' as const, epoch: found.current?.epoch ?? null }
      : found
  }
  private async currentlyOpen() {
    const found = await this.currentScope()
    if (found.kind !== 'scope') return found
    return found.current?.state === 'open' && found.current.epoch === this.options.epoch
      ? { kind: 'opened' as const }
      : unavailable('not-open')
  }
  private async isolation() {
    const found = await this.currentScope()
    if (found.kind !== 'scope') return found
    const { current } = found
    return current === null || current.epoch !== this.options.epoch || current.state === 'closed'
      ? { kind: 'isolated' as const }
      : { kind: 'open' as const }
  }
  async isolate() {
    const before = await this.isolation()
    if (before.kind !== 'open') return before
    const pages = await this.releasable()
    if (pages === undefined) return unavailable('operation-unread')
    const input = { scope: this.options.scope, epoch: this.options.epoch }
    for (let index = 0; index < pages.length; index += 1) {
      const listed = pages[index]!
      const page = await this.releaseStanding(listed)
      const released = page.map(item => item.key)
      const releases = page.flatMap(item =>
        operationReceipts(item.sqlIdentity.transactionDomain, { scope: input.scope, ...item.key }),
      )
      const result = await this.command(
        'governance.scope-close',
        { kind: 'close-scope', input, released },
        releases,
        index === 0 ? undefined : { page: index, released },
      )
      if (result.kind !== 'applied') {
        const after = await this.isolation()
        if (after.kind !== 'isolated') return unavailable(reasonOf(result))
        if (index === pages.length - 1) return after
        const remaining = await this.releasable()
        return remaining !== undefined && remaining.every(each => each.length === 0)
          ? after
          : unavailable('operation-unread')
      }
      const parsed = closeScopeSchema
        .extend({ kind: z.enum(['closed', 'obsolete']) })
        .safeParse(result.response)
      if (!parsed.success || !equal({ scope: parsed.data.scope, epoch: parsed.data.epoch }, input))
        return unavailable('malformed')
    }
    return { kind: 'isolated' as const }
  }
  private async releaseStanding(page: z.infer<typeof releasePageSchema>['items']) {
    const kept: typeof page = []
    for (const item of page)
      if (item.standing === null || (await this.options.standing.release(item.standing)))
        kept.push(item)
    return kept
  }
  private async releasable() {
    const { scope, storage, domain, epoch } = this.options
    const pages: z.infer<typeof releasePageSchema>['items'][] = []
    let after: z.infer<typeof releasePageRequestSchema>['after'] = null
    do {
      const input = releasePageRequestSchema.parse({ scope, after })
      const response = await storage.read({
        domain,
        ...RELEASE_HANDLER,
        requestKey: digest({ input, epoch }),
        input: json(input),
      })
      if (response.kind !== 'read') return undefined
      const parsed = releasePageSchema.safeParse(response.output)
      if (!parsed.success || !equal(parsed.data, response.output)) return undefined
      pages.push(parsed.data.items)
      after = parsed.data.next
    } while (after !== null)
    return pages
  }
  recoverPage(after: z.infer<typeof recoveryPageRequestSchema>['after'] = null) {
    return this.recover('own', after)
  }
  recoverHistoricalPage(after: z.infer<typeof recoveryPageRequestSchema>['after'] = null) {
    return this.recover('historical', after)
  }
  private async recover(
    mode: 'own' | 'historical',
    after: z.infer<typeof recoveryPageRequestSchema>['after'],
  ) {
    const { scope, storage, domain } = this.options
    const input = recoveryPageRequestSchema.parse({ scope, after, limit: 64 })
    const response = await storage.read({
      domain,
      ...RECOVERY_HANDLER,
      requestKey: digest(input),
      input: json(input),
    })
    if (response.kind !== 'read') return unavailable(readFault(response))
    const parsed = recoveryPageSchema.safeParse(response.output)
    if (!parsed.success || !equal(parsed.data, response.output)) return unavailable('malformed')
    if (mode === 'historical' && parsed.data.currentEpoch !== this.options.epoch)
      return unavailable('not-open')
    let unsettled = 0
    for (const item of parsed.data.items) {
      const own = item.acceptedEpoch === this.options.epoch
      if (own !== (mode === 'own')) continue
      const outcome = await this.recoverOperation(item)
      if (outcome === 'unavailable') return unavailable('operation-unread')
      if (outcome === 'pending') unsettled++
    }
    return { kind: 'page' as const, next: parsed.data.next, unsettled }
  }
  private async recoverOperation(item: z.infer<typeof recoveryPageSchema>['items'][number]) {
    const { scope, sql } = this.options
    if (!equal(item.key.scope, scope)) return 'unavailable'
    const parsed = bindingSchema.safeParse({
      ref: item.key,
      requestDigest: item.requestDigest,
    })
    if (!parsed.success) return 'unavailable'
    const binding = parsed.data
    const current = await sql.observe(binding)
    if (current.kind !== 'found') return 'unavailable'
    if (current.record.epoch !== item.acceptedEpoch) return 'unavailable'
    await sql.executeControl(binding, { kind: 'seal', binding })
    const terminal = await sql.observe(binding)
    if (terminal.kind !== 'found' || !isTerminal(terminal.record)) return 'pending'
    const settled = await this.options.standing.settle(binding)
    return settled.kind === 'settled' || settled.kind === 'unplanned' ? 'settled' : 'pending'
  }
}
