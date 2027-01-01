import { fail, succeed } from '@omne-harness/operation-result'
import {
  CALL_RECORD_KEY,
  type CallRecord,
  type LedgerDomain,
  type ToolAccessGuard,
  type ToolLedgerStore,
} from '@omne-harness/tool'
import {
  decodeToolCallId,
  encodeToolInvocationRef,
  type ForwardedCall,
  type ToolRuntime,
} from '@omne-harness/tool-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import { TOOL_FORWARDING_OWNER } from './invocation-forwarding.ts'

const PAGE = 100

const unavailable = (diagnostic: string) =>
  fail({ kind: 'unavailable' as const, dependency: 'ledger-store', diagnostic })

/** The calls forwarded under a scope that still go on and whose parents ended. It reads what the ledger still has work on, and nothing of the past. */
export function createForwardedCalls<P>(
  store: Pick<ToolLedgerStore, 'scanPending' | 'readRecord'>,
  guard: ToolAccessGuard<P>,
): NonNullable<ToolRuntime<P, ContentBlock>['forwarded']> {
  type Tenant = LedgerDomain['tenant']
  const recordOf = async (tenant: Tenant, call: CallRecord['call']) => {
    const read = await store.readRecord({ kind: 'call', tenant, call }, CALL_RECORD_KEY)
    if (read.kind !== 'complete') throw new Error(read.diagnostic)
    return read.record?.kind === 'call' ? read.record.call : null
  }
  const isLeft = async (record: CallRecord, scope: string): Promise<boolean> => {
    const { consumer, requesterScope } = record.request
    if (consumer.owner !== TOOL_FORWARDING_OWNER || requesterScope.ref !== scope) return false
    if (record.state.phase === 'settled') return false
    const parent = decodeToolCallId(consumer.work)
    if ('failure' in parent) return false
    return ((await recordOf(record.tenant, parent.ok))?.state.phase ?? 'settled') === 'settled'
  }
  return async ({ principal, tenant, scope }) => {
    const found: ForwardedCall[] = []
    try {
      for (let after: CallRecord['call'] | null = null; ;) {
        const at = after === null ? null : { tenant, call: after }
        const page = await store.scanPending({ tenant, after: at, limit: PAGE })
        if (page.kind !== 'page') return unavailable('the calls that still go on cannot be listed')
        for (const { call } of page.calls) {
          const record = await recordOf(tenant, call)
          if (record === null || !(await isLeft(record, scope))) continue
          const verdict = await guard.qualify({ principal, tenant, call, action: 'lookup' })
          if (verdict.kind === 'unavailable') return unavailable(verdict.diagnostic)
          const reference = encodeToolInvocationRef({ tenant, call, admission: record.admission })
          if (verdict.kind === 'allowed' && 'ok' in reference)
            found.push({ reference: reference.ok, state: record.state })
        }
        const last = page.calls.at(-1)
        if (!page.more || last === undefined) return succeed(found)
        after = last.call
      }
    } catch {
      return unavailable('the calls that still go on cannot be read')
    }
  }
}
