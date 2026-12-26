import { accountCodec, organizationCodec, tenant } from '@omne-harness/legal-identity'
import { decodeModelCallId } from '@omne-harness/model-contract'
import { expect, it } from 'vitest'
import {
  createMemoryResultPushLedger,
  RECORDS_KEPT,
  type ResultPushRecord,
} from '../src/plugins/runtime.ts'

const account = accountCodec.parse('acc_abcdefghjkmnpqrstvwxyz2345')
const organization = organizationCodec.parse('org_abcdefghjkmnpqrstvwxyz2345')
if (!account.ok || !organization.ok) throw new Error('the test tenant does not read')
const HOME = tenant(organization.value, account.value)
const callOf = (at: number): ResultPushRecord['call'] => {
  const decoded = decodeModelCallId(`mcall_push${String(at).padStart(6, '0')}`)
  if (!('ok' in decoded)) throw new Error('the test call does not read')
  return decoded.ok
}
const recordOf = (at: number, over: Partial<ResultPushRecord>): ResultPushRecord =>
  ({
    tenant: HOME,
    call: callOf(at),
    operations: {},
    origin: null,
    result: null,
    acknowledgement: 'none',
    cleanup: 'pending',
    delivered: {},
    accounts: [],
    ...over,
  }) as unknown as ResultPushRecord
const FINISHED = { acknowledgement: 'acknowledged', cleanup: 'released' } as const

it('keeps the latest finished records, and every one with something left to do', () => {
  const ledger = createMemoryResultPushLedger()
  ledger.write(recordOf(0, {}))
  for (let at = 1; at <= RECORDS_KEPT + 5; at += 1) {
    ledger.write(recordOf(at, {}))
    ledger.write(recordOf(at, FINISHED))
  }
  expect(ledger.records()).toHaveLength(RECORDS_KEPT)
  expect(ledger.read({ tenant: HOME, call: callOf(0) })).toMatchObject({ cleanup: 'pending' })
  expect(ledger.read({ tenant: HOME, call: callOf(6) })).toBeUndefined()
  expect(ledger.read({ tenant: HOME, call: callOf(7) })).toMatchObject(FINISHED)
})

it('counts a record written again among the latest', () => {
  const ledger = createMemoryResultPushLedger()
  for (let at = 0; at < RECORDS_KEPT; at += 1) ledger.write(recordOf(at, FINISHED))
  ledger.write(recordOf(0, FINISHED))
  ledger.write(recordOf(RECORDS_KEPT, FINISHED))
  expect(ledger.read({ tenant: HOME, call: callOf(0) })).toMatchObject(FINISHED)
  expect(ledger.read({ tenant: HOME, call: callOf(1) })).toBeUndefined()
})
