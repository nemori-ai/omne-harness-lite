import assert from 'node:assert/strict'
import type { ToolUsageFact } from '@omne-harness/tool-contract/provider'
import type { LedgerDomain } from './ledger-store.ts'
import type { LedgerStoreCase, StoreCaseDependencies } from './testing-ledger-store-types.ts'
import { batch, callId, storeDomain } from './testing-ledger-values.ts'

export function usageCases(deps: StoreCaseDependencies): readonly LedgerStoreCase[] {
  const { tenant } = storeDomain(deps)
  const call = callId('call-usage')
  const domain: LedgerDomain = { kind: 'call', tenant, call }
  const held = {
    call,
    consumer: { owner: 'conformance', work: 'work', position: 'p', purpose: 'tool-result' },
    tool: 'conformance',
    start: null,
    outcome: { kind: 'completed' },
    account: { revision: '1' },
  } as unknown as ToolUsageFact
  const page = (facts: readonly ToolUsageFact[]) => ({
    kind: 'page',
    facts,
    undated: 0,
    more: false,
  })
  return [
    {
      name: 'usage.of-a-call-outlives-the-drop',
      clause: 'G1',
      run: async ({ store }) => {
        const mine = { tenant, call }
        assert.deepEqual(await store.usage(mine), page([]), 'a call never settled has no row')
        await store.commit({ ...batch(domain, []), writes: [{ kind: 'usage', fact: held }] })
        assert.deepEqual(await store.usage(mine), page([held]))
        await store.commit({ ...batch(domain, [], '1', '0'), writes: [{ kind: 'drop' }] })
        assert.deepEqual(await store.usage(mine), page([held]), 'the row outlives the records')
        const other = deps.tenant(`org_${'2'.repeat(26)}`, `acc_${'1'.repeat(26)}`)
        assert.deepEqual(
          await store.usage({ call, tenant: other }),
          page([]),
          'the same call of another tenant has no row',
        )
      },
    },
  ]
}
