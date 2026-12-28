import type { Context } from '@deepseek-ai/cordis'
import type { LoopSelection } from '@omne-harness/agent-contract'
import { LoopSelectionService } from '@omne-harness/agent-cordis-contract/cordis'
import { succeed } from '@omne-harness/operation-result'
import { runLoopSelection, type SessionLoopSelection } from '@omne-harness/session-contract'
import { sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import {
  sessionDomainLookupKey,
  storageKey,
  tenantDomainLookupKey,
} from '@omne-harness/sql-contract/cordis'
import { notOfCalls } from '../session-access/loops.ts'
import { runOfExecution, type RunOfExecution } from '../session-adapters/run-of-execution.ts'

export const SELECTION_OWNER = 'agent-loops'

/** The loop the Run of the execution took when it started; the selection now while that Run kept none. */
export const selectionOfRun = ({ snapshot, run }: RunOfExecution): SessionLoopSelection =>
  notOfCalls(runLoopSelection(snapshot, run), snapshot)

/** Agent's choose-a-loop port: the loop the Run of the execution started on, as its coordinator recorded it. */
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
      return succeed(selectionOfRun(located.ok))
    }
  }
}
