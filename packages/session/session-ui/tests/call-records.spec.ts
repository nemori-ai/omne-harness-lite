import { readTenantText } from '@omne-harness/public-contract'
import { expect, it, vi } from 'vitest'
import { CallRecordsStore } from '../src/model/call-records.ts'
import { KeptReads } from '../src/model/kept-reads.ts'
import { toTree } from '../src/model/plain.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const settle = () => new Promise(resolve => setTimeout(resolve, 0))
const asked = { tenant: TENANT, session: 'ses_w', entry: '7' }

it('reads a record by its entry once, as plain values, and keeps it (C408)', async () => {
  const ask = vi.fn(async () => ({
    outcome: 'succeeded',
    body: { request: toTree({ instruction: '读' }), answer: toTree({ kind: 'withdrawn' }) },
  }))
  const store = new CallRecordsStore({ 'read-call-record': ask } as never)
  store.subscribe(asked, () => undefined)
  expect(store.read(asked)).toBe('unread')
  await settle()
  expect(store.read(asked)).toEqual({
    request: { instruction: '读' },
    answer: { kind: 'withdrawn' },
  })
  store.subscribe(asked, () => undefined)
  store.again(asked)
  await settle()
  expect(ask.mock.calls).toEqual([
    [{ tenant: readTenantText(TENANT), session: 'ses_w', entry: '7' }],
  ])
})

it('cannot read a record for a tenant it cannot name, and asks nothing', async () => {
  const ask = vi.fn()
  const store = new CallRecordsStore({ 'read-call-record': ask } as never)
  const foreign = { ...asked, tenant: 'not a tenant' }
  store.subscribe(foreign, () => undefined)
  await settle()
  expect(store.read(foreign)).toBe('unreadable')
  expect(ask).not.toHaveBeenCalled()
})

it('tells only who still listens, and reads again when asked even with nobody listening', async () => {
  let answer: 'one' | 'unreadable' = 'unreadable'
  const load = vi.fn(async () => answer)
  const kept = new KeptReads<string, 'one'>(key => key, load)
  const heard = vi.fn()
  const stop = kept.subscribe('k', heard)
  await settle()
  expect(heard).toHaveBeenCalledTimes(1)
  stop()
  answer = 'one'
  await kept.again('k')
  expect(kept.read('k')).toBe('one')
  expect(heard).toHaveBeenCalledTimes(1)
  await kept.again('fresh')
  expect(kept.read('fresh')).toBe('one')
})
