import { expect, it } from 'vitest'
import { SessionDriver } from '../src/model/session-driver.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { page, userEntry } from './fixtures/frames.ts'

const TENANT = { organization: 'org_0', account: 'acc_0' } as never
const S = 'ses_1'
const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))

it('opens a session on one page from the end, and reads the next one back only when asked, from where the last ended', async () => {
  const fake = createFakeClient()
  const driver = new SessionDriver({ client: fake.client, tenant: TENANT, newId: () => 'id' })
  driver.openSession(S)
  const first = await fake.next('read-history')
  expect(first.body).toMatchObject({ session: S, cursor: null, direction: 'backward' })
  first.answer({ outcome: 'succeeded', body: page([userEntry('9', '9', 'latest')], '9', 'cur-2') })
  await settle()
  expect(fake.calls.filter(call => call.operation === 'read-history')).toHaveLength(1)
  driver.loadOlder(S)
  const older = await fake.next('read-history')
  expect(older.body).toEqual({ tenant: TENANT, session: S, cursor: 'cur-2' })
  older.answer({ outcome: 'succeeded', body: page([userEntry('3', '3', 'earlier')], '9') })
  await settle()
  const state = driver.getState().session
  if (state.kind !== 'open') throw new Error(`expected open, got ${state.kind}`)
  expect(state.content.entries.map(entry => entry.entryId)).toEqual(['3', '9'])
  expect(state.older.exhausted).toBe(true)
})
