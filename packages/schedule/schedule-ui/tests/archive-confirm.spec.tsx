// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { scheduleProtocol, type ScheduleProtocol } from '@omne-harness/schedule-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import { parseInstant, type Instant } from '@omne-harness/utc-instant'
import { SchedulePage } from '../src/index.ts'
import { archivePlace } from '../src/model/words.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { createFakeClient, type Call, type FakeClient } from './fixtures/fake-client.ts'
import { stubInView } from './fixtures/in-view.ts'

type Client = ClientOf<ScheduleProtocol>
const OPERATIONS = Object.keys(scheduleProtocol.operations)
const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
function instant(text: string): Instant {
  const parsed = parseInstant(text)
  if (!parsed.ok) throw new Error(text)
  return parsed.value
}

const TARGET = 'drb_1:成品库.keep:daily.md'
const CARD = {
  schedule: 'sch_daily',
  label: '每日回信',
  control: 'active',
  standing: 'ready',
  author: { kind: 'agent', session: 'ses_1' },
  next: null,
  revision: 2,
}
const DETAIL = { ...CARD, createdAt: instant('2026-11-30T03:00:00Z'), definition: {} }
const AWAITING = { ...DETAIL, archive: { state: 'awaiting', target: TARGET } }
const CONFIRMED = {
  ...DETAIL,
  revision: 3,
  archive: {
    state: 'confirmed',
    target: TARGET,
    by: 'acc_1',
    at: instant('2026-12-02T10:00:00Z'),
  },
}

let fake: FakeClient<Client>
beforeAll(stubAnimation)
beforeEach(() => {
  stubInView()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-02T10:30:00Z'))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function answer(call: Call, value: unknown): Promise<void> {
  await act(async () => {
    call.answer(value)
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}
const named = (name: string) => fake.calls.filter(call => call.operation === name)
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const row = () => {
  const facts = screen.getByLabelText('日程详情')
  return within(facts).queryByText('归档')?.parentElement ?? null
}

async function opened(detail: unknown, more: Partial<Parameters<typeof SchedulePage>[0]> = {}) {
  fake = createFakeClient<Client>(OPERATIONS)
  render(<SchedulePage client={fake.client} tenant={TENANT} previewDelayMs={0} {...more} />)
  await answer(await fake.next('list-schedules'), {
    outcome: 'succeeded',
    body: { items: [CARD], next: null },
  })
  fireEvent.click(screen.getByRole('button', { name: /^每日回信/ }))
  await answer(await fake.next('read-schedule'), { outcome: 'succeeded', body: detail })
}

it('A1 says where an archive goes as a person reads it, and writes a target of another form as it is', () => {
  expect([
    archivePlace(TARGET),
    archivePlace('drb_1:更多/成品库.keep:a.b.md'),
    archivePlace('somewhere-else'),
  ]).toEqual(['「成品库」的 daily.md', '「更多/成品库」的 a.b.md', 'somewhere-else'])
})

it('A2 draws nothing of an archive for a schedule whose archive does not wait for its owner', async () => {
  await opened(DETAIL)
  expect([row(), screen.queryByRole('button', { name: '确认归档' })]).toEqual([null, null])
})

it('A3 an archive that waits says so and is confirmed here: one write at the revision read, then the page shows what the server holds', async () => {
  await opened(AWAITING)
  expect(row()?.textContent).toContain('每期的成果存进「成品库」的 daily.md 等你确认')
  expect(screen.queryByRole('button', { name: '撤销确认' })).toBeNull()
  press('确认归档')
  const sent = await fake.next('confirm-archive')
  expect(sent.body).toEqual({
    tenant: expect.any(Object),
    actionId: expect.any(String),
    schedule: 'sch_daily',
    revision: 2,
    confirm: true,
  })
  expect((screen.getByRole('button', { name: '确认归档' }) as HTMLButtonElement).disabled).toBe(
    true,
  )
  const reads = named('read-schedule').length
  await answer(sent, { outcome: 'succeeded', body: CONFIRMED })
  expect(named('read-schedule').length).toBe(reads + 1)
  await answer(named('read-schedule').at(-1)!, { outcome: 'succeeded', body: CONFIRMED })
  expect(row()?.textContent).toContain('每期的成果存进「成品库」的 daily.md，30 分钟前确认的')
  expect(screen.queryByText('等你确认')).toBeNull()
  press('撤销确认')
  const withdrawn = await fake.next('confirm-archive')
  expect(withdrawn.body).toMatchObject({ revision: 3, confirm: false })
})

it('A4 a confirmation not known to have landed is asked after with the same body, never sent again; a refusal and a stale revision are said', async () => {
  await opened(AWAITING)
  press('确认归档')
  const sent = await fake.next('confirm-archive')
  await answer(sent, { outcome: 'uncertain' })
  expect(screen.getByText('不知道确认成没成。')).toBeTruthy()
  press('再确认一次')
  const asked = await fake.next('query-confirm-archive')
  expect(asked.body).toEqual(sent.body)
  expect(named('confirm-archive')).toHaveLength(1)
  await answer(asked, { outcome: 'invalid', body: { code: 'invalid_transition' } })
  expect(screen.getByText('这份日程现在的状态不能这样改。')).toBeTruthy()
  press('确认归档')
  const reads = named('read-schedule').length
  await answer(await fake.next('confirm-archive'), {
    outcome: 'conflict',
    body: { code: 'revision_conflict' },
  })
  expect(screen.getByText('这份日程刚被改过。')).toBeTruthy()
  expect(named('read-schedule').length).toBe(reads + 1)
})

it('the archive row opens the DRB it stores into when the assembly says where a DRB opens, and has nothing to open otherwise', async () => {
  const gone: string[] = []
  await opened(CONFIRMED, { onOpenDrb: drb => gone.push(drb) })
  fireEvent.click(within(row()!).getByRole('button', { name: '打开这份 DRB' }))
  expect(gone).toEqual(['drb_1'])
  cleanup()
  await opened(CONFIRMED)
  expect(within(row()!).queryByRole('button', { name: '打开这份 DRB' })).toBeNull()
  cleanup()
  const elsewhere = { ...CONFIRMED, archive: { ...CONFIRMED.archive, target: 'somewhere-else' } }
  await opened(elsewhere, { onOpenDrb: drb => gone.push(drb) })
  expect(within(row()!).queryByRole('button', { name: '打开这份 DRB' })).toBeNull()
})
