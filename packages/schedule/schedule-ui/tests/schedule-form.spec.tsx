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

type Client = ClientOf<ScheduleProtocol>
const OPERATIONS = Object.keys(scheduleProtocol.operations)
const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const BEGIN = '2026-12-01T00:00:00'

function instant(text: string): Instant {
  const parsed = parseInstant(text)
  if (!parsed.ok) throw new Error(text)
  return parsed.value
}

/** The protocol's JSON leaf, written out here on its own so the test does not lean on the form's converter. */
function tree(value: unknown): unknown {
  if (value === null) return { kind: 'null' }
  if (typeof value === 'string') return { kind: 'string', value }
  if (typeof value === 'number') return { kind: 'number', lexeme: String(value) }
  if (typeof value === 'boolean') return { kind: 'boolean', value }
  if (Array.isArray(value)) return { kind: 'array', items: value.map(tree) }
  return {
    kind: 'object',
    entries: Object.entries(value as object).map(([key, item]) => ({ key, value: tree(item) })),
  }
}

const AT = (local: string, at: string) => ({
  at: instant(at),
  local,
  calendar: null,
  version: null,
})
const reminder = (body: string, title: string | null = null) => ({
  kind: 'reminder',
  content: { title, body },
  admissionPolicy: 'reminder-window-v1',
  overlap: 'skip',
})
const agentWork = (task: string, misfire: unknown) => ({
  kind: 'execution',
  scope: { kind: 'fleet' },
  catchUp: { kind: 'none' },
  overlap: 'skip',
  misfire,
  work: {
    kind: 'agent',
    instruction: {
      purpose: task,
      criteria: [{ statement: '要做的事做完了', evidence: { kind: 'activity' } }],
    },
    session: { mode: 'new' },
  },
})
const definition = (
  label: string,
  recurrence: unknown,
  purpose: unknown,
  jobLimit: number | null = null,
) => ({
  label,
  recurrence,
  limits: { eligibleLimit: null, jobLimit, excludeDates: [] },
  binding: { kind: 'followUserEnvironment' },
  calendarOverlay: null,
  purpose,
})
const cron = (expression: string) => ({ kind: 'cron', expression, begin: BEGIN, until: null })

const DAILY_DEFINITION = definition('喝水', cron('0 9 * * *'), reminder('起来喝水'))
const CARD = {
  schedule: 'sch_water',
  label: '喝水',
  control: 'active',
  standing: 'ready',
  author: { kind: 'human' },
  next: AT('2026-12-02T09:00:00', '2026-12-02T01:00:00Z'),
  revision: 2,
}
const DETAIL = {
  ...CARD,
  createdAt: instant('2026-11-30T03:00:00Z'),
  definition: tree(DAILY_DEFINITION),
}

let fake: FakeClient<Client>
beforeAll(stubAnimation)
beforeEach(() => {
  stubInView()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 2, 10, 30))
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
const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 0)))
const named = (name: string) => fake.calls.filter(call => call.operation === name)

async function page(items: unknown[] = [CARD]) {
  fake = createFakeClient<Client>(OPERATIONS)
  render(<SchedulePage client={fake.client} tenant={TENANT} previewDelayMs={0} />)
  await answer(await fake.next('list-schedules'), {
    outcome: 'succeeded',
    body: { items, next: null },
  })
}

async function opened(detail: unknown = DETAIL) {
  await page()
  fireEvent.click(screen.getByRole('button', { name: /^喝水/ }))
  await answer(await fake.next('read-schedule'), { outcome: 'succeeded', body: detail })
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const form = () => screen.getByRole('form', { name: /日程$/ })

async function created(fill: () => void) {
  await page()
  press('新建日程')
  fill()
  await settle()
  fireEvent.submit(form())
  await settle()
  return (await fake.next('create-schedule')).body
}

it.each([
  [
    'a reminder every day',
    () => {
      type('名字', '喝水')
      type('正文', '起来喝水')
    },
    DAILY_DEFINITION,
  ],
  [
    'agent work every week, on Monday and Sunday, at most four times',
    () => {
      type('名字', '周报')
      press('让 agent 干活')
      type('要做的事', '把这周的进展写成周报')
      press('每周')
      fireEvent.click(screen.getByRole('checkbox', { name: '星期日' }))
      type('时刻', '18:30')
      type('最多几次', '4')
    },
    definition('周报', cron('30 18 * * 0,1'), agentWork('把这周的进展写成周报', null), 4),
  ],
  [
    'a titled reminder once',
    () => {
      type('名字', '交房租')
      type('标题', '房租')
      type('正文', '今天交房租')
      press('一次')
      type('日期', '2027-01-05')
      type('时刻', '08:05')
    },
    definition(
      '交房租',
      { kind: 'once', localAt: '2027-01-05T08:05:00' },
      reminder('今天交房租', '房租'),
    ),
  ],
  [
    'agent work once, which lapses when it is missed',
    () => {
      type('名字', '备份')
      press('让 agent 干活')
      type('要做的事', '备份 notes 目录')
      press('一次')
      type('日期', '2027-01-05')
    },
    definition(
      '备份',
      { kind: 'once', localAt: '2027-01-05T09:00:00' },
      agentWork('备份 notes 目录', { kind: 'lapse' }),
    ),
  ],
  [
    'a reminder on a cron rule of its own',
    () => {
      type('名字', '站起来')
      type('正文', '站起来走走')
      press('自己写 cron')
      type('cron 规则', '*/45 9-17 * * 1-5')
    },
    definition('站起来', cron('*/45 9-17 * * 1-5'), reminder('站起来走走')),
  ],
])(
  'F1 the form writes %s as the definition `Schedules` takes, and sends it as created',
  async (_case, fill, expected) => {
    const body = await created(fill)
    expect(body).toEqual({
      tenant: expect.any(Object),
      createId: expect.stringMatching(/^create:/),
      definition: tree(expected),
      state: 'active',
      reason: null,
    })
  },
)

it('F2 a form that can be sent previews its next three times, and says why it cannot when the server refuses', async () => {
  await page()
  press('新建日程')
  expect(named('preview')).toHaveLength(0)
  type('名字', '喝水')
  type('正文', '起来喝水')
  await settle()
  const preview = await fake.next('preview')
  expect(preview.body).toEqual({
    tenant: expect.any(Object),
    source: { kind: 'definition', definition: tree(DAILY_DEFINITION) },
    count: 3,
  })
  await answer(preview, {
    outcome: 'succeeded',
    body: {
      upcoming: [
        AT('2026-12-03T09:00:00', '2026-12-03T01:00:00Z'),
        AT('2026-12-04T09:00:00', '2026-12-04T01:00:00Z'),
        AT('2026-12-05T09:00:00', '2026-12-05T01:00:00Z'),
      ],
      complete: true,
    },
  })
  const list = screen.getByRole('list', { name: '接下来 3 次' })
  expect(
    within(list)
      .getAllByRole('listitem')
      .map(item => item.textContent),
  ).toEqual(['2026-12-03 09:00', '2026-12-04 09:00', '2026-12-05 09:00'])
  type('时刻', '07:00')
  await settle()
  await answer(await fake.next('preview'), { outcome: 'invalid', body: { code: 'no_future_slot' } })
  expect(screen.getByText('这个时刻已经过去了，换一个以后的时刻。')).toBeTruthy()
  type('时刻', '07:30')
  await settle()
  await answer(await fake.next('preview'), { outcome: 'unavailable' })
  expect(screen.getByText('读不出：连不上服务。')).toBeTruthy()
  type('时刻', '07:45')
  await settle()
  await answer(await fake.next('preview'), { outcome: 'basis-unavailable' })
  expect(screen.getByText('读不出：服务暂时不可用，稍后再试。')).toBeTruthy()
})

it('F2c only a finished preview without a time says there is no next one; one cut short says it was not worked out', async () => {
  await page()
  press('新建日程')
  type('名字', '喝水')
  type('正文', '起来喝水')
  await settle()
  const none = async (complete: boolean) =>
    answer(await fake.next('preview'), { outcome: 'succeeded', body: { upcoming: [], complete } })
  await none(false)
  expect(screen.getByText('这次没算出下一次，稍后再试。')).toBeTruthy()
  expect(screen.queryByText('没有下一次。')).toBeNull()
  type('时刻', '07:00')
  await settle()
  await none(true)
  expect(screen.getByText('没有下一次。')).toBeTruthy()
})

it('F2b a form not filled in previews nothing and, when sent, says what is missing without sending', async () => {
  await page()
  press('新建日程')
  type('名字', '喝水')
  fireEvent.submit(form())
  await settle()
  expect(screen.getByText('写上提醒的正文。')).toBeTruthy()
  expect(named('preview')).toHaveLength(0)
  expect(named('create-schedule')).toHaveLength(0)
})

it('F3 a create not known to have landed is asked after by its id, never sent again; found, it opens', async () => {
  const body = await created(() => {
    type('名字', '喝水')
    type('正文', '起来喝水')
  })
  await answer(
    fake.calls.find(call => call.operation === 'create-schedule')!,
    { outcome: 'uncertain' },
  )
  expect(screen.getByText('不知道建没建成。')).toBeTruthy()
  fireEvent.submit(form())
  await settle()
  const asked = await fake.next('query-create-schedule')
  expect(asked.body).toEqual(body)
  await answer(asked, { outcome: 'not-committed', body: {} })
  fireEvent.submit(form())
  await settle()
  const again = await fake.next('create-schedule')
  expect(again.body).toEqual(body)
  await answer(again, { outcome: 'uncertain' })
  fireEvent.click(screen.getByRole('button', { name: '再确认一次' }))
  await settle()
  const found = await fake.next('query-create-schedule')
  expect(found.body).toEqual(body)
  await answer(found, { outcome: 'succeeded', body: DETAIL })
  expect(named('create-schedule')).toHaveLength(2)
  const read = await fake.next('read-schedule')
  expect(read.body).toEqual({ tenant: expect.any(Object), schedule: 'sch_water' })
  expect(named('list-schedules').length).toBeGreaterThan(1)
})

it('F3b a create refused is said on the form, and the next one is a new create', async () => {
  const body = (await created(() => {
    type('名字', '喝水')
    type('正文', '起来喝水')
  })) as { createId: string }
  await answer(
    fake.calls.find(call => call.operation === 'create-schedule')!,
    {
      outcome: 'limited',
      body: {},
    },
  )
  expect(screen.getByText('日程已经到了上限，建不了。')).toBeTruthy()
  fireEvent.submit(form())
  await settle()
  const next = (await fake.next('create-schedule')).body as { createId: string }
  expect(next.createId).not.toBe(body.createId)
})

it('F3c a create the service could not take now did not land; the same answer to asking after one leaves it not known', async () => {
  await created(() => {
    type('名字', '喝水')
    type('正文', '起来喝水')
  })
  await answer(named('create-schedule')[0]!, { outcome: 'basis-unavailable' })
  expect(screen.getByText('没有建成，稍后再试。')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '再确认一次' })).toBeNull()
  fireEvent.submit(form())
  await settle()
  await answer(named('create-schedule')[1]!, { outcome: 'uncertain' })
  press('再确认一次')
  await answer(await fake.next('query-create-schedule'), { outcome: 'basis-unavailable' })
  expect(screen.getByText('不知道建没建成。')).toBeTruthy()
  expect(screen.getByRole('button', { name: '再确认一次' })).toBeTruthy()
})

it('F4 修改 fills the form with what the schedule holds and sends the revision read; a rule in effect is replaced', async () => {
  await opened()
  press('修改')
  expect((screen.getByLabelText('名字') as HTMLInputElement).value).toBe('喝水')
  expect((screen.getByLabelText('正文') as HTMLTextAreaElement).value).toBe('起来喝水')
  type('时刻', '10:00')
  fireEvent.submit(form())
  await settle()
  const sent = await fake.next('manage-schedule')
  expect(sent.body).toEqual({
    tenant: expect.any(Object),
    actionId: expect.any(String),
    schedule: 'sch_water',
    revision: 2,
    action: {
      kind: 'replace',
      definition: tree({ ...DAILY_DEFINITION, recurrence: cron('0 10 * * *') }),
      reason: '在日程页修改',
    },
  })
  await answer(sent, {
    outcome: 'succeeded',
    body: { ...DETAIL, schedule: 'sch_water2', revision: 1 },
  })
  const read = await fake.next('read-schedule')
  expect(read.body).toEqual({ tenant: expect.any(Object), schedule: 'sch_water2' })
})

it('F4b a draft is revised, not replaced', async () => {
  await opened({ ...DETAIL, control: 'draft' })
  press('修改')
  fireEvent.submit(form())
  await settle()
  const sent = (await fake.next('manage-schedule')).body as { action: { kind: string } }
  expect(sent.action.kind).toBe('revise')
})

it('F4c a revision gone stale says the schedule was just changed and reads it again', async () => {
  await opened()
  press('修改')
  fireEvent.submit(form())
  await settle()
  const reads = named('read-schedule').length
  await answer(await fake.next('manage-schedule'), {
    outcome: 'conflict',
    body: { code: 'revision_conflict' },
  })
  expect(screen.getByText('这份日程刚被改过。')).toBeTruthy()
  expect(screen.queryByRole('form')).toBeNull()
  expect(named('read-schedule').length).toBe(reads + 1)
})

it('F5 暂停 on one in effect and 恢复 on a paused one send the revision read; the page shows what the server then holds', async () => {
  await opened()
  expect(screen.queryByRole('button', { name: '恢复' })).toBeNull()
  press('暂停')
  const sent = await fake.next('manage-schedule')
  expect(sent.body).toEqual({
    tenant: expect.any(Object),
    actionId: expect.any(String),
    schedule: 'sch_water',
    revision: 2,
    action: { kind: 'pause', reason: null },
  })
  const reads = named('read-schedule').length
  await answer(sent, { outcome: 'succeeded', body: { ...DETAIL, control: 'paused', revision: 3 } })
  expect(named('read-schedule').length).toBe(reads + 1)
  await answer(named('read-schedule').at(-1)!, {
    outcome: 'succeeded',
    body: { ...DETAIL, control: 'paused', revision: 3 },
  })
  press('恢复')
  const resumed = await fake.next('manage-schedule')
  expect(resumed.body).toMatchObject({ revision: 3, action: { kind: 'resume', reason: null } })
})

it('F5a a pause the service could not take now did not land; the same answer to asking after one leaves it not known', async () => {
  await opened()
  press('暂停')
  await answer(await fake.next('manage-schedule'), { outcome: 'basis-unavailable' })
  expect(screen.getByText('没有暂停成，稍后再试。')).toBeTruthy()
  press('暂停')
  await answer(named('manage-schedule')[1]!, { outcome: 'uncertain' })
  press('再确认一次')
  await answer(await fake.next('query-manage-schedule'), { outcome: 'basis-unavailable' })
  expect(screen.getByText('不知道暂停成没成。')).toBeTruthy()
})

it('F5b a pause not known to have landed is asked after with the same body', async () => {
  await opened()
  press('暂停')
  const sent = await fake.next('manage-schedule')
  await answer(sent, { outcome: 'uncertain' })
  expect(screen.getByText('不知道暂停成没成。')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '再确认一次' }))
  const asked = await fake.next('query-manage-schedule')
  expect(asked.body).toEqual(sent.body)
  expect(named('manage-schedule')).toHaveLength(1)
})

it.each([
  [
    'a subscription made',
    {
      subscription: {
        feature: 'f',
        featureVersion: 1,
        parameters: { kind: 'object', entries: [] },
        staggerOffsetMs: 0,
        policyVersion: '1',
      },
    },
  ],
  ['an ended', { control: 'stopped' }],
])('F6 %s schedule has none of 修改, 暂停, 恢复', async (_case, change) => {
  await opened({ ...DETAIL, ...change })
  for (const name of ['修改', '暂停', '恢复'])
    expect(screen.queryByRole('button', { name })).toBeNull()
})

type Frames = AsyncGenerator<{ kind: 'changed' }, { kind: 'unavailable' }>
/** Observations the test drives: the first ends at once, as one opened before the protocol is pinned does; each later
 * one says a change when the test says so. */
function observations() {
  const opened: { frame: () => void }[] = []
  const observe = (_open: unknown, options: { signal: AbortSignal }): Frames => {
    const first = opened.length === 0
    const waiting: (() => void)[] = []
    opened.push({ frame: () => waiting.shift()?.() })
    return (async function* () {
      if (first) return { kind: 'unavailable' as const }
      while (!options.signal.aborted) {
        await new Promise<void>(resolve => waiting.push(resolve))
        yield { kind: 'changed' as const }
      }
      return { kind: 'unavailable' as const }
    })()
  }
  return { opened, observe }
}

it('R1 a resume the dispatcher has not yet given its next time: an observation that ended is opened again, and its frame reads the next time in', async () => {
  const watch = observations()
  fake = createFakeClient<Client>(OPERATIONS)
  Object.assign(fake.client, { observe: { 'observe-jobs': watch.observe } })
  const paused = { ...CARD, control: 'paused', next: null }
  render(<SchedulePage client={fake.client} tenant={TENANT} previewDelayMs={0} />)
  await answer(await fake.next('list-schedules'), {
    outcome: 'succeeded',
    body: { items: [paused], next: null },
  })
  fireEvent.click(screen.getByRole('button', { name: /^喝水/ }))
  await answer(await fake.next('read-schedule'), {
    outcome: 'succeeded',
    body: { ...DETAIL, ...paused },
  })
  press('恢复')
  const resumed = { ...DETAIL, control: 'active', next: null, revision: 3 }
  await answer(await fake.next('manage-schedule'), { outcome: 'succeeded', body: resumed })
  await answer(named('read-schedule').at(-1)!, { outcome: 'succeeded', body: resumed })
  expect(screen.getByText('没有下一次')).toBeTruthy()
  await act(() => new Promise(resolve => setTimeout(resolve, 700)))
  expect(watch.opened).toHaveLength(2)
  const reads = named('read-schedule').length
  await act(async () => {
    watch.opened[1]!.frame()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
  expect(named('read-schedule').length).toBe(reads + 1)
  await answer(named('read-schedule').at(-1)!, {
    outcome: 'succeeded',
    body: { ...resumed, next: CARD.next },
  })
  expect(document.querySelector('[aria-label="日程详情"]')?.textContent).toBe(
    '做什么提醒时间每天 09:00下一次2026-12-02 09:00',
  )
  expect(screen.queryByText('没有下一次')).toBeNull()
})

const disabledOf = (name: string) => {
  const button = screen.getByRole('button', { name }) as HTMLButtonElement
  return [button.disabled, button.getAttribute('aria-disabled')]
}

it('A1 新建日程 cannot be pressed only while the new form is open, and says so; the form’s 新建 only while it is being sent', async () => {
  await opened()
  expect(disabledOf('新建日程')).toEqual([false, null])
  press('修改')
  expect(disabledOf('新建日程')).toEqual([false, null])
  press('新建日程')
  expect(disabledOf('新建日程')).toEqual([true, null])
  expect(disabledOf('新建')).toEqual([false, null])
  type('名字', '喝水')
  type('正文', '起来喝水')
  fireEvent.submit(form())
  await settle()
  expect(disabledOf('新建')).toEqual([true, null])
  await answer(await fake.next('create-schedule'), { outcome: 'limited', body: {} })
  expect(disabledOf('新建')).toEqual([false, null])
  press('回到列表')
  expect(disabledOf('新建日程')).toEqual([false, null])
})
