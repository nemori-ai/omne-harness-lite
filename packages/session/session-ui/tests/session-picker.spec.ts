// @vitest-environment happy-dom
import { providedOn } from '@omne-harness/shell-contract/testing'
import { parseInstant, type Instant } from '@omne-harness/utc-instant'
import { expect, it } from 'vitest'
import { sessionPickerKey } from '../src/cordis.ts'
import { createSessionPicker } from '../src/model/session-picker.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { listed, listPage } from './fixtures/frames.ts'
import { mountModule } from './fixtures/shell.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

const at = (text: string): Instant => {
  const parsed = parseInstant(text)
  if (!parsed.ok) throw new Error('fixture instant')
  return parsed.value
}

it('lists the sessions that can take work, latest first, every page, each by the name a person reads', async () => {
  const fake = createFakeClient()
  const listing = createSessionPicker(fake.client).list(TENANT)
  const first = await fake.next('list-sessions')
  expect(first.body).toEqual({ tenant: expect.anything(), cursor: null })
  first.answer(
    listPage(
      [
        { ...listed('ses_old', '旧的'), lastActivityAt: at('2026-11-01T00:00:00Z') },
        { ...listed('ses_cold', '冻住的', 'frozen'), lastActivityAt: at('2026-11-29T00:00:00Z') },
        { ...listed('ses_done', '归档的', 'archived'), lastActivityAt: at('2026-11-30T00:00:00Z') },
      ],
      'c2',
    ),
  )
  const second = await fake.next('list-sessions')
  expect(second.body).toEqual({ tenant: expect.anything(), cursor: 'c2' })
  second.answer(
    listPage([
      { ...listed('ses_new', '新的'), lastActivityAt: at('2026-11-28T00:00:00Z') },
      listed('ses_00000000abc'),
    ]),
  )
  expect(await listing).toEqual({
    kind: 'listed',
    sessions: [
      { session: 'ses_new', label: '新的' },
      { session: 'ses_old', label: '旧的' },
      { session: 'ses_00000000abc', label: '新会话' },
    ],
  })
})

it('a list it cannot read is said with why, never as no sessions', async () => {
  const fake = createFakeClient()
  const denied = createSessionPicker(fake.client).list(TENANT)
  ;(await fake.next('list-sessions')).answer({ outcome: 'denied' })
  expect(await denied).toEqual({
    kind: 'unavailable',
    reason: '这次登录不能读这个租户的会话。',
  })
  const refused = createSessionPicker(fake.client).list(TENANT)
  ;(await fake.next('list-sessions')).answer({ outcome: 'invalid', body: {} })
  expect(await refused).toEqual({ kind: 'unavailable', reason: '会话的清单读不出来。' })
  expect(await createSessionPicker(fake.client).list('not a tenant')).toEqual({
    kind: 'unavailable',
    reason: '读不出当前账户，重新登录再试。',
  })
})

it('the module provides the picker on the client tree while the session protocol is served', async () => {
  const fake = createFakeClient()
  const { shell } = await mountModule(fake.client, undefined)
  const picker = providedOn(shell, sessionPickerKey)!
  const listing = picker.list(TENANT)
  ;(await fake.next('list-sessions')).answer(listPage([]))
  expect(await listing).toEqual({ kind: 'listed', sessions: [] })
})
