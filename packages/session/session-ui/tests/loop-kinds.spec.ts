import { readTenantText } from '@omne-harness/public-contract'
import { expect, it, vi } from 'vitest'
import { LoopKindsStore } from '../src/model/loop-kinds.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const settle = () => new Promise(resolve => setTimeout(resolve, 0))
const read = (selected?: string) => ({
  outcome: 'succeeded',
  body: { loop: null, revision: '1', ...(selected === undefined ? {} : { selected }) },
})

it('reads once for a session whether it runs a graph handed in when it was created (C408)', async () => {
  const ask = vi
    .fn()
    .mockResolvedValueOnce(read('graph'))
    .mockResolvedValueOnce(read('named'))
    .mockResolvedValueOnce(read())
  const store = new LoopKindsStore({ 'read-loop-selection': ask } as never)
  const heard = vi.fn()
  store.subscribe(TENANT, 'ses_w', () => heard())
  store.subscribe(TENANT, 'ses_w', () => heard())
  expect(store.read(TENANT, 'ses_w')).toBe('unread')
  await settle()
  expect(ask).toHaveBeenCalledTimes(1)
  expect(ask).toHaveBeenCalledWith({ tenant: readTenantText(TENANT), session: 'ses_w' })
  expect(store.read(TENANT, 'ses_w')).toBe('graph')
  expect(heard).toHaveBeenCalledTimes(2)
  store.subscribe(TENANT, 'ses_c', () => undefined)
  store.subscribe(TENANT, 'ses_o', () => undefined)
  await settle()
  expect([store.read(TENANT, 'ses_c'), store.read(TENANT, 'ses_o')]).toEqual(['other', 'other'])
})

it('says it could not read, and reads again the next time someone looks', async () => {
  const ask = vi
    .fn()
    .mockResolvedValueOnce({ outcome: 'denied' })
    .mockResolvedValueOnce(read('graph'))
  const store = new LoopKindsStore({ 'read-loop-selection': ask } as never)
  const stop = store.subscribe(TENANT, 'ses_w', () => undefined)
  await settle()
  expect(store.read(TENANT, 'ses_w')).toBe('unreadable')
  stop()
  store.subscribe(TENANT, 'ses_w', () => undefined)
  await settle()
  expect(store.read(TENANT, 'ses_w')).toBe('graph')
  store.subscribe('not a tenant', 'ses_w', () => undefined)
  await settle()
  expect(store.read('not a tenant', 'ses_w')).toBe('unreadable')
})
