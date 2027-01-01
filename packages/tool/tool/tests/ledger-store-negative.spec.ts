import assert from 'node:assert/strict'
import { recordKey } from '../src/ledger-store.ts'
import { describe, it } from 'vitest'
import type { ConformanceCase } from '@omne-harness/tool-contract/testing'
import { runConformanceCase } from '@omne-harness/tool-contract/testing'
import {
  createMemoryToolLedgerStoreFixture,
  toolLedgerStoreConformance,
  toolLedgerStoreCompositionConformance,
  type ToolLedgerStoreControls,
  type ToolLedgerStoreFixture,
} from '@omne-harness/tool/testing'
import {
  aliasInput,
  aliasOutput,
  collapseDomains,
  ignoreCas,
  firstPageOnly,
  lateWithoutCas,
  neverUnmark,
  oldPartialApply,
  readMap,
  separateMarker,
  shallowOutput,
  stateUsesDomainRevision,
  withoutOperations,
  wrappedFixture,
} from './ledger-store-negative-values.ts'

function control(
  change: (fixture: ToolLedgerStoreFixture) => ToolLedgerStoreControls,
): ToolLedgerStoreFixture {
  const fixture = createMemoryToolLedgerStoreFixture()
  return { ...fixture, controls: { ...fixture.controls, ...change(fixture) } }
}
const noFault = () => {}
const negatives = [
  {
    name: 'store.record-snapshot',
    fixture: () =>
      wrappedFixture(store => ({
        ...store,
        readRecord: domain => store.readRecord(domain, 'host:absent'),
      })),
    message: 'Expected values to be strictly',
  },
  {
    name: 'store.record-cas-other-key',
    fixture: ignoreCas,
    message: 'Expected values to be strictly',
  },
  {
    name: 'store.record-isolation',
    fixture: collapseDomains,
    message: 'Expected values to be strictly',
  },
  {
    name: 'store.record-unavailable',
    fixture: () => control(() => ({ readUnavailable: noFault })),
    message: 'Expected values to be strictly',
  },
  {
    name: 'store.snapshot',
    fixture: () =>
      readMap(read =>
        read.kind === 'complete' ? { ...read, records: read.records.slice(0, 1) } : read,
      ),
    message: 'read must include the complete committed batch',
  },
  {
    name: 'store.ordered-writes',
    fixture: () =>
      wrappedFixture(store => ({
        ...store,
        commit: input =>
          input.writes.length === 0 ? Promise.resolve({ kind: 'committed' }) : store.commit(input),
      })),
    message: 'empty writes must set the supplied revision',
  },
  {
    name: 'store.cas',
    fixture: ignoreCas,
    message: 'replayed CAS must conflict with current revision',
  },
  {
    name: 'store.concurrent-cas',
    fixture: ignoreCas,
    message: 'concurrent CAS must have exactly one winner',
  },
  {
    name: 'store.partitions',
    fixture: collapseDomains,
    message: 'domain identities must not share records or revision',
  },
  {
    name: 'store.input-copy',
    fixture: aliasInput,
    message: 'committed values must not alias caller input',
  },
  {
    name: 'store.output-copy',
    fixture: aliasOutput,
    message: 'read values must not alias stored records',
  },
  {
    name: 'store.read-unavailable',
    fixture: () => control(() => ({ readUnavailable: noFault })),
    message: 'armed read must answer unavailable',
  },
  {
    name: 'store.commit-unavailable',
    fixture: () =>
      control(f => ({
        commitUnavailable: async () => {
          assert.ok(f.controls.unknownDropped)
          await f.controls.unknownDropped()
        },
      })),
    message: 'armed commit must answer unavailable',
  },
  {
    name: 'store.unknownApplied',
    fixture: () =>
      control(f => ({
        unknownApplied: async () => {
          assert.ok(f.controls.unknownDropped)
          await f.controls.unknownDropped()
        },
      })),
    message: 'fault must preserve the declared complete applied or dropped outcome',
  },
  {
    name: 'store.unknownDropped',
    fixture: () =>
      control(f => ({
        unknownDropped: async () => {
          assert.ok(f.controls.unknownApplied)
          await f.controls.unknownApplied()
        },
      })),
    message: 'fault must preserve the declared complete applied or dropped outcome',
  },
  {
    name: 'store.throwApplied',
    fixture: () =>
      control(f => ({
        throwApplied: async () => {
          assert.ok(f.controls.unknownDropped)
          await f.controls.unknownDropped()
        },
      })),
    message: 'armed applied commit must throw',
  },
  {
    name: 'store.delayed-land',
    fixture: () =>
      control(f => ({
        delayed: {
          arm: async () => {
            await f.controls.unknownDropped?.()
          },
          land: noFault,
        },
      })),
    message: 'uncontested delayed commit must land completely',
  },
  {
    name: 'store.delayed-fence',
    fixture: lateWithoutCas,
    message: 'delayed commit must recheck expected after a fence',
  },
  {
    name: 'store.rejected-copy',
    fixture: oldPartialApply,
    message: 'rejected batch must preserve every record and the revision',
  },
  {
    name: 'store.pending-marker',
    fixture: neverUnmark,
    message: 'pending: false must delete it',
  },
  {
    name: 'store.pending-conflict',
    fixture: () => separateMarker('before'),
    message: 'a conflict must keep the marker',
  },
  {
    name: 'store.pending-commitUnavailable',
    fixture: () => separateMarker('before'),
    message: 'the marker must land exactly when the records land',
  },
  {
    name: 'store.pending-unknownDropped',
    fixture: () => separateMarker('before'),
    message: 'the marker must land exactly when the records land',
  },
  {
    name: 'store.pending-unknownApplied',
    fixture: () => separateMarker('answered'),
    message: 'the marker must land exactly when the records land',
  },
  {
    name: 'store.pending-delayed',
    fixture: () => separateMarker('before'),
    message: 'a held delete must stay invisible',
  },
  {
    name: 'store.pending-pages',
    fixture: firstPageOnly,
    message: 'every marked call once',
  },
  {
    name: 'store.asserts-hold',
    fixture: () =>
      wrappedFixture(store => ({
        ...store,
        commit: input =>
          (input.asserts ?? []).length > 0
            ? Promise.resolve({ kind: 'conflict', current: input.expected })
            : store.commit(input),
      })),
    message: 'a commit whose assertion holds must commit',
  },
  {
    name: 'store.asserts-conflict',
    fixture: () =>
      wrappedFixture(store => ({
        ...store,
        commit: input => store.commit({ ...input, asserts: [] }),
      })),
    message: 'a commit with one failed assertion must conflict',
  },
  {
    name: 'store.asserts-same-tenant',
    fixture: () =>
      wrappedFixture(store => ({
        ...store,
        commit: input => store.commit({ ...input, asserts: [] }),
      })),
    message: 'an assertion on another tenant is refused',
  },
  {
    name: 'ledger.idempotency',
    fixture: withoutOperations,
    message: 'same-input retry must recall admission',
  },
  {
    name: 'ledger.input-conflict',
    fixture: withoutOperations,
    message: 'same-operation different-input retry must be a business conflict',
  },
  {
    name: 'ledger.state-revision',
    fixture: stateUsesDomainRevision,
    message: 'valid state expected must succeed after domain revision advances',
  },
  {
    name: 'ledger.unknownApplied',
    fixture: () => control(() => ({ unknownApplied: noFault })),
    message: 'uncertain admission must not report success',
  },
  {
    name: 'ledger.throwApplied',
    fixture: () => control(() => ({ throwApplied: noFault })),
    message: 'uncertain admission must not report success',
  },
  {
    name: 'ledger.unknownDropped',
    fixture: () =>
      control(f => ({
        unknownDropped: async () => {
          assert.ok(f.controls.unknownApplied)
          await f.controls.unknownApplied()
        },
      })),
    message: 'dropped original operation must be reliably excluded',
  },
  {
    name: 'ledger.delayed-fresh-retry',
    fixture: lateWithoutCas,
    message: 'late old commit must not cross a successful fence',
  },
  {
    name: 'ledger.fence-unknownDropped',
    fixture: () => control(() => ({ unknownDropped: noFault })),
    message: 'unknown fence cannot justify a negative answer',
  },
  {
    name: 'ledger.fence-commitUnavailable',
    fixture: () => control(() => ({ commitUnavailable: noFault })),
    message: 'unavailable fence must fail the query',
  },
  {
    name: 'due.schedule-lands-with-commit',
    fixture: () =>
      wrappedFixture(store => ({
        ...store,
        due: (tenant, _now, limit) => store.due(tenant, '9999-12-31T00:00:00.000Z' as never, limit),
      })),
    message: 'nothing is due before its instant',
  },
  {
    name: 'due.conflict-schedules-nothing',
    fixture: () =>
      wrappedFixture(store => ({
        ...store,
        commit: async input => {
          const result = await store.commit(input)
          if (result.kind !== 'conflict') return result
          await store.commit({
            ...input,
            expected: result.current,
            revision: `${Number(result.current) + 1}` as never,
            writes: input.writes.filter(write => write.kind === 'schedule'),
          })
          return result
        },
      })),
    message: 'Expected values to be strictly',
  },
  {
    name: 'due.reschedule-replaces-and-unschedule-removes',
    fixture: () =>
      wrappedFixture(store => ({
        ...store,
        commit: input =>
          store.commit({
            ...input,
            writes: input.writes.filter(write => write.kind !== 'unschedule'),
          }),
      })),
    message: 'Expected values to be strictly',
  },
  {
    name: 'due.keys-are-per-domain-and-per-tenant',
    fixture: () =>
      wrappedFixture(store => {
        let first: Parameters<typeof store.due>[0] | undefined
        return {
          ...store,
          due: (tenant, now, limit) => {
            first ??= tenant
            return store.due(first, now, limit)
          },
        }
      }),
    message: 'another tenant sees nothing',
  },
  {
    name: 'usage.of-a-call-outlives-the-drop',
    fixture: () =>
      wrappedFixture(store => {
        let first: Parameters<typeof store.due>[0] | undefined
        return {
          ...store,
          usage: query => {
            first ??= query.tenant
            return store.usage({ ...query, tenant: first })
          },
        }
      }),
    message: 'the same call of another tenant has no row',
  },
  {
    name: 'due.lost-answer-leaves-index-committed',
    fixture: () =>
      control(f => ({
        unknownApplied: async () => {
          assert.ok(f.controls.unknownDropped)
          await f.controls.unknownDropped()
        },
      })),
    message: 'Expected values to be strictly',
  },
  {
    name: 'drop.leaves-the-domain-as-never-committed',
    fixture: () =>
      wrappedFixture(store => ({
        ...store,
        commit: async input => {
          if (!input.writes.some(write => write.kind === 'drop')) return store.commit(input)
          const read = await store.read(input.domain)
          assert.ok(read.kind === 'complete')
          return store.commit({
            ...input,
            revision: `${Number(input.expected) + 1}` as never,
            writes: read.records.map(record => ({ kind: 'delete', key: recordKey(record) })),
          })
        },
      })),
    message: 'Expected values to be strictly',
  },
  {
    name: 'drop.is-the-only-write-and-resets-the-revision',
    fixture: () =>
      wrappedFixture(store => ({
        ...store,
        commit: input =>
          input.writes.some(write => write.kind === 'drop') && input.writes.length > 1
            ? store.commit({
                ...input,
                revision: `${Number(input.expected) + 1}` as never,
                writes: input.writes.filter(write => write.kind !== 'drop'),
              })
            : store.commit(input),
      })),
    message: 'a drop with another write is refused',
  },
] satisfies readonly Readonly<{
  name: string
  fixture(): ToolLedgerStoreFixture
  message: string
}>[]

const checks = [...toolLedgerStoreConformance(), ...toolLedgerStoreCompositionConformance()]
function findCase(name: string): ConformanceCase<ToolLedgerStoreFixture> {
  const check = checks.find(item => item.name === name)
  assert.ok(check, `case ${name} must be public`)
  return check
}
describe('each public case detects its targeted defect', () => {
  for (const negative of negatives)
    it(negative.name, async () => {
      const fixture = negative.fixture()
      try {
        await assert.rejects(
          () => runConformanceCase(findCase(negative.name), fixture),
          error => {
            assert.ok(
              error instanceof assert.AssertionError,
              `target must fail by AssertionError, received ${String(error)}`,
            )
            assert.ok(
              error.message.includes(negative.message),
              `expected target ${negative.message}, received ${error.message}`,
            )
            return true
          },
        )
      } finally {
        await fixture.close()
      }
    })
  it('store.output-copy detects shallow shells that share nested arrays and objects', async () => {
    const fixture = shallowOutput()
    try {
      await assert.rejects(
        () => runConformanceCase(findCase('store.output-copy'), fixture),
        error => {
          assert.ok(error instanceof assert.AssertionError)
          assert.ok(error.message.includes('nested read values must not alias stored records'))
          return true
        },
      )
    } finally {
      await fixture.close()
    }
  })
  it('maps every store and business case except the separate internal guard negative', () => {
    assert.deepEqual(
      negatives.map(item => item.name).sort(),
      checks
        .filter(item => item.name !== 'ledger.qualification')
        .map(item => item.name)
        .sort(),
    )
  })
})
