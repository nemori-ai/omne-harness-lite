import type { Context } from '@deepseek-ai/cordis'
import type { LoopSelection } from '@omne-harness/agent-contract'
import { LoopSelectionService } from '@omne-harness/agent-cordis-contract/cordis'
import { succeed } from '@omne-harness/operation-result'
import { loopSelection } from '@omne-harness/session-contract'
import { sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import {
  sessionDomainLookupKey,
  storageKey,
  tenantDomainLookupKey,
} from '@omne-harness/sql-contract/cordis'
import { runOfExecution } from '../session-adapters/run-of-execution.ts'

export const SELECTION_OWNER = 'agent-loops'

/** Agent's choose-a-loop port: the session of the execution, as its coordinator reads it now. */
export class LoopSelectionImpl extends LoopSelectionService<unknown> {
  readonly read: LoopSelection<unknown>['read']
  constructor(ctx: Context) {
    super(ctx)
    const work = () =>
      ctx.intercept(sessionKey, { caller: 'maintainer' }).get(sessionKey, false)?.work
    this.read = async input => {
      const located = await runOfExecution(
        {
          storage: ctx.get(storageKey, false) ?? undefined,
          tenantDomainLookup: ctx.get(tenantDomainLookupKey, false) ?? undefined,
          sessionDomains: ctx.get(sessionDomainLookupKey, false) ?? undefined,
          readWork: session =>
            work()?.readWork({ principal: input.principal, tenant: input.tenant, session }),
        },
        {
          tenant: input.tenant,
          execution: input.execution,
          action: 'read-loop',
          owner: SELECTION_OWNER,
        },
      )
      if ('failure' in located) return located
      const name = loopSelection(located.ok.snapshot)
      return succeed(name === null ? { kind: 'none' } : { kind: 'named', name })
    }
  }
}
