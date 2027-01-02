// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { scheduleProtocol, type ScheduleProtocol } from '@omne-harness/schedule-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import { parseInstant, type Instant } from '@omne-harness/utc-instant'
import { SchedulePage } from '../src/index.ts'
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
/** The protocol client decodes a JSON leaf into a tree. */
const programTree = {
  kind: 'object',
  entries: [
    { key: 'kind', value: { kind: 'string', value: 'program' } },
    { key: 'programRef', value: { kind: 'string', value: 'probe' } },
    { key: 'input', value: { kind: 'object', entries: [] } },
  ],
}

const MONTHLY = {
  schedule: 'sch_monthly',
  label: '月报提醒',
  control: 'active',
  standing: 'ready',
  author: { kind: 'human' },
  next: null,
  revision: 2,
}
const DETAIL = { ...MONTHLY, createdAt: instant('2026-11-17T03:00:00Z'), definition: {} }
const CARD = {
  job: 'job_1',
  state: 'concluded',
  outcome: 'succeeded',
  stop: 'none',
  origin: 'catchUp',
  acceptedAt: instant('2026-11-30T09:00:00Z'),
  startedAt: instant('2026-11-30T09:00:00Z'),
  endedAt: instant('2026-11-30T09:12:00Z'),
}
const SLOT = {
  kind: 'slot',
  row: 'slot:1',
  schedule: 'sch_monthly',
  at: instant('2026-11-30T09:00:00Z'),
  local: '2026-11-30T17:00:00',
  disposition: 'acceptedExecution',
  reason: 'accepted',
  job: CARD,
}
const SKIPPED = {
  ...SLOT,
  row: 'slot:0',
  at: instant('2026-11-29T09:00:00Z'),
  local: '2026-11-29T17:00:00',
  disposition: 'skipped',
  reason: 'overlap',
  job: null,
}
const LAPSE = {
  kind: 'lapse',
  row: 'lapse:1',
  schedule: 'sch_monthly',
  at: instant('2026-11-20T09:00:00Z'),
  through: instant('2026-11-28T09:00:00Z'),
  cause: 'stopped',
  reason: 'catch-up-latest',
  count: 7,
  selected: 1,
}
const JOB = {
  ...CARD,
  state: 'running',
  outcome: null,
  endedAt: null,
  schedule: 'sch_monthly',
  slot: instant('2026-11-30T09:00:00Z'),
  local: '2026-11-30T17:00:00',
  calendar: 'cn-legal-holidays',
  version: '2026.1',
  revision: 2,
  work: programTree,
  reason: null,
  where: { kind: 'program', program: 'probe', execution: 'program:g:job_1' },
  events: [
    { seq: 1, kind: 'accepted', at: instant('2026-11-30T09:00:00Z') },
    { seq: 2, kind: 'startIntent', at: instant('2026-11-30T09:00:01Z') },
  ],
}

beforeAll(stubAnimation)
let inView: ReturnType<typeof stubInView>
beforeEach(() => {
  inView = stubInView()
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

/** The page with one schedule opened and its record and preview read; the runs are left to the test. */
async function opened(detail: object = DETAIL) {
  const fake = createFakeClient<Client>(OPERATIONS)
  render(<SchedulePage client={fake.client} tenant={TENANT} />)
  await answer(await fake.next('list-schedules'), {
    outcome: 'succeeded',
    body: { items: [MONTHLY], next: null },
  })
  fireEvent.click(screen.getByRole('button', { name: /^月报提醒/ }))
  await answer(await fake.next('read-schedule'), { outcome: 'succeeded', body: detail })
  await answer(await fake.next('preview'), {
    outcome: 'succeeded',
    body: { upcoming: [], complete: true },
  })
  return fake
}

const happened = () => screen.getByLabelText('已发生')

async function withRuns(items: unknown[], next: string | null = null) {
  const fake = await opened()
  const list = await fake.next('list-jobs')
  expect(list.body).toMatchObject({ schedule: 'sch_monthly', cursor: null })
  await answer(list, { outcome: 'succeeded', body: { items, next } })
  return fake
}

async function openJob(fake: FakeClient<Client>) {
  fireEvent.click(screen.getByRole('button', { name: /^2026-11-30 17:00/ }))
  const read = await fake.next('read-job')
  expect(read.body).toMatchObject({ job: 'job_1' })
  await answer(read, { outcome: 'succeeded', body: JOB })
}

it('E1 the runs: each slot with its word only when it did not succeed and one fact, a skipped one, and a missed stretch', async () => {
  await withRuns([SLOT, SKIPPED, LAPSE])
  expect(screen.queryByText(/重新核|计划中|完成/)).toBeNull()
  const rows = [...happened().children].map(child => child.textContent)
  expect(rows).toEqual([
    '2026-11-30 17:00补跑 · 用时 12 分钟',
    '2026-11-29 17:00已跳过上一次还没结束',
    '服务停着时错过 7 次（只补最近的）',
  ])
  expect(happened().querySelectorAll('button')).toHaveLength(1)
})

it('E2 nothing planned and nothing happened yet: no runs section at all; a stretch not counted one by one says so', async () => {
  await withRuns([])
  expect(document.querySelector('#schedule-runs')).toBeNull()
  expect(screen.queryByText(/还没有到点|没有接下来的时间/)).toBeNull()
  cleanup()
  await withRuns([{ ...LAPSE, count: null, reason: 'over-budget' }])
  expect(happened().textContent).toBe('服务停着时错过的都没有补（错过的太多）')
})

it('E2b a stretch whose every slot was caught up says so, not that none were missed', async () => {
  await withRuns([{ ...LAPSE, count: 0, selected: 1 }])
  expect(happened().textContent).toBe('服务停着时错过的 1 次都补了')
})

it('E3 runs that cannot be read say why and read again on 重试', async () => {
  const fake = await opened()
  await answer(await fake.next('list-jobs'), { outcome: 'basis-unavailable' })
  expect(screen.getByText('读不出：服务暂时不可用，稍后再试。')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  await answer(await fake.next('list-jobs'), {
    outcome: 'succeeded',
    body: { items: [], next: null },
  })
  expect(document.querySelector('#schedule-runs')).toBeNull()
})

it('E4 a blocked schedule says why at the top of the runs, and what lets it run again', async () => {
  const fake = await opened({
    ...DETAIL,
    standing: 'blocked',
    reasons: ['carrier-missing:notification'],
  })
  await answer(await fake.next('list-jobs'), {
    outcome: 'succeeded',
    body: { items: [], next: null },
  })
  expect(
    screen.getByText('它要发通知，通知现在用不了。恢复之后，受阻期间的几次算作错过。'),
  ).toBeTruthy()
})

it('E5 once the end of what happened is in view, the page after the cursor is read once and added below', async () => {
  const fake = await withRuns([SLOT], 'c2')
  act(() => {
    inView.enter()
    inView.enter()
  })
  const more = await fake.next('list-jobs')
  expect(more.body).toMatchObject({ cursor: 'c2' })
  await answer(more, { outcome: 'succeeded', body: { items: [SKIPPED], next: null } })
  expect(happened().children).toHaveLength(2)
  expect(fake.calls.filter(call => call.operation === 'list-jobs')).toHaveLength(2)
  expect(inView.watched()).toEqual([])
})

it('J1 a run opens its Job: the time as its title, how long it has run, its state, what it does and where; no basis, cause or steps', async () => {
  const fake = await withRuns([SLOT])
  await openJob(fake)
  const title = screen.getByRole('heading', { level: 2 })
  expect(title.textContent).toBe('2026-11-30 17:00 的运行')
  expect(title.nextElementSibling?.textContent).toMatch(/^补跑 · 已跑 \S/)
  const facts = screen.getByLabelText('运行详情').textContent
  expect(facts).toBe('状态执行中要做的事运行程序「probe」在哪里跑程序「probe」')
  expect(screen.queryByText(/cn-legal-holidays|修订|受理时冻结|program:g:job_1/)).toBeNull()
  expect(screen.queryByLabelText('经过的每一步')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '回到月报提醒' }))
  await answer(await fake.next('read-schedule'), { outcome: 'succeeded', body: DETAIL })
  await answer(await fake.next('list-jobs'), {
    outcome: 'succeeded',
    body: { items: [SLOT], next: null },
  })
  expect(screen.getByLabelText('已发生')).toBeTruthy()
})

it('J2 取消这一次 asks once, sends once, and the Job is read again; a stop not yet confirmed reads as stopping', async () => {
  const fake = await withRuns([SLOT])
  await openJob(fake)
  fireEvent.click(screen.getByRole('button', { name: '取消这一次' }))
  expect(fake.calls.filter(call => call.operation === 'cancel-job')).toHaveLength(0)
  fireEvent.click(screen.getAllByRole('button', { name: '取消这一次' }).at(-1)!)
  const cancel = await fake.next('cancel-job')
  expect(cancel.body).toMatchObject({ job: 'job_1' })
  await answer(cancel, {
    outcome: 'succeeded',
    body: { changed: true, job: { ...JOB, stop: 'requested' } },
  })
  await answer(await fake.next('read-job'), {
    outcome: 'succeeded',
    body: { ...JOB, stop: 'requested' },
  })
  expect(screen.getByLabelText('运行详情').textContent).toContain('状态正在停下')
  expect(screen.queryByRole('button', { name: '取消这一次' })).toBeNull()
})

it('J3 a cancel without a sure answer says so, and 再确认一次 asks for the same cancel by its id', async () => {
  const fake = await withRuns([SLOT])
  await openJob(fake)
  fireEvent.click(screen.getByRole('button', { name: '取消这一次' }))
  fireEvent.click(screen.getAllByRole('button', { name: '取消这一次' }).at(-1)!)
  const cancel = await fake.next('cancel-job')
  await answer(cancel, { outcome: 'unknown' })
  expect(screen.getByText('不知道取消成没成。')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '再确认一次' }))
  const recall = await fake.next('query-cancel-job')
  expect((recall.body as { actionId: string }).actionId).toBe(
    (cancel.body as { actionId: string }).actionId,
  )
  await answer(recall, { outcome: 'succeeded', body: { ...JOB, stop: 'requested' } })
  await answer(await fake.next('read-job'), {
    outcome: 'succeeded',
    body: { ...JOB, stop: 'requested' },
  })
  expect(screen.getByLabelText('运行详情').textContent).toContain('正在停下')
})

it('J4 a concluded Job has no 取消这一次', async () => {
  const fake = await withRuns([SLOT])
  fireEvent.click(screen.getByRole('button', { name: /^2026-11-30 17:00/ }))
  await answer(await fake.next('read-job'), {
    outcome: 'succeeded',
    body: { ...JOB, state: 'concluded', outcome: 'cancelled' },
  })
  expect(screen.getByLabelText('运行详情').textContent).toContain('状态已取消')
  expect(screen.queryByRole('button', { name: '取消这一次' })).toBeNull()
})

function observed(fake: FakeClient<Client>) {
  const frames = { push: undefined as (() => void) | undefined }
  ;(fake.client as unknown as { observe: object }).observe = {
    'observe-jobs': () => ({
      next: () =>
        new Promise(resolve => {
          frames.push = () => resolve({ done: false, value: { kind: 'changed' } })
        }),
    }),
  }
  return frames
}

const planned = (at: string, local: string) => ({
  at: instant(at),
  local,
  calendar: 'cn-legal-holidays',
  version: '2026.1',
})

it('E6b a frame of observe-jobs reads the list again too: a row does not keep a next time that has started', async () => {
  // The day it is looked at is said here: on the day before, the list would say 明天 for the date.
  vi.useFakeTimers({ now: Date.parse('2026-11-20T03:00:00Z'), toFake: ['Date'] })
  const fake = createFakeClient<Client>(OPERATIONS)
  const frames = observed(fake)
  const due = planned('2026-11-30T09:00:00Z', '2026-11-30T17:00:00')
  render(<SchedulePage client={fake.client} tenant={TENANT} />)
  await answer(await fake.next('list-schedules'), {
    outcome: 'succeeded',
    body: { items: [{ ...MONTHLY, next: due }], next: null },
  })
  expect(screen.getByRole('button', { name: /^月报提醒/ }).textContent).toContain(
    '11 月 30 日 17:00',
  )
  await act(async () => frames.push?.())
  const again = await fake.next('list-schedules')
  expect(screen.queryByRole('status', { name: '读取中' })).toBeNull()
  const next = planned('2026-12-31T09:00:00Z', '2026-12-31T17:00:00')
  await answer(again, {
    outcome: 'succeeded',
    body: { items: [{ ...MONTHLY, next }], next: null },
  })
  const row = screen.getByRole('button', { name: /^月报提醒/ }).textContent
  expect(row).toContain('12 月 31 日 17:00')
  expect(row).not.toContain('11 月 30 日 17:00')
})

it('E6c a time that has happened is not drawn as planned, whichever of the two reads answers first', async () => {
  const fake = createFakeClient<Client>(OPERATIONS)
  render(<SchedulePage client={fake.client} tenant={TENANT} />)
  await answer(await fake.next('list-schedules'), {
    outcome: 'succeeded',
    body: { items: [MONTHLY], next: null },
  })
  fireEvent.click(screen.getByRole('button', { name: /^月报提醒/ }))
  await answer(await fake.next('read-schedule'), { outcome: 'succeeded', body: DETAIL })
  await answer(await fake.next('preview'), {
    outcome: 'succeeded',
    body: {
      upcoming: [
        planned('2026-11-30T09:00:00Z', '2026-11-30T17:00:00'),
        planned('2026-12-31T09:00:00Z', '2026-12-31T17:00:00'),
      ],
      complete: true,
    },
  })
  expect(screen.getByRole('list', { name: '时间表' }).children).toHaveLength(2)
  await answer(await fake.next('list-jobs'), {
    outcome: 'succeeded',
    body: {
      items: [{ ...SLOT, job: { ...CARD, state: 'running', outcome: null, endedAt: null } }],
      next: null,
    },
  })
  expect(happened().children).toHaveLength(1)
  const times = screen.getByRole('list', { name: '时间表' })
  expect(times.children).toHaveLength(1)
  expect(times.textContent).toContain('12-31 17:00')
})

/** The times drawn as planned from a preview of 5, or as the given one says. */
async function plannedWith(preview: object): Promise<(string | null)[]> {
  const shown = createFakeClient<Client>(OPERATIONS)
  render(<SchedulePage client={shown.client} tenant={TENANT} />)
  await answer(await shown.next('list-schedules'), {
    outcome: 'succeeded',
    body: { items: [MONTHLY], next: null },
  })
  fireEvent.click(screen.getByRole('button', { name: /^月报提醒/ }))
  await answer(await shown.next('read-schedule'), { outcome: 'succeeded', body: DETAIL })
  const days = ['01', '02', '03', '04', '05']
  await answer(await shown.next('preview'), {
    outcome: 'succeeded',
    body: {
      upcoming: days.map(day => planned(`2026-12-${day}T09:00:00Z`, `2026-12-${day}T17:00:00`)),
      complete: true,
      ...preview,
    },
  })
  await answer(await shown.next('list-jobs'), {
    outcome: 'succeeded',
    body: { items: [], next: null },
  })
  const list = screen.queryByRole('list', { name: '时间表' })
  return list === null ? [] : [...list.children].map(child => child.textContent)
}

it('E6d a schedule that takes 4 Jobs and has taken 2 draws only the 2 earliest of 5 times; with no limit all 5', async () => {
  expect(await plannedWith({ remainingJobs: 2 })).toEqual(['2026-12-01 17:00', '2026-12-02 17:00'])
  cleanup()
  const all = [
    '2026-12-01 17:00',
    '2026-12-02 17:00',
    '2026-12-03 17:00',
    '2026-12-04 17:00',
    '2026-12-05 17:00',
  ]
  expect(await plannedWith({ remainingJobs: null })).toEqual(all)
  cleanup()
  expect(await plannedWith({})).toEqual(all)
})

it('E6e a schedule that takes no more Jobs draws no planned time: with nothing happened either, the runs are not drawn', async () => {
  expect(await plannedWith({ remainingJobs: 0 })).toEqual([])
  expect(screen.queryByText('接下来')).toBeNull()
  expect(document.querySelector('#schedule-runs')).toBeNull()
})

it('E6f a preview cut short before any time was found says so; the runs are not left out as if there were none', async () => {
  expect(await plannedWith({ upcoming: [], complete: false })).toEqual([])
  expect(screen.getByRole('heading', { name: '接下来' })).toBeTruthy()
  expect(screen.getByText('这次没算出下一次，稍后再试。')).toBeTruthy()
  expect(screen.queryByText('只列出了能确定的几次。')).toBeNull()
})

it('E6 a frame of observe-jobs reads the runs and the record again, behind what is shown', async () => {
  const fake = createFakeClient<Client>(OPERATIONS)
  let push: (() => void) | undefined
  const opens: unknown[] = []
  ;(fake.client as unknown as { observe: object }).observe = {
    'observe-jobs': (open: unknown) => {
      opens.push(open)
      return {
        next: () =>
          new Promise(resolve => {
            push = () => resolve({ done: false, value: { kind: 'changed' } })
          }),
      }
    },
  }
  render(<SchedulePage client={fake.client} tenant={TENANT} />)
  await answer(await fake.next('list-schedules'), {
    outcome: 'succeeded',
    body: { items: [MONTHLY], next: null },
  })
  fireEvent.click(screen.getByRole('button', { name: /^月报提醒/ }))
  await answer(await fake.next('read-schedule'), { outcome: 'succeeded', body: DETAIL })
  await answer(await fake.next('preview'), {
    outcome: 'succeeded',
    body: { upcoming: [], complete: true },
  })
  await answer(await fake.next('list-jobs'), {
    outcome: 'succeeded',
    body: { items: [], next: null },
  })
  expect(opens).toHaveLength(1)
  await act(async () => push?.())
  const again = await fake.next('list-jobs')
  expect(document.querySelector('#schedule-runs')).toBeNull()
  expect(screen.queryByRole('status', { name: '读取中' })).toBeNull()
  await answer(again, { outcome: 'succeeded', body: { items: [SLOT], next: null } })
  expect(happened().children).toHaveLength(1)
  expect(fake.calls.filter(call => call.operation === 'read-schedule')).toHaveLength(2)
})

const DIRECT = {
  kind: 'direct',
  row: 'direct:1',
  at: instant('2026-11-30T10:00:00Z'),
  job: { ...CARD, job: 'job_2', origin: 'human', outcome: 'failed' },
}

it('E7 a Job started directly has its row: a word in place of the time, its state and one fact, and it opens', async () => {
  const fake = await withRuns([DIRECT, SLOT])
  const rows = [...happened().children].map(child => child.textContent)
  expect(rows[0]).toBe('直接发起失败用时 12 分钟')
  fireEvent.click(screen.getByRole('button', { name: /^直接发起/ }))
  const read = await fake.next('read-job')
  expect(read.body).toMatchObject({ job: 'job_2' })
  await answer(read, { outcome: 'succeeded', body: { ...JOB, job: 'job_2', local: null } })
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('直接发起的运行')
})

it('E8 an earlier page in flight is reading under the rows; one that cannot be read says why and reads again on 重试', async () => {
  const fake = await withRuns([SLOT], 'c2')
  act(() => inView.enter())
  const more = await fake.next('list-jobs')
  expect(screen.getByRole('status', { name: '读取中' })).toBeTruthy()
  await answer(more, { outcome: 'unavailable' })
  expect(happened().children).toHaveLength(1)
  const notice = screen.getByRole('alert')
  expect(notice.textContent).toContain('读不出：连不上服务。')
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  const again = await fake.next('list-jobs')
  expect(again.body).toMatchObject({ cursor: 'c2' })
  await answer(again, { outcome: 'succeeded', body: { items: [SKIPPED], next: null } })
  expect(happened().children).toHaveLength(2)
  expect(screen.queryByRole('alert')).toBeNull()
})

it('E9 a blocked schedule with nothing happened says only why it is blocked, with no empty parts', async () => {
  const fake = await opened({
    ...DETAIL,
    standing: 'blocked',
    reasons: ['carrier-missing:notification'],
    next: {
      at: instant('2026-11-30T12:40:00Z'),
      local: '2026-11-30T20:40:00',
      calendar: null,
      version: null,
    },
  })
  await answer(await fake.next('list-jobs'), {
    outcome: 'succeeded',
    body: { items: [], next: null },
  })
  expect(screen.queryByText('还没有到点。')).toBeNull()
  expect(document.querySelector('#schedule-runs')?.textContent).toBe(
    '执行它要发通知，通知现在用不了。恢复之后，受阻期间的几次算作错过。',
  )
  expect(screen.getByLabelText('日程详情').textContent).toBe('状态暂时受阻')
})

it('E10 the runs come with the record, and while the next times are read they keep the room of the times asked for', async () => {
  const fake = createFakeClient<Client>(OPERATIONS)
  render(<SchedulePage client={fake.client} tenant={TENANT} />)
  await answer(await fake.next('list-schedules'), {
    outcome: 'succeeded',
    body: { items: [MONTHLY], next: null },
  })
  fireEvent.click(screen.getByRole('button', { name: /^月报提醒/ }))
  expect(document.querySelector('#schedule-runs')).toBeNull()
  expect(screen.getAllByRole('status', { name: '读取中' })).toHaveLength(1)
  await answer(await fake.next('read-schedule'), { outcome: 'succeeded', body: DETAIL })
  const room = document.querySelector<HTMLElement>('#schedule-runs h3 + div')!
  expect(room.style.minBlockSize).toBe('calc(5 * (1lh + var(--spacing)) - var(--spacing))')
  expect(room.isConnected).toBe(true)
  await answer(await fake.next('preview'), {
    outcome: 'succeeded',
    body: { upcoming: [], complete: true },
  })
  expect(room.isConnected).toBe(false)
  expect(screen.queryByText('接下来')).toBeNull()
})

it('J5 a cancel that finds the Job concluded says so, not that it cannot be seen, and the Job is read again, silent on success', async () => {
  const fake = await withRuns([SLOT])
  await openJob(fake)
  fireEvent.click(screen.getByRole('button', { name: '取消这一次' }))
  fireEvent.click(screen.getAllByRole('button', { name: '取消这一次' }).at(-1)!)
  const done = { ...JOB, state: 'concluded', outcome: 'succeeded' }
  await answer(await fake.next('cancel-job'), {
    outcome: 'succeeded',
    body: { changed: false, job: done },
  })
  await answer(await fake.next('read-job'), { outcome: 'succeeded', body: done })
  expect(screen.getByText('这一次已经结束了，不用再取消。')).toBeTruthy()
  expect(screen.queryByText('看不到这一次运行。')).toBeNull()
  expect(screen.getByLabelText('运行详情').textContent).not.toContain('状态')
})

it.each([
  [{ outcome: 'not-visible', body: {} }, '看不到这一次运行。'],
  [{ outcome: 'denied' }, '你没有权限取消它。'],
  [{ outcome: 'protocol-rejected' }, '取消没有发出：这一页与服务的版本对不上，更新之后再试。'],
])('J6 a cancel answered %o says %s', async (reply, text) => {
  const fake = await withRuns([SLOT])
  await openJob(fake)
  fireEvent.click(screen.getByRole('button', { name: '取消这一次' }))
  fireEvent.click(screen.getAllByRole('button', { name: '取消这一次' }).at(-1)!)
  await answer(await fake.next('cancel-job'), reply)
  expect(screen.getByText(text)).toBeTruthy()
  expect(screen.queryByText('不知道取消成没成。')).toBeNull()
})

it('E8b an earlier page whose history changed since says so, and 重试 reads what happened from the start', async () => {
  const fake = await withRuns([SLOT], 'c2')
  act(() => inView.enter())
  const changed = { outcome: 'invalid', body: { code: 'stale_cursor', reason: 'older' } }
  await answer(await fake.next('list-jobs'), changed)
  expect(screen.getByRole('alert').textContent).toContain('列表变了，从头看。')
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  const start = await fake.next('list-jobs')
  expect(start.body).toMatchObject({ cursor: null })
  await answer(start, { outcome: 'succeeded', body: { items: [SLOT, SKIPPED], next: null } })
  expect(happened().children).toHaveLength(2)
  expect(screen.queryByRole('alert')).toBeNull()
})
