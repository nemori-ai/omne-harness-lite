// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { scheduleProtocol, type ScheduleProtocol } from '@omne-harness/schedule-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import { parseInstant, type Instant } from '@omne-harness/utc-instant'
import { SchedulePage } from '../src/index.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { createFakeClient, type Call, type FakeClient } from './fixtures/fake-client.ts'
import { stubInView } from './fixtures/in-view.ts'
import { stubSized } from './fixtures/sized.ts'

type Client = ClientOf<ScheduleProtocol>
const OPERATIONS = Object.keys(scheduleProtocol.operations)
const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

/** The protocol client decodes an instant into an Instant, which has no string form. */
function instant(text: string): Instant {
  const parsed = parseInstant(text)
  if (!parsed.ok) throw new Error(text)
  return parsed.value
}

const NEXT = {
  at: instant('2026-11-30T09:00:00Z'),
  local: '2026-11-30T17:00:00',
  calendar: 'cn-legal-holidays',
  version: '2026.1',
}
const MONTHLY = {
  schedule: 'sch_monthly',
  label: '月报提醒',
  control: 'active',
  standing: 'ready',
  author: { kind: 'agent', session: 'ses_1' },
  next: NEXT,
  revision: 2,
}
const WEEKLY = {
  schedule: 'sch_weekly',
  label: null,
  control: 'draft',
  standing: 'ready',
  author: { kind: 'human' },
  next: null,
  revision: 1,
}
const DETAIL = {
  ...MONTHLY,
  createdAt: instant('2026-11-17T03:00:00Z'),
  definition: {},
}

let inView: ReturnType<typeof stubInView>
beforeAll(stubAnimation)
beforeEach(() => {
  inView = stubInView()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

async function answer(call: Call, value: unknown): Promise<void> {
  await act(async () => {
    call.answer(value)
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

async function listed(items: unknown[], next: string | null = null) {
  const fake = createFakeClient<Client>(OPERATIONS)
  render(<SchedulePage client={fake.client} tenant={TENANT} />)
  expect(screen.getByRole('status', { name: '读取中' })).toBeTruthy()
  await answer(await fake.next('list-schedules'), { outcome: 'succeeded', body: { items, next } })
  return fake
}

const row = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}`) })
const workspace = () => document.querySelector('.list-reading-workspace')!
const listCalls = (fake: FakeClient<Client>) =>
  fake.calls.filter(call => call.operation === 'list-schedules').length

async function picked(fake: FakeClient<Client>, name = '月报提醒') {
  fireEvent.click(row(name))
  const read = await fake.next('read-schedule')
  const preview = await fake.next('preview')
  return { read, preview }
}

it('L1 each schedule is a row: its name, or who made it while it has none, a word only when it is not in effect and able to run, and its next time only then', async () => {
  await listed([MONTHLY, WEEKLY])
  expect(row('月报提醒').textContent).toMatch(/^月报提醒下一次 (2026 年 )?11 月 30 日 17:00$/u)
  expect(row('你建的日程').textContent).toBe('你建的日程草稿')
  expect(screen.queryByText(/未命名/)).toBeNull()
  expect(row('月报提醒').getAttribute('aria-current')).toBeNull()
})

it.each([
  [{ control: 'active', standing: 'blocked' }, '暂时受阻'],
  [{ control: 'active', standing: 'terminallyInvalidated' }, '永久失效'],
  [{ control: 'paused', standing: 'blocked' }, '暂停'],
  [{ control: 'superseded', standing: 'ready' }, '已被取代'],
])(
  'L1b a schedule %o says %s on its row and no next time: its word already says why',
  async (state, word) => {
    await listed([{ ...MONTHLY, ...state }])
    expect(row('月报提醒').textContent).toBe(`月报提醒${word}`)
  },
)

it('P0 the refresh and the filter are on their own elements from the first read', async () => {
  await listed([MONTHLY])
  const on = (name: string) => document.querySelectorAll(`[data-omne-part="${name}"]`)
  expect(on('schedule.refresh')).toHaveLength(1)
  expect(on('schedule.refresh')[0]?.getAttribute('aria-label')).toBe('刷新')
  expect(on('schedule.filter')[0]?.classList.contains('schedule-span')).toBe(true)
  expect(on('schedule.title')).toHaveLength(0)
  expect(on('schedule.upcoming')).toHaveLength(0)
})

it('P0 an opened schedule has its name and its next times as parts', async () => {
  const fake = await listed([MONTHLY])
  const { read, preview } = await picked(fake)
  await answer(read, { outcome: 'succeeded', body: DETAIL })
  await answer(preview, { outcome: 'succeeded', body: { upcoming: [NEXT], complete: true } })
  const on = (name: string) => document.querySelectorAll(`[data-omne-part="${name}"]`)
  expect(on('schedule.title')[0]?.textContent).toBe('月报提醒')
  expect(on('schedule.title')[0]?.classList.contains('schedule-record-title')).toBe(true)
  expect(on('schedule.upcoming')[0]?.classList.contains('schedule-upcoming')).toBe(true)
})

/** The two reads a page shown again with an empty list sends: the list, and whether ended ones are left. */
async function bothAgain(fake: FakeClient<Client>) {
  const calls = [await fake.next('list-schedules'), await fake.next('list-schedules')]
  const ended = calls.find(call => (call.body as { limit: number }).limit === 1)!
  return { list: calls.find(call => call !== ended)!, ended }
}

async function noneEnded(fake: FakeClient<Client>, items: unknown[] = []) {
  const ended = await fake.next('list-schedules')
  expect(ended.body).toMatchObject({ terminal: true, cursor: null, limit: 1 })
  await answer(ended, { outcome: 'succeeded', body: { items, next: null } })
}

it('L2 no schedule yet: the list says nothing and the reading pane says what will be here', async () => {
  const fake = await listed([])
  expect(screen.queryByText('定好的日程会列在这里。')).toBeNull()
  await noneEnded(fake)
  expect(screen.getByText('定好的日程会列在这里。')).toBeTruthy()
  expect(screen.queryByText('选一个日程看它的安排。')).toBeNull()
  expect(workspace().getAttribute('data-empty')).toBe('true')
  expect(document.querySelector('.list-reading-list')?.textContent).toBe('')
})

it('L3 a list that cannot be read says why in a notice and reads again on 重试', async () => {
  const fake = createFakeClient<Client>(OPERATIONS)
  render(<SchedulePage client={fake.client} tenant={TENANT} />)
  await answer(await fake.next('list-schedules'), { outcome: 'unavailable' })
  const notice = screen.getByRole('alert')
  expect(notice.textContent).toContain('读不出：连不上服务。')
  expect(notice.getAttribute('data-tone')).toBe('caution')
  expect(workspace().getAttribute('data-empty')).toBe('false')
  fireEvent.click(within(notice).getByRole('button', { name: '重试' }))
  await answer(await fake.next('list-schedules'), {
    outcome: 'succeeded',
    body: { items: [], next: null },
  })
  await noneEnded(fake)
  expect(screen.getByText('定好的日程会列在这里。')).toBeTruthy()
})

it('L2b only ended schedules are left: the reading pane says there is none current and where the ended ones are', async () => {
  const fake = await listed([])
  await noneEnded(fake, [{ ...MONTHLY, control: 'exhausted' }])
  expect(screen.getByText('没有当前的日程；已结束的在「全部，含已结束的」里。')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '全部，含已结束的' }))
  await answer(await fake.next('list-schedules'), {
    outcome: 'succeeded',
    body: { items: [], next: null },
  })
  expect(screen.getByText('定好的日程会列在这里。')).toBeTruthy()
  expect(listCalls(fake)).toBe(3)
})

it.each([
  ['denied', 'neutral'],
  ['uncertain', 'neutral'],
  ['basis-unavailable', 'caution'],
  ['protocol-rejected', 'danger'],
])('L3b a read answered %s is said in the %s tone', async (outcome, tone) => {
  const fake = createFakeClient<Client>(OPERATIONS)
  render(<SchedulePage client={fake.client} tenant={TENANT} />)
  await answer(await fake.next('list-schedules'), { outcome })
  expect(document.querySelector('[data-inline-notice]')?.getAttribute('data-tone')).toBe(tone)
})

it('L4 the end of the list in view reads the next page after the cursor, once; there is no 更多', async () => {
  const fake = await listed([MONTHLY], 'c1')
  expect(screen.queryByRole('button', { name: '更多' })).toBeNull()
  act(() => {
    inView.enter()
    inView.enter()
  })
  const more = await fake.next('list-schedules')
  expect(more.body).toMatchObject({ terminal: false, cursor: 'c1' })
  expect(listCalls(fake)).toBe(2)
  await answer(more, { outcome: 'succeeded', body: { items: [WEEKLY], next: null } })
  expect(row('你建的日程')).toBeTruthy()
  expect(inView.watched()).toEqual([])
})

it('L5 the whole span asks for the ended ones too, and the open one stays open', async () => {
  const fake = await listed([MONTHLY])
  await picked(fake)
  fireEvent.click(screen.getByRole('button', { name: '全部，含已结束的' }))
  expect((await fake.next('list-schedules')).body).toMatchObject({ terminal: true, cursor: null })
  expect(workspace().getAttribute('data-detail')).toBe('true')
  expect(screen.getByRole('button', { name: '回到列表' })).toBeTruthy()
})

it('L6 刷新 in the page header reads the list and the open schedule again', async () => {
  const fake = await listed([MONTHLY])
  await picked(fake)
  fireEvent.click(screen.getByRole('button', { name: '刷新' }))
  expect((await fake.next('list-schedules')).body).toMatchObject({ cursor: null })
  expect((await fake.next('read-schedule')).body).toMatchObject({ schedule: 'sch_monthly' })
  expect((await fake.next('preview')).body).toMatchObject({ count: 5 })
})

it('R1 nothing picked: the reading pane is the one sentence', async () => {
  await listed([MONTHLY])
  expect(screen.getByText('选一个日程看它的安排。')).toBeTruthy()
  expect(workspace().getAttribute('data-detail')).toBe('false')
  expect(workspace().getAttribute('data-empty')).toBe('false')
})

it('T1 a tenant it cannot read is said under the header, and nothing is asked', () => {
  const fake = createFakeClient<Client>(OPERATIONS)
  render(<SchedulePage client={fake.client} tenant="not a tenant" />)
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('日程')
  expect(screen.getByRole('alert').textContent).toBe('读不出当前账户，这一页打不开。重新登录再试。')
  expect(fake.calls).toEqual([])
})

it('D1 picking one opens its record: the name, who made it and how long ago, only its next time as a fact, and its next few times', async () => {
  const fake = await listed([MONTHLY])
  const { read, preview } = await picked(fake)
  expect(read.body).toMatchObject({ schedule: 'sch_monthly' })
  expect(preview.body).toMatchObject({
    source: { kind: 'schedule', schedule: 'sch_monthly' },
    count: 5,
  })
  expect(row('月报提醒').getAttribute('aria-current')).toBe('true')
  expect(workspace().getAttribute('data-detail')).toBe('true')
  expect(document.querySelector('.list-reading-toolbar-name')?.textContent).toBe('月报提醒')
  await answer(read, { outcome: 'succeeded', body: DETAIL })
  await answer(preview, {
    outcome: 'succeeded',
    body: {
      upcoming: [
        { ...NEXT, calendarTitle: '中国法定节假日' },
        {
          ...NEXT,
          calendarTitle: '中国法定节假日',
          at: instant('2026-12-31T09:00:00Z'),
          local: '2026-12-31T17:00:00',
        },
      ],
      complete: false,
    },
  })
  expect(screen.getByText('工作日按中国法定节假日算。')).toBeTruthy()
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('月报提醒')
  const byline = screen.getByRole('heading', { level: 2 }).nextElementSibling
  expect(byline?.textContent).toMatch(/^agent 在一个会话里建的 · \S/)
  expect(byline?.querySelector('time')?.getAttribute('dateTime')).toBe('2026-11-17T03:00:00Z')
  const facts = screen.getByLabelText('日程详情').textContent
  expect(facts).toBe('下一次2026-11-30 17:00')
  expect(screen.queryByText(/cn-legal-holidays|2026\.1|重新核|计划中/)).toBeNull()
  expect(screen.getByLabelText('时间表').children).toHaveLength(2)
  expect(screen.getByText('只列出了能确定的几次。')).toBeTruthy()
  expect(screen.queryByText('选一个日程看它的安排。')).toBeNull()
})

it('D1b a schedule that is not normal says the row’s word as its state', async () => {
  const fake = await listed([{ ...MONTHLY, standing: 'blocked' }])
  const { read } = await picked(fake)
  await answer(read, { outcome: 'succeeded', body: { ...DETAIL, standing: 'blocked' } })
  const state = screen.getByLabelText('日程详情').querySelector('[data-status-pill]')
  expect(state?.textContent).toBe('暂时受阻')
  expect(state?.getAttribute('data-tone')).toBe('caution')
})

it.each([
  ['draft', '草稿', '草稿还没生效，不会到点。'],
  ['paused', '暂停', '暂停中，恢复之前不会到点。'],
  ['stopped', '已停止', '已停止，不会再到点。'],
  ['exhausted', '已到期', '已到期，不会再到点。'],
] as const)(
  'D1c a %s schedule says %s as its only fact, no next time, and once why nothing is planned',
  async (control, word, unplanned) => {
    const fake = await listed([{ ...MONTHLY, control }])
    const { read, preview } = await picked(fake)
    await answer(read, { outcome: 'succeeded', body: { ...DETAIL, control } })
    await answer(preview, { outcome: 'succeeded', body: { upcoming: [NEXT], complete: true } })
    const facts = screen.getByLabelText('日程详情').textContent
    expect(facts).toBe(`状态${word}`)
    expect(screen.getByText(unplanned)).toBeTruthy()
    expect(screen.queryByLabelText('时间表')).toBeNull()
    expect(screen.queryByText('计划中')).toBeNull()
    expect(screen.queryByText('到点时按当时的定义重新核')).toBeNull()
  },
)

it.each([
  [{ kind: 'human' }, '你建的'],
  [{ kind: 'agent', session: 'a174d50a474c38d227643f01' }, 'agent 在一个会话里建的'],
  [{ kind: 'system' }, '系统建的'],
])(
  'D2 the author %o reads in the byline as who made it, and no fact says what it took effect on',
  async (author, text) => {
    const fake = await listed([MONTHLY])
    const { read } = await picked(fake)
    await answer(read, { outcome: 'succeeded', body: { ...DETAIL, author } })
    const byline = screen.getByRole('heading', { level: 2 }).nextElementSibling
    expect(byline?.textContent?.startsWith(text)).toBe(true)
    expect(screen.getByLabelText('日程详情').textContent).not.toContain('凭什么生效')
  },
)

it('D3 a schedule that is not visible any more, and a preview the calendar cannot answer, say so without a retry', async () => {
  const fake = await listed([MONTHLY])
  const { read, preview } = await picked(fake)
  await answer(read, { outcome: 'not-visible', body: {} })
  await answer(preview, { outcome: 'unsupported', body: { reason: 'coverage' } })
  expect(screen.getByText('看不到这条日程。')).toBeTruthy()
  expect(screen.getByText('当前日历答不了接下来几次。')).toBeTruthy()
  const notices = [...document.querySelectorAll('[data-inline-notice]')]
  expect(notices.map(notice => notice.getAttribute('data-tone'))).toEqual(['neutral', 'neutral'])
  expect(screen.queryByRole('button', { name: '重试' })).toBeNull()
})

it('D3b a preview that came to the end of what is searched says that, and does not put it on the calendar', async () => {
  const fake = await listed([MONTHLY])
  const { read, preview } = await picked(fake)
  await answer(read, { outcome: 'succeeded', body: DETAIL })
  await answer(preview, { outcome: 'unsupported', body: { code: 'search_limit' } })
  expect(screen.getByText('在能算的范围里找不到下一次。')).toBeTruthy()
  expect(screen.queryByText('当前日历答不了接下来几次。')).toBeNull()
})

it('D4 picking another schedule drops the late answer of the one picked before', async () => {
  const fake = await listed([MONTHLY, { ...WEEKLY, label: '周报' }])
  fireEvent.click(row('月报提醒'))
  const late = await fake.next('read-schedule')
  fireEvent.click(row('周报'))
  await answer(late, { outcome: 'succeeded', body: DETAIL })
  expect(late.options?.signal?.aborted).toBe(true)
  expect(screen.queryByRole('heading', { level: 2 })).toBeNull()
})

it('D5 a late answer of the schedule picked before, arriving after the new one, does not replace it', async () => {
  const fake = await listed([MONTHLY, { ...WEEKLY, label: '周报' }])
  fireEvent.click(row('月报提醒'))
  const late = await fake.next('read-schedule')
  fireEvent.click(row('周报'))
  await answer(await fake.next('read-schedule'), {
    outcome: 'succeeded',
    body: { ...DETAIL, schedule: 'sch_weekly', label: '周报', control: 'draft' },
  })
  await answer(late, { outcome: 'succeeded', body: DETAIL })
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('周报')
  expect(screen.getByLabelText('日程详情').textContent).toContain('草稿')
})

it('D6 回到列表 closes the record without reading the list again', async () => {
  const fake = await listed([MONTHLY])
  await picked(fake)
  fireEvent.click(screen.getByRole('button', { name: '回到列表' }))
  expect(workspace().getAttribute('data-detail')).toBe('false')
  expect(screen.getByText('选一个日程看它的安排。')).toBeTruthy()
  expect(row('月报提醒').getAttribute('aria-current')).toBeNull()
  expect(listCalls(fake)).toBe(1)
})

it('L7 the page shown again reads the list again behind the rows shown, and what an agent made meanwhile is listed', async () => {
  const sized = stubSized()
  const fake = await listed([])
  await noneEnded(fake)
  act(() => sized.hide())
  act(() => sized.hide())
  expect(listCalls(fake)).toBe(2)
  act(() => sized.show())
  const { list: again, ended } = await bothAgain(fake)
  expect(again.body).toMatchObject({ terminal: false, cursor: null })
  expect(screen.queryByRole('status', { name: '读取中' })).toBeNull()
  await answer(again, { outcome: 'succeeded', body: { items: [MONTHLY], next: null } })
  expect(row('月报提醒')).toBeTruthy()
  expect(ended.body).toMatchObject({ terminal: true, limit: 1 })
  expect(listCalls(fake)).toBe(4)
})

it('L7b the page first laid out is not read twice; shown again with one open, the record and its times are read too', async () => {
  const sized = stubSized()
  const fake = await listed([MONTHLY])
  act(() => sized.show())
  expect(listCalls(fake)).toBe(1)
  const { read, preview } = await picked(fake)
  await answer(read, { outcome: 'succeeded', body: DETAIL })
  await answer(preview, { outcome: 'succeeded', body: { upcoming: [NEXT], complete: true } })
  act(() => sized.hide())
  act(() => sized.show())
  await answer(await fake.next('list-schedules'), {
    outcome: 'succeeded',
    body: { items: [MONTHLY], next: null },
  })
  expect((await fake.next('read-schedule')).body).toMatchObject({ schedule: 'sch_monthly' })
  expect((await fake.next('preview')).body).toMatchObject({ count: 5 })
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('月报提醒')
})

it('D6b back from a schedule puts the focus on its row', async () => {
  const fake = await listed([MONTHLY, WEEKLY])
  await picked(fake)
  fireEvent.click(screen.getByRole('button', { name: '回到列表' }))
  expect(document.activeElement).toBe(row('月报提醒'))
})

it('D2b an agent’s session is named by its title, its whole reference in the tooltip, and goes back to it', async () => {
  const fake = createFakeClient<Client>(OPERATIONS)
  const opened: unknown[] = []
  const asked: unknown[] = []
  const source = {
    read: (tenant: unknown, sessions: readonly string[]) => {
      asked.push(sessions)
      return Promise.resolve(new Map([[sessions[0]!, '帮我建一个月报日程']]))
    },
  }
  render(
    <SchedulePage
      client={fake.client}
      tenant={TENANT}
      titles={{ get: () => source, subscribe: () => () => undefined }}
      onOpenSession={(...args) => opened.push(args)}
    />,
  )
  await answer(await fake.next('list-schedules'), {
    outcome: 'succeeded',
    body: { items: [MONTHLY], next: null },
  })
  const { read } = await picked(fake)
  await answer(read, { outcome: 'succeeded', body: DETAIL })
  const byline = screen.getByRole('heading', { level: 2 }).nextElementSibling!
  expect(byline.textContent).toMatch(/^agent 在会话「帮我建一个月报日程」里建的 · \S/)
  expect(asked).toEqual([['ses_1']])
  const link = within(byline as HTMLElement).getByRole('button', {
    name: '会话「帮我建一个月报日程」',
  })
  expect(link.getAttribute('title')).toBe('ses_1')
  fireEvent.click(link)
  expect(opened).toEqual([['ses_1']])
})

it('D2c 刷新 keeps the title last read on the line until it is read again', async () => {
  const fake = createFakeClient<Client>(OPERATIONS)
  let reads = 0
  const source = {
    read: (tenant: unknown, sessions: readonly string[]) => {
      reads += 1
      return reads === 1
        ? Promise.resolve(new Map([[sessions[0]!, '帮我建一个月报日程']]))
        : new Promise<ReadonlyMap<string, string | null>>(() => undefined)
    },
  }
  render(
    <SchedulePage
      client={fake.client}
      tenant={TENANT}
      titles={{ get: () => source, subscribe: () => () => undefined }}
    />,
  )
  await answer(await fake.next('list-schedules'), {
    outcome: 'succeeded',
    body: { items: [MONTHLY], next: null },
  })
  const { read } = await picked(fake)
  await answer(read, { outcome: 'succeeded', body: DETAIL })
  fireEvent.click(screen.getByRole('button', { name: '刷新' }))
  await answer(await fake.next('list-schedules'), {
    outcome: 'succeeded',
    body: { items: [MONTHLY], next: null },
  })
  await answer(await fake.next('read-schedule'), { outcome: 'succeeded', body: DETAIL })
  expect(reads).toBe(2)
  const byline = screen.getByRole('heading', { level: 2 }).nextElementSibling!
  expect(byline.textContent).toMatch(/^agent 在会话「帮我建一个月报日程」里建的 · \S/)
})

it('D1d a blocked schedule writes no next time at all, none that has gone by', async () => {
  const fake = await listed([{ ...MONTHLY, standing: 'blocked' }])
  const { read } = await picked(fake)
  await answer(read, { outcome: 'succeeded', body: { ...DETAIL, standing: 'blocked' } })
  expect(screen.getByLabelText('日程详情').textContent).toBe('状态暂时受阻')
  expect(screen.getByLabelText('日程详情').textContent).not.toContain('2026-11-30 17:00')
})

it('L7c an empty list shown again asks again whether ended ones are left, behind the sentence shown', async () => {
  const sized = stubSized()
  const fake = await listed([])
  await noneEnded(fake)
  act(() => sized.hide())
  act(() => sized.show())
  const { list, ended } = await bothAgain(fake)
  await answer(list, { outcome: 'succeeded', body: { items: [], next: null } })
  expect(screen.getByText('定好的日程会列在这里。')).toBeTruthy()
  await answer(ended, {
    outcome: 'succeeded',
    body: { items: [{ ...MONTHLY, control: 'stopped' }], next: null },
  })
  expect(screen.getByText('没有当前的日程；已结束的在「全部，含已结束的」里。')).toBeTruthy()
})

it('L4b the next page of the list in flight is reading at the end; one that cannot be read says why with 重试', async () => {
  const fake = await listed([MONTHLY], 'c1')
  act(() => inView.enter())
  const more = await fake.next('list-schedules')
  expect(screen.getByRole('status', { name: '读取中' })).toBeTruthy()
  expect(document.querySelector('p [role=status]')).toBeNull()
  await answer(more, { outcome: 'unavailable' })
  expect(row('月报提醒')).toBeTruthy()
  fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: '重试' }))
  const again = await fake.next('list-schedules')
  expect(again.body).toMatchObject({ cursor: 'c1' })
  await answer(again, { outcome: 'succeeded', body: { items: [WEEKLY], next: null } })
  expect(row('你建的日程')).toBeTruthy()
})

const CHANGED = { outcome: 'invalid', body: { code: 'stale_cursor', reason: 'older' } }

it('L4c a next page whose list changed since says so, and 重试 reads the list from the start, not after the old cursor', async () => {
  const fake = await listed([MONTHLY], 'c1')
  act(() => inView.enter())
  await answer(await fake.next('list-schedules'), CHANGED)
  const alert = screen.getByRole('alert')
  expect(alert.textContent).toContain('列表变了，从头看。')
  fireEvent.click(within(alert).getByRole('button', { name: '重试' }))
  const start = await fake.next('list-schedules')
  expect(start.body).toMatchObject({ cursor: null })
  await answer(start, { outcome: 'succeeded', body: { items: [WEEKLY], next: null } })
  expect(row('你建的日程')).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('L3c a list that kept changing while it was read says that, not that the service is down, with 重试', async () => {
  const fake = createFakeClient<Client>(OPERATIONS)
  render(<SchedulePage client={fake.client} tenant={TENANT} />)
  await answer(await fake.next('list-schedules'), CHANGED)
  const alert = screen.getByRole('alert')
  expect(alert.textContent).toContain('内容一直在变，稍后再试。')
  fireEvent.click(within(alert).getByRole('button', { name: '重试' }))
  expect((await fake.next('list-schedules')).body).toMatchObject({ cursor: null })
})
