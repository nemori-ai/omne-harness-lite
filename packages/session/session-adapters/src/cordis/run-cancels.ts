import type { Context } from '@deepseek-ai/cordis'
import type { Failure, RunCancelAnswer, RunCancels } from '@omne-harness/agent-contract'
import { RunCancelsService } from '@omne-harness/agent-cordis-contract/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  deriveSessionOperation,
  type SessionFaces,
  type SessionFailure,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import {
  sessionDomainLookupKey,
  storageKey,
  tenantDomainLookupKey,
} from '@omne-harness/sql-contract/cordis'
import { sessionOfExecution, type ExecutionIndex } from './execution-session.ts'

const OWNER = 'session-adapters/run-cancels'
const LOGGER = 'session-adapters/run-cancels'
const denied: Failure = { kind: 'denied', action: 'cancel-run' }
const unavailable = (diagnostic: string): Failure => ({
  kind: 'unavailable',
  owner: OWNER,
  diagnostic,
})

type Ports<P> = ExecutionIndex &
  Readonly<{
    readWork(
      access: Readonly<{ principal: P; tenant: TenantId; session: SessionId }>,
    ): Promise<Outcome<WorkSnapshot, SessionFailure>>
    cancelRun: SessionFaces<P>['work']['cancelRun']
  }>

const fromSession = (failure: SessionFailure, what: string): Failure =>
  failure.kind === 'denied' ? denied : unavailable(`${what} answered ${failure.kind}`)

// The coordinator asks to cancel the Run the execution advances, with an operation its stop derives, so a second ask
// is the first one; a Run already ended, or advanced by another execution now, has nothing left to cancel.
function createRunCancels<P>(ports: Ports<P>): RunCancels<P> {
  return {
    async request(input) {
      const { principal, tenant, execution } = input
      const encoded = tenantCodec.encode(tenant)
      if (!encoded.ok) return fail(denied)
      const found = await sessionOfExecution(ports, encoded.value, execution)
      if ('failure' in found)
        return fail(
          found.failure.kind === 'absent' ? denied : unavailable(found.failure.diagnostic),
        )
      const access = { principal: principal as P, tenant, session: found.ok }
      const work = await ports.readWork(access)
      if ('failure' in work) return fail(fromSession(work.failure, 'the Session snapshot'))
      const { run } = work.ok
      if (run.kind !== 'active' || run.execution.execution !== execution)
        return succeed<RunCancelAnswer>('ended')
      const stop = String(input.operation)
      const operation = deriveSessionOperation({ kind: 'agent-cancel', run: run.run, stop })
      const asked = await ports.cancelRun({
        ...access,
        operation,
        run: run.run,
        urgency: 'graceful',
      })
      if ('failure' in asked) return fail(fromSession(asked.failure, 'the Run cancel'))
      return succeed<RunCancelAnswer>(asked.ok.answer.kind === 'requested' ? 'requested' : 'ended')
    },
  }
}

class SessionRunCancels extends RunCancelsService<unknown> {
  readonly request: RunCancels<unknown>['request']
  constructor(ctx: Context, cancels: RunCancels<unknown>) {
    super(ctx)
    this.request = cancels.request
  }
}

export function createSessionRunCancelsPlugin() {
  return {
    name: 'session-run-cancels',
    inject: {
      [storageKey]: null,
      [tenantDomainLookupKey]: null,
      [sessionKey]: { caller: 'coordinator' as const },
    },
    apply(ctx: Context) {
      let stopped = false
      const session = ctx[sessionKey]
      const logger = ctx.logger(LOGGER)
      // Present when the assembly keeps owner domains apart; its row waits for the lookup.
      const sessionDomainLookup = ctx.get(sessionDomainLookupKey, false)
      const cancels = createRunCancels<unknown>({
        storage: ctx[storageKey],
        tenantDomainLookup: ctx[tenantDomainLookupKey],
        ...(sessionDomainLookup === undefined ? {} : { sessionDomainLookup }),
        readWork: access => session.work.readWork(access),
        cancelRun: input => session.work.cancelRun(input),
      })
      new SessionRunCancels(ctx, {
        async request(input) {
          if (stopped) return fail(unavailable('the Run cancel provider has stopped'))
          try {
            return await cancels.request(input)
          } catch (cause) {
            logger.error(`a dependency threw: ${String(cause)}`)
            return fail(unavailable(`a dependency threw: ${String(cause)}`))
          }
        },
      })
      ctx.effect(() => () => {
        stopped = true
      })
    },
  }
}
