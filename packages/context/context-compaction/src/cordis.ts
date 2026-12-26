import type { Context, Plugin } from '@deepseek-ai/cordis'
import type { ContextCompaction } from '@omne-harness/agent-contract'
import { ContextCompactionService } from '@omne-harness/agent-cordis-contract/cordis'
import type { CompactionTaskRef } from '@omne-harness/agent-contract'
import { canonical } from './evidence.ts'
import { createContextCompaction, type CompactionProviderOptions } from './provider.ts'

export type CompactionHolding = Readonly<{
  mine(ref: CompactionTaskRef): Promise<boolean>
  follow(wake: () => void): () => void
}>

export type CompactionPluginInput = Readonly<{
  inject: readonly string[]
  Config?: NonNullable<Plugin.Object['Config']>
  create(ctx: Context, config: unknown): Promise<CompactionProviderOptions<unknown>>
  holding?(ctx: Context): CompactionHolding
  pollMs?: number
  pageSize?: number
}>

/** The application supplies storage, authorization and an executor independently. */
export function createContextCompactionPlugin(input: CompactionPluginInput): Plugin.Object {
  const pollMs = input.pollMs ?? 1000
  const pageSize = input.pageSize ?? 32
  if (
    !Number.isSafeInteger(pollMs) ||
    pollMs < 1 ||
    !Number.isSafeInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 1000
  )
    throw new RangeError('Compaction polling and page limits must be positive safe integers')
  return {
    name: 'context-compaction',
    inject: [...input.inject],
    ...(input.Config === undefined ? {} : { Config: input.Config }),
    async apply(ctx: Context, config: unknown) {
      const options = await input.create(ctx, config)
      const provider = createContextCompaction(options)
      const holding = input.holding?.(ctx)
      let closed = false
      let running = false
      let timer: ReturnType<typeof setTimeout> | null = null
      let after: string | null = null
      // A pass reads every page once. It is followed by another only while there is work: a task
      // that was pending, a page that could not be read, or an admission that came meanwhile.
      let owed = false
      let asked = false
      const logger = ctx.logger('context-compaction')
      // What keeps failing is retried every poll; its cause is logged when it changes.
      const causes = new Map<string, string>()
      const report = (what: string, cause: string | null) => {
        if (cause === null) causes.delete(what)
        else if (causes.get(what) !== cause) {
          causes.set(what, cause)
          logger.warn('%s: %s', what, cause)
        }
      }
      function schedule(delay: number) {
        if (closed) return
        if (running) {
          asked = true
          return
        }
        if (timer !== null) clearTimeout(timer)
        timer = setTimeout(() => {
          timer = null
          void pump()
        }, delay)
        timer.unref()
      }
      async function pump() {
        if (closed || running) return
        running = true
        let failed = false
        try {
          const page = await options.store.pending({
            authority: options.authority,
            after,
            limit: pageSize,
          })
          if ('failure' in page) {
            report('pending compaction tasks unreadable', canonical(page.failure))
            failed = true
            return
          }
          report('pending compaction tasks unreadable', null)
          after = page.ok.next
          for (const ref of page.ok.refs) {
            if (closed) break
            if (holding !== undefined && !(await holding.mine(ref))) continue
            owed = true
            const result = await provider.reconcile(ref)
            report(
              `compaction task ${ref.task} did not advance`,
              'failure' in result ? canonical(result.failure) : null,
            )
          }
        } catch (error) {
          logger.error('compaction reconciliation threw: %s', String(error))
          failed = true
        } finally {
          running = false
          const soon = asked || (after !== null && !failed)
          const again = soon || owed || failed
          asked = false
          if (after === null) owed = false
          if (again) schedule(soon ? 0 : pollMs)
        }
      }
      class BoundService extends ContextCompactionService<unknown> {
        readonly admit: ContextCompaction<unknown>['admit'] = async request => {
          const result = await provider.service.admit(request)
          if ('ok' in result) schedule(0)
          return result
        }
        readonly settled = provider.service.settled
        readonly inspect = provider.service.inspect
        readonly cancel: ContextCompaction<unknown>['cancel'] = async request => {
          const result = await provider.service.cancel(request)
          if ('ok' in result) schedule(0)
          return result
        }
        readonly acknowledge = provider.service.acknowledge
      }
      new BoundService(ctx)
      if (holding !== undefined)
        ctx.effect(
          () =>
            holding.follow(() => {
              provider.look()
              schedule(0)
            }),
          'compaction.holding',
        )
      ctx.effect(() => () => {
        provider.withdraw()
        closed = true
        if (timer !== null) clearTimeout(timer)
        // An already-started reconciliation can persist its outcome. Unloading never
        // claims that provider-owned external work has physically stopped.
      })
      schedule(0)
    },
  }
}
