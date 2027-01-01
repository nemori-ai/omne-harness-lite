import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  CALL_RECORD_KEY,
  INITIAL_REVISION as INITIAL,
  type CallRemoval,
  type LedgerDomain,
  type LedgerRecord,
  type ToolLedgerStore,
} from '@omne-harness/tool'
import { decodeToolCallId, type ToolFailure, type ToolRevision } from '@omne-harness/tool-contract'
import { callAcquisitions } from './environment-state.ts'
import { callHostDomain, type HostAggregate } from './host-domains.ts'
import { forwardIntentOf, forwardingConsumer, isSeal } from './invocation-forwarding.ts'
import { sourceDomain } from './source-identities.ts'

const PLAIN: readonly HostAggregate[] = ['source', 'start', 'delivery', 'control', 'web-search']

type Removed = Parameters<CallRemoval['hostRecords']>
type Dropped = Outcome<'dropped' | 'changed', ToolFailure>

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

const unavailable = (diagnostic: string): Outcome<never, ToolFailure> =>
  fail({ kind: 'unavailable', dependency: 'ledger-store', diagnostic })

export function createLocalCallRecords(store: ToolLedgerStore): CallRemoval['hostRecords'] {
  const drop = async (domain: LedgerDomain, expected: ToolRevision): Promise<Dropped> => {
    if (expected === INITIAL) return succeed('dropped')
    const committed = await store.commit({
      domain,
      expected,
      revision: INITIAL,
      writes: [{ kind: 'drop' }],
    })
    switch (committed.kind) {
      case 'committed':
        return succeed('dropped')
      case 'conflict':
        return succeed('changed')
      case 'rejected':
        return fail({ kind: 'invalid', field: 'storage', reason: committed.reason })
      default:
        return unavailable(committed.diagnostic)
    }
  }
  const forwarderPresent = async (
    tenant: Removed[0],
    records: readonly LedgerRecord[],
  ): Promise<Outcome<boolean, ToolFailure>> => {
    for (const record of records) {
      const value = record.kind === 'host' ? record.host.value : null
      const origin = isObject(value) && isObject(value.origin) ? value.origin : null
      if (origin?.kind !== 'forwarded') continue
      const parent = decodeToolCallId(origin.parent)
      if ('failure' in parent) return unavailable('the forwarding source names no parent call')
      const read = await store.readRecord(
        { kind: 'call', tenant, call: parent.ok },
        CALL_RECORD_KEY,
      )
      if (read.kind !== 'complete') return unavailable(read.diagnostic)
      if (read.record !== null) return succeed(true)
    }
    return succeed(false)
  }
  // The seal of the place a call forwards from belongs to no call of its own.
  const dropSeal = async (...[tenant, call, request]: Removed): Promise<Dropped> => {
    if (forwardIntentOf(request) === null) return succeed('dropped')
    const domain = sourceDomain(tenant, forwardingConsumer(call))
    const read = await store.read(domain)
    if (read.kind !== 'complete') return unavailable(read.diagnostic)
    return read.records.some(isSeal) ? drop(domain, read.revision) : succeed('dropped')
  }
  return async (tenant, call, request) => {
    const acquisitions = await callAcquisitions(store, tenant, call)
    if ('failure' in acquisitions) return acquisitions
    if (acquisitions.ok.held) return succeed('held')
    for (const aggregate of PLAIN) {
      const domain = callHostDomain(tenant, aggregate, call)
      const read = await store.read(domain)
      if (read.kind !== 'complete') return unavailable(read.diagnostic)
      if (aggregate === 'source') {
        const forwarded = await forwarderPresent(tenant, read.records)
        if ('failure' in forwarded) return forwarded
        if (forwarded.ok) return succeed('held')
      }
      const dropped = await drop(domain, read.revision)
      if ('failure' in dropped) return dropped
      if (dropped.ok === 'changed') return succeed('held')
    }
    const sealed = await dropSeal(tenant, call, request)
    if ('failure' in sealed) return sealed
    if (sealed.ok === 'changed') return succeed('held')
    const last = await drop(callHostDomain(tenant, 'environment', call), acquisitions.ok.revision)
    if ('failure' in last) return last
    return succeed(last.ok === 'changed' ? 'held' : 'removed')
  }
}
