import { readTenantText } from '@omne-harness/public-contract'
import { expect, it, vi } from 'vitest'
import { ChildSessionsStore } from '../src/model/child-sessions.ts'
import { listed, listPage } from './fixtures/frames.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

it('reads the sessions a session sent out by their parent, once on the first look and again when asked (C407)', async () => {
  const pages = [listPage([listed('ses_a', '甲')]), listPage([listed('ses_a'), listed('ses_b')])]
  const list = vi.fn(async () => pages.shift()!)
  const store = new ChildSessionsStore({ 'list-sessions': list } as never)
  const heard = vi.fn()
  const stop = store.subscribe(TENANT, 'ses_p', heard)
  expect(store.read(TENANT, 'ses_p')).toEqual({ kind: 'unread' })
  await settle()
  expect(list).toHaveBeenCalledWith({
    tenant: readTenantText(TENANT),
    cursor: null,
    parent: 'ses_p',
    limit: 50,
  })
  expect(store.read(TENANT, 'ses_p')).toMatchObject({
    kind: 'listed',
    children: [{ session: 'ses_a' }],
  })
  await store.refresh(TENANT, 'ses_p')
  expect(store.read(TENANT, 'ses_p')).toMatchObject({
    kind: 'listed',
    children: [{ session: 'ses_a' }, { session: 'ses_b' }],
  })
  expect(heard).toHaveBeenCalledTimes(2)
  stop()
  expect(store.read(TENANT, 'ses_p')).toEqual({ kind: 'unread' })
})

it('says why it could not read them, and answers an older read that comes back late with nothing', async () => {
  let answer: (value: unknown) => void = () => undefined
  const slow = new Promise(resolve => (answer = resolve))
  const list = vi.fn().mockReturnValueOnce(slow).mockResolvedValueOnce({ outcome: 'denied' })
  const store = new ChildSessionsStore({ 'list-sessions': list } as never)
  store.subscribe(TENANT, 'ses_p', () => undefined)
  await store.refresh(TENANT, 'ses_p')
  answer(listPage([listed('ses_a')]))
  await settle()
  expect(store.read(TENANT, 'ses_p')).toEqual({ kind: 'unreadable', reason: 'denied' })
  store.subscribe('not a tenant', 'ses_p', () => undefined)
  await settle()
  expect(store.read('not a tenant', 'ses_p')).toEqual({ kind: 'unreadable', reason: 'invalid' })
})

it('reads once for two who look, keeps the list while one still looks, and reads nothing for a session nobody looks at', async () => {
  const list = vi.fn(async () => listPage([listed('ses_a')]))
  const store = new ChildSessionsStore({ 'list-sessions': list } as never)
  await store.refresh(TENANT, 'ses_p')
  expect(list).not.toHaveBeenCalled()
  const first = store.subscribe(TENANT, 'ses_p', () => undefined)
  store.subscribe(TENANT, 'ses_p', () => undefined)
  await settle()
  expect(list).toHaveBeenCalledTimes(1)
  first()
  expect(store.read(TENANT, 'ses_p')).toMatchObject({ kind: 'listed' })
})
