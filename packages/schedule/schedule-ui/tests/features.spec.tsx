// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { readTenantText, type Codec } from '@omne-harness/public-contract'
import { scheduleProtocol, type ScheduleProtocol } from '@omne-harness/schedule-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import { parseInstant, type Instant } from '@omne-harness/utc-instant'
import { SchedulePage } from '../src/index.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { createFakeClient, type Call, type FakeClient } from './fixtures/fake-client.ts'
import { stubInView } from './fixtures/in-view.ts'

type Client = ClientOf<ScheduleProtocol>
const OPERATIONS = Object.keys(scheduleProtocol.operations)
const { operations } = scheduleProtocol
const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const TENANT_ID = readTenantText(TENANT)
const LIMITS = {
  maxBytes: 65_536,
  maxDepth: 16,
  maxItems: 1_024,
  maxMembers: 64,
  maxStringLength: 1_024,
  maxNumberLength: 32,
}

/** A value as the protocol client hands it over: written to the wire by the protocol's own codec and read back. */
function real<T>(codec: Codec<T>, value: unknown): T {
  const written = codec.write(value as T, LIMITS)
  if (!written.ok) throw new Error(JSON.stringify(written.rejection))
  const read = codec.read(written.value, LIMITS)
  if (!read.ok) throw new Error(JSON.stringify(read.rejection))
  return read.value
}

/** Whether the protocol's codec takes a body the page sent. */
function sendable(operation: keyof typeof operations, body: unknown): boolean {
  return operations[operation].body.write(body as never, LIMITS).ok
}

function instant(text: string): Instant {
  const parsed = parseInstant(text)
  if (!parsed.ok) throw new Error(text)
  return parsed.value
}

const tree = (values: Readonly<Record<string, string | number | boolean>>) => ({
  kind: 'object',
  entries: Object.entries(values).map(([key, value]) => ({
    key,
    value:
      typeof value === 'number'
        ? { kind: 'number', lexeme: String(value) }
        : typeof value === 'string'
          ? { kind: 'string', value }
          : { kind: 'boolean', value },
  })),
})

const PING = {
  name: 'test.ping',
  version: 1,
  title: '每日自检',
  description: '每天按时检查一遍服务。',
  controllable: true,
  parameters: [
    { name: 'hour', kind: 'number', title: '几点', default: { kind: 'number', lexeme: '9' } },
    { name: 'note', kind: 'string', title: '附言', default: { kind: 'string', value: '早' } },
    { name: 'loud', kind: 'boolean', title: '要通知', default: { kind: 'boolean', value: true } },
  ],
  staggerWindowMs: 600_000,
  policyVersion: 'p1',
}
const SWEEP = {
  name: 'drb.sweep',
  version: 1,
  title: '闲置检查',
  description: '平台定时检查闲置的资源。',
  controllable: false,
  parameters: [],
  staggerWindowMs: 0,
  policyVersion: 'p1',
}
const catalogOf = (items: unknown[]) =>
  real(operations['list-features'].outcomes.succeeded, { items })

const MONTHLY = {
  schedule: 'sch_monthly',
  label: '月报提醒',
  control: 'active',
  standing: 'ready',
  author: { kind: 'human' },
  next: null,
  revision: 2,
}
const SLOT_AT = {
  at: instant('2026-12-01T01:00:00Z'),
  local: '2026-12-01T09:00:00',
  calendar: null,
  version: null,
}
const SUBSCRIBED = {
  schedule: 'sch_ping',
  label: '每日自检',
  control: 'active',
  standing: 'ready',
  author: { kind: 'human' },
  next: { ...SLOT_AT, dueAt: instant('2026-12-01T01:04:12Z') },
  revision: 3,
  subscription: {
    feature: 'test.ping',
    featureVersion: 1,
    parameters: tree({ hour: 7, note: '晚', loud: false }),
    staggerOffsetMs: 252_000,
    policyVersion: 'p1',
  },
}
const listOf = (items: unknown[], next: string | null = null) =>
  real(operations['list-schedules'].outcomes.succeeded, { items, next })
const detailOf = (card: object) =>
  real(operations['read-schedule'].outcomes.succeeded, {
    ...card,
    createdAt: instant('2026-11-30T03:00:00Z'),
    definition: { kind: 'object', entries: [] },
  })

beforeAll(stubAnimation)
beforeEach(() => {
  stubInView()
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

/** The page with its list and its catalog read. */
async function page(items: unknown[] = [MONTHLY], catalog = catalogOf([PING, SWEEP])) {
  const fake = createFakeClient<Client>(OPERATIONS)
  render(<SchedulePage client={fake.client} tenant={TENANT} />)
  await answer(await fake.next('list-schedules'), { outcome: 'succeeded', body: listOf(items) })
  const features = await fake.next('list-features')
  expect(features.body).toEqual({ tenant: TENANT_ID })
  await answer(features, { outcome: 'succeeded', body: catalog })
  return fake
}

/** Opens 系统功能 and answers the read of the subscriptions now in effect. */
async function features(fake: FakeClient<Client>, subscribed: unknown[] = []) {
  fireEvent.click(screen.getByRole('button', { name: /^系统功能/ }))
  const read = await fake.next('list-schedules')
  expect(read.body).toEqual({
    tenant: TENANT_ID,
    control: null,
    terminal: false,
    cursor: null,
    limit: 100,
  })
  await answer(read, { outcome: 'succeeded', body: listOf(subscribed) })
}

const rows = () => [
  ...document.querySelectorAll<HTMLElement>('[data-omne-part="schedule.feature"]'),
]
const row = (at: number) => rows()[at]!
const label = (element: HTMLElement) => element.querySelector('.setting-row-label')?.textContent
const facts = (element: HTMLElement) =>
  [...element.querySelectorAll('.fact-list-row')].map(fact => [
    fact.querySelector('dt')?.textContent,
    fact.querySelector('dd')?.textContent,
  ])
const told = (element: HTMLElement) =>
  [...element.querySelectorAll('.setting-row-notice [data-inline-notice]')].map(
    notice => notice.textContent,
  )
const field = (form: HTMLElement, name: string) => within(form).getByLabelText(name)

it('F1 an empty catalog draws no section and no entry', async () => {
  const fake = await page([MONTHLY], catalogOf([]))
  expect(screen.queryByText('系统功能')).toBeNull()
  expect(fake.calls.map(call => call.operation)).toEqual(['list-schedules', 'list-features'])
})

it('F2 the entry opens each feature: title, description, whether it can be subscribed, parameters with defaults, stagger', async () => {
  const fake = await page()
  const entry = screen.getByRole('button', { name: /^系统功能/ })
  expect(entry.textContent).toBe('系统功能')
  await features(fake)
  expect(entry.getAttribute('aria-current')).toBe('true')
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('系统功能')
  expect(rows().map(label)).toEqual(['每日自检', '闲置检查'])
  expect(rows().map(each => each.querySelector('.setting-row-hint')?.textContent)).toEqual([
    '每天按时检查一遍服务。',
    '平台定时检查闲置的资源。',
  ])
  expect(facts(row(0))).toEqual([
    ['几点', '缺省 9'],
    ['附言', '缺省 早'],
    ['要通知', '缺省 是'],
    ['错峰', '至多晚 10 分钟，每份订阅固定'],
  ])
  expect(facts(row(1))).toEqual([['订阅', '由系统安排，不能自己订']])
  expect(
    within(row(0))
      .getAllByRole('button')
      .map(button => button.textContent),
  ).toEqual(['订阅'])
  expect(within(row(1)).queryAllByRole('button')).toEqual([])
  expect(screen.queryByText(/test\.ping|drb\.sweep|p1/)).toBeNull()
})

it('F3 订阅 opens the form in the row with the defaults filled; its 订阅 sends what is filled; the row then says 已订', async () => {
  const fake = await page()
  await features(fake)
  expect(within(row(0)).queryByRole('form')).toBeNull()
  fireEvent.click(within(row(0)).getByRole('button', { name: '订阅' }))
  const form = within(row(0)).getByRole('form', { name: '订阅每日自检' })
  expect((field(form, '几点') as HTMLInputElement).value).toBe('9')
  expect((field(form, '附言') as HTMLInputElement).value).toBe('早')
  expect(field(form, '要通知').getAttribute('aria-checked')).toBe('true')
  fireEvent.change(field(form, '附言'), { target: { value: '午' } })
  fireEvent.click(field(form, '要通知'))
  fireEvent.click(within(form).getByRole('button', { name: '订阅' }))
  const sent = await fake.next('subscribe-feature')
  const { subscribeId, ...body } = sent.body as { subscribeId: string }
  expect(body).toEqual({
    tenant: TENANT_ID,
    feature: 'test.ping',
    parameters: tree({ hour: 9, note: '午', loud: false }),
  })
  expect(subscribeId).toMatch(/^subscribe:test\.ping:/)
  expect(sendable('subscribe-feature', sent.body)).toBe(true)
  const made = {
    ...SUBSCRIBED,
    subscription: {
      ...SUBSCRIBED.subscription,
      parameters: tree({ hour: 9, note: '午', loud: false }),
    },
  }
  await answer(sent, { outcome: 'succeeded', body: detailOf(made) })
  expect(label(row(0))).toBe('每日自检已订')
  expect(within(row(0)).queryByRole('form')).toBeNull()
  expect(facts(row(0))).toEqual([
    ['几点', '9'],
    ['附言', '午'],
    ['要通知', '否'],
    ['错峰', '晚 4 分钟 12 秒'],
  ])
  const again = fake.calls.filter(call => call.operation === 'list-schedules')
  expect(again.map(call => (call.body as { terminal: boolean }).terminal)).toEqual([
    false,
    false,
    false,
    false,
  ])
})

it('F4 a subscribed feature: 改参数 sends the new parameters with its revision; 取消订阅 asks once and stops its schedule', async () => {
  const fake = await page()
  await features(fake, [SUBSCRIBED])
  expect(label(row(0))).toBe('每日自检已订')
  expect(facts(row(0))).toEqual([
    ['几点', '7'],
    ['附言', '晚'],
    ['要通知', '否'],
    ['错峰', '晚 4 分钟 12 秒'],
  ])
  fireEvent.click(within(row(0)).getByRole('button', { name: '改参数' }))
  const form = within(row(0)).getByRole('form', { name: '改每日自检的参数' })
  expect((field(form, '几点') as HTMLInputElement).value).toBe('7')
  expect(field(form, '要通知').getAttribute('aria-checked')).toBe('false')
  fireEvent.change(field(form, '几点'), { target: { value: '8.50' } })
  fireEvent.click(within(form).getByRole('button', { name: '保存' }))
  const change = await fake.next('change-subscription')
  const { actionId, ...changed } = change.body as { actionId: string }
  expect(changed).toEqual({
    tenant: TENANT_ID,
    schedule: 'sch_ping',
    revision: 3,
    parameters: tree({ hour: 8.5, note: '晚', loud: false }),
  })
  expect(actionId).toMatch(/^change:sch_ping:/)
  expect(sendable('change-subscription', change.body)).toBe(true)
  const revised = {
    ...SUBSCRIBED,
    revision: 4,
    subscription: {
      ...SUBSCRIBED.subscription,
      parameters: tree({ hour: 8, note: '晚', loud: false }),
    },
  }
  await answer(change, { outcome: 'succeeded', body: detailOf(revised) })
  expect(facts(row(0))[0]).toEqual(['几点', '8'])
  fireEvent.click(within(row(0)).getByRole('button', { name: '取消订阅' }))
  expect(fake.calls.filter(call => call.operation === 'manage-schedule')).toEqual([])
  expect(within(row(0)).getByText('之后不再到点；已经开始的照常收场。')).toBeTruthy()
  fireEvent.click(within(row(0)).getAllByRole('button', { name: '取消订阅' }).at(-1)!)
  const stop = await fake.next('manage-schedule')
  const { actionId: stopId, ...stopped } = stop.body as { actionId: string }
  expect(stopped).toEqual({
    tenant: TENANT_ID,
    schedule: 'sch_ping',
    revision: 4,
    action: { kind: 'stop', reason: null },
  })
  expect(stopId).toMatch(/^unsubscribe:sch_ping:/)
  expect(sendable('manage-schedule', stop.body)).toBe(true)
  await answer(stop, { outcome: 'succeeded', body: detailOf({ ...revised, control: 'stopped' }) })
  expect(label(row(0))).toBe('每日自检')
  expect(
    within(row(0))
      .getAllByRole('button')
      .map(button => button.textContent),
  ).toEqual(['订阅'])
})

it.each([
  [
    { outcome: 'invalid', body: { code: 'unknown_feature', reason: 'x' } },
    '这一项系统功能已经不在了。',
  ],
  [
    { outcome: 'invalid', body: { code: 'invalid_parameters', reason: 'x' } },
    '参数不合这一项的要求。',
  ],
  [
    { outcome: 'unsupported', body: { code: 'not_controllable' } },
    '这一项由系统安排，不能自己订。',
  ],
  [{ outcome: 'unsupported', body: { code: 'feature_unavailable' } }, '这一项现在用不了。'],
  [{ outcome: 'conflict', body: { code: 'already_subscribed' } }, '已经订过这一项了。'],
  [{ outcome: 'invalid', body: { code: 'invalid_input', reason: 'x' } }, '没有订上。'],
  [{ outcome: 'limited', body: {} }, '日程已经到了上限，订不了。'],
  [{ outcome: 'denied' }, '你没有权限订阅。'],
  [{ outcome: 'basis-unavailable' }, '没有订上，稍后再试。'],
  [{ outcome: 'protocol-rejected' }, '订阅没有发出：这一页与服务的版本对不上，更新之后再试。'],
])('F5 a refused 订阅 %o says %s under its row, the form left open', async (refusal, text) => {
  const fake = await page()
  await features(fake)
  fireEvent.click(within(row(0)).getByRole('button', { name: '订阅' }))
  const form = within(row(0)).getByRole('form', { name: '订阅每日自检' })
  fireEvent.click(within(form).getByRole('button', { name: '订阅' }))
  await answer(await fake.next('subscribe-feature'), refusal)
  expect(told(row(0))).toEqual([text])
  expect(label(row(0))).toBe('每日自检')
  expect(within(row(0)).getByRole('form', { name: '订阅每日自检' })).toBeTruthy()
})

it.each(['unknown', 'uncertain', 'unavailable'])(
  'F6 a 订阅 answered %s is not known and says so; 再确认一次 sends the same one again',
  async outcome => {
    const fake = await page()
    await features(fake)
    fireEvent.click(within(row(0)).getByRole('button', { name: '订阅' }))
    const form = within(row(0)).getByRole('form', { name: '订阅每日自检' })
    fireEvent.click(within(form).getByRole('button', { name: '订阅' }))
    const first = await fake.next('subscribe-feature')
    await answer(first, { outcome })
    expect(told(row(0))).toEqual(['不知道订没订上。再确认一次'])
    fireEvent.click(within(row(0)).getByRole('button', { name: '再确认一次' }))
    const second = await fake.next('subscribe-feature')
    expect(second.body).toEqual(first.body)
    await answer(second, { outcome: 'succeeded', body: detailOf(SUBSCRIBED) })
    expect(told(row(0))).toEqual([])
    expect(label(row(0))).toBe('每日自检已订')
  },
)

it('F6b a 订阅 sent again and answered by a service that could not take it now is still not known: the first may have landed', async () => {
  const fake = await page()
  await features(fake)
  fireEvent.click(within(row(0)).getByRole('button', { name: '订阅' }))
  const form = within(row(0)).getByRole('form', { name: '订阅每日自检' })
  fireEvent.click(within(form).getByRole('button', { name: '订阅' }))
  await answer(await fake.next('subscribe-feature'), { outcome: 'uncertain' })
  fireEvent.click(within(row(0)).getByRole('button', { name: '再确认一次' }))
  await answer(await fake.next('subscribe-feature'), { outcome: 'basis-unavailable' })
  expect(told(row(0))).toEqual(['不知道订没订上。再确认一次'])
})

it('F7 a number that is not a number is said under the row and nothing is sent', async () => {
  const fake = await page()
  await features(fake)
  fireEvent.click(within(row(0)).getByRole('button', { name: '订阅' }))
  const form = within(row(0)).getByRole('form', { name: '订阅每日自检' })
  fireEvent.change(field(form, '几点'), { target: { value: '' } })
  fireEvent.click(within(form).getByRole('button', { name: '订阅' }))
  expect(told(row(0))).toEqual(['「几点」要填一个数。'])
  expect(fake.calls.filter(call => call.operation === 'subscribe-feature')).toEqual([])
})

it('F8 a catalog that cannot be read is an entry that says so; opened, it says why and reads again on 重试', async () => {
  const fake = createFakeClient<Client>(OPERATIONS)
  render(<SchedulePage client={fake.client} tenant={TENANT} />)
  await answer(await fake.next('list-schedules'), { outcome: 'succeeded', body: listOf([MONTHLY]) })
  await answer(await fake.next('list-features'), { outcome: 'basis-unavailable' })
  const entry = screen.getByRole('button', { name: /^系统功能/ })
  expect(entry.textContent).toBe('系统功能现在读不出')
  fireEvent.click(entry)
  expect(screen.getByText('读不出：服务暂时不可用，稍后再试。')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  await answer(await fake.next('list-features'), { outcome: 'succeeded', body: catalogOf([PING]) })
  await answer(await fake.next('list-schedules'), { outcome: 'succeeded', body: listOf([]) })
  expect(rows().map(label)).toEqual(['每日自检'])
})

it('F9 a subscription schedule says which feature it came from; one no longer listed is said without its name', async () => {
  const fake = await page([SUBSCRIBED])
  fireEvent.click(screen.getByRole('button', { name: /^每日自检/ }))
  await answer(await fake.next('read-schedule'), {
    outcome: 'succeeded',
    body: detailOf(SUBSCRIBED),
  })
  expect(facts(screen.getByLabelText('日程详情'))).toEqual([
    ['来自', '系统功能「每日自检」'],
    ['下一次', '2026-12-01 09:00'],
  ])
  cleanup()
  const other = await page([SUBSCRIBED], catalogOf([SWEEP]))
  fireEvent.click(screen.getByRole('button', { name: /^每日自检/ }))
  await answer(await other.next('read-schedule'), {
    outcome: 'succeeded',
    body: detailOf(SUBSCRIBED),
  })
  expect(facts(screen.getByLabelText('日程详情'))[0]).toEqual(['来自', '一项系统功能'])
})

it('F10 a staggered schedule writes the planned time and how much later it is due, in the next times and in what happened', async () => {
  const fake = await page([SUBSCRIBED])
  fireEvent.click(screen.getByRole('button', { name: /^每日自检/ }))
  await answer(await fake.next('read-schedule'), {
    outcome: 'succeeded',
    body: detailOf(SUBSCRIBED),
  })
  const next = {
    ...SLOT_AT,
    at: instant('2026-12-02T01:00:00Z'),
    local: '2026-12-02T09:00:00',
    dueAt: instant('2026-12-02T01:04:12Z'),
  }
  const plain = { ...SLOT_AT, at: instant('2026-12-03T01:00:00Z'), local: '2026-12-03T09:00:00' }
  await answer(await fake.next('preview'), {
    outcome: 'succeeded',
    body: real(operations.preview.outcomes.succeeded, { upcoming: [next, plain], complete: true }),
  })
  const job = {
    job: 'job_1',
    state: 'concluded',
    outcome: 'succeeded',
    stop: 'none',
    origin: 'due',
    acceptedAt: instant('2026-12-01T01:04:12Z'),
    startedAt: instant('2026-12-01T01:04:12Z'),
    endedAt: instant('2026-12-01T01:16:12Z'),
  }
  const slot = {
    kind: 'slot',
    row: 'slot:1',
    schedule: 'sch_ping',
    at: instant('2026-12-01T01:00:00Z'),
    local: '2026-12-01T09:00:00',
    disposition: 'acceptedExecution',
    reason: 'accepted',
    job,
  }
  await answer(await fake.next('list-jobs'), {
    outcome: 'succeeded',
    body: real(operations['list-jobs'].outcomes.succeeded, { items: [slot], next: null }),
  })
  expect([...screen.getByLabelText('时间表').children].map(item => item.textContent)).toEqual([
    '2026-12-02 09:00实际晚 4 分钟 12 秒到期',
    '2026-12-03 09:00',
  ])
  expect([...screen.getByLabelText('已发生').children].map(item => item.textContent)).toEqual([
    '2026-12-01 09:00实际晚 4 分钟 12 秒到期 · 用时 12 分钟',
  ])
})
