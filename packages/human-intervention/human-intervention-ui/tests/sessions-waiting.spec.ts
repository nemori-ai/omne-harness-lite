// @vitest-environment happy-dom
import { act } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { readTenantText } from '@omne-harness/public-contract'
import { CardsHub } from '../src/model/cards-hub.ts'
import type { Entry } from '../src/model/cards-machine.ts'
import { sessionsWaitingOf, waitingStates } from '../src/model/sessions-waiting.ts'
import { extensionItem, page, questionItem, releaseItem } from './fixtures/cards.ts'
import { createFakeClient } from './fixtures/fake-client.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

const at = (item: Entry['item'], sessionRef: string): Entry => ({
  key: `${sessionRef}:${item.card.ref.cardId}`,
  item: { ...item, origin: { ...item.origin, sessionRef } },
  submit: { kind: 'none' },
})

it('有提问在等的写「待回复」，只有放行在等的写「待确认」，先后不影响；不出自会话的卡不算', () => {
  const states = waitingStates([
    at(releaseItem(), 'ses_a'),
    at(questionItem(), 'ses_a'),
    at(questionItem(), 'ses_b'),
    at(releaseItem(), 'ses_b'),
    at(releaseItem(), 'ses_c'),
    { key: 'x', item: extensionItem(), submit: { kind: 'none' } },
  ])
  expect([...states]).toEqual([
    ['ses_a', 'reply'],
    ['ses_b', 'reply'],
    ['ses_c', 'approval'],
  ])
})

it('读同一份存放：卡读到时叫一声，没变时给同一份对照；读不懂的租户什么都没有', async () => {
  const fake = createFakeClient()
  const hub = new CardsHub({ client: fake.client })
  const waiting = sessionsWaitingOf(hub)
  expect(waiting.states(TENANT).size).toBe(0)
  const heard = vi.fn()
  const stop = waiting.subscribe(TENANT, heard)
  const call = await fake.next('list-cards')
  await act(async () => {
    call.answer(page([questionItem()]))
    await new Promise(resolve => setTimeout(resolve, 0))
  })
  expect(heard).toHaveBeenCalled()
  expect(waiting.states(TENANT).get('ses_0123456789abcdef')).toBe('reply')
  expect(waiting.states(TENANT)).toBe(waiting.states(TENANT))
  expect(hub.driver(readTenantText(TENANT)!).getState().entries).toHaveLength(1)
  stop()
  heard.mockClear()
  hub.dispose()
  expect(heard).not.toHaveBeenCalled()
  expect(waiting.states('读不懂').size).toBe(0)
  waiting.subscribe('读不懂', heard)()
})
