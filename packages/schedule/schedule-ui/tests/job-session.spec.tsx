// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { scheduleProtocol, type ScheduleProtocol } from '@omne-harness/schedule-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { PointItem } from '@omne-harness/shell-contract'
import { serveProtocol } from '@omne-harness/shell-contract/testing'
import { parseInstant, type Instant } from '@omne-harness/utc-instant'
import { createScheduleUiModule, scheduleJobTarget, scheduleTarget } from '../src/cordis.ts'
import { openerOf, provenanceText, sessionOf } from '../src/model/job-session.ts'
import type { JobDetail } from '../src/model/jobs.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { createFakeClient, type Call } from './fixtures/fake-client.ts'
import { stubInView } from './fixtures/in-view.ts'
import { startShell } from './fixtures/reference-shell.ts'

type Client = ClientOf<ScheduleProtocol>
type Status = PointItem<{ readonly session: string }>
const OPERATIONS = Object.keys(scheduleProtocol.operations)
const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

function instant(text: string): Instant {
  const parsed = parseInstant(text)
  if (!parsed.ok) throw new Error(text)
  return parsed.value
}

/** A JSON value as the protocol client decodes it. */
function tree(value: unknown): unknown {
  if (value === null) return { kind: 'null' }
  if (typeof value === 'string') return { kind: 'string', value }
  if (Array.isArray(value)) return { kind: 'array', items: value.map(tree) }
  const entries = Object.entries(value as object).map(([key, inner]) => ({
    key,
    value: tree(inner),
  }))
  return { kind: 'object', entries }
}

const agentWork = (session: object) =>
  tree({ kind: 'agent', session, instruction: { purpose: '写月报' } })
const NEW = { mode: 'new', agentDefinitionRef: 'coding' }
const ACCOUNT = {
  definition: { name: 'coding', version: 'v7' },
  outcome: null,
  deliverables: [],
  since: 'e-4',
  run: 'run-2',
}
const JOB = {
  job: 'job_1',
  state: 'running',
  outcome: null,
  stop: 'none',
  origin: 'due',
  acceptedAt: instant('2026-11-30T09:00:00Z'),
  startedAt: instant('2026-11-30T09:00:00Z'),
  endedAt: null,
  schedule: 'sch_monthly',
  slot: instant('2026-11-30T09:00:00Z'),
  local: '2026-11-30T17:00:00',
  calendar: null,
  version: null,
  revision: 2,
  work: agentWork(NEW),
  reason: null,
  where: { kind: 'session', session: 's-9', account: ACCOUNT },
  events: [
    { seq: 1, kind: 'accepted', at: instant('2026-11-30T09:00:00Z') },
    { seq: 2, kind: 'startIntent', at: instant('2026-11-30T09:00:01Z') },
    { seq: 3, kind: 'taken', at: instant('2026-11-30T09:00:02Z') },
    { seq: 4, kind: 'taken', at: instant('2026-11-30T09:00:03Z') },
  ],
  notices: [],
}
const DETAIL = {
  schedule: 'sch_monthly',
  label: '月报提醒',
  control: 'active',
  standing: 'ready',
  author: { kind: 'human' },
  next: null,
  revision: 2,
  createdAt: instant('2026-11-17T03:00:00Z'),
  definition: {},
}

beforeAll(stubAnimation)
beforeEach(() => void stubInView())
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

/** The module on a shell, with the two things the assembly hands in; what it put on the status line is kept. */
async function assembled(handed: 'both' | 'neither' = 'both') {
  const { root, shell } = await startShell()
  const fake = createFakeClient<Client>(OPERATIONS)
  await serveProtocol(root, scheduleProtocol, fake.client)
  const status: Status[] = []
  const options = {
    conversation: (session: string, run?: string) => ({
      page: 'talk',
      subject: JSON.stringify(run === undefined ? { session } : { session, run }),
    }),
    sessionStatus: {
      name: 'session.status',
      contribute: (_shell: unknown, item: Status) => void status.push(item),
    },
  }
  await root.plugin(createScheduleUiModule(handed === 'both' ? options : {}))
  const navigate = vi.spyOn(shell, 'navigate')
  const page = (subject?: string) =>
    render(
      <>
        {shell
          .items('pages')[0]!
          .render(subject === undefined ? { scope: TENANT } : { scope: TENANT, subject })}
      </>,
    )
  return { fake, status, navigate, page }
}

async function jumped(job: object, handed: 'both' | 'neither' = 'both') {
  const world = await assembled(handed)
  world.page('job_1')
  const read = await world.fake.next('read-job')
  expect(read.body).toEqual({ tenant: readTenantText(TENANT), job: 'job_1' })
  await answer(read, { outcome: 'succeeded', body: job })
  return world
}

it('S0 a jump that names a schedule opens the page on that schedule: its record is read by the id the jump gave, with no Job read', async () => {
  const world = await assembled()
  expect(scheduleTarget('sch_9')).toEqual({ page: 'schedules', subject: 'schedule:sch_9' })
  world.page(scheduleTarget('sch_9').subject)
  const read = await world.fake.next('read-schedule')
  expect(read.body).toEqual({ tenant: readTenantText(TENANT), schedule: 'sch_9' })
  await answer(read, {
    outcome: 'succeeded',
    body: {
      schedule: 'sch_9',
      label: '每日回信',
      control: 'exhausted',
      standing: 'ready',
      author: { kind: 'agent', session: 's-9' },
      next: null,
      revision: 4,
      createdAt: JOB.acceptedAt,
      definition: {},
      archive: { state: 'awaiting', target: 'drb_1:成品库.keep:daily.md' },
    },
  })
  expect(screen.getByRole('heading', { name: '每日回信' })).toBeTruthy()
  expect(document.querySelector('.list-reading-toolbar-name')?.textContent).toBe('每日回信')
  expect(screen.getByRole('button', { name: '确认归档' })).toBeTruthy()
  expect(world.fake.calls.filter(call => call.operation === 'read-job')).toEqual([])
})

it('S1 a jump that names a Job opens the page on that Job, and 回到日程 goes back to the list', async () => {
  const { fake } = await jumped(JOB)
  expect(screen.getByLabelText('运行详情').textContent).toContain('在哪里跑一个会话')
  expect(screen.getByLabelText('运行详情').textContent).not.toMatch(/s-9|coding|v7/)
  expect(document.querySelector('.list-reading-toolbar-name')?.textContent).toBe(
    '2026-11-30 17:00 的运行',
  )
  expect(scheduleJobTarget('job_1')).toEqual({ page: 'schedules', subject: 'job_1' })
  fireEvent.click(screen.getByRole('button', { name: '回到日程' }))
  expect(screen.queryByLabelText('运行详情')).toBeNull()
  expect(fake.calls.map(call => call.operation)).toContain('list-schedules')
})

it('S1b a jump to a Job of a schedule that has ended opens the whole span, so 回到日程 shows that schedule', async () => {
  const { fake } = await jumped(JOB)
  const mine = await fake.next('read-job')
  await answer(mine, { outcome: 'succeeded', body: JOB })
  const record = await fake.next('read-schedule')
  expect(record.body).toMatchObject({ schedule: 'sch_monthly' })
  await answer(record, { outcome: 'succeeded', body: { ...DETAIL, control: 'exhausted' } })
  const lists = fake.calls.filter(call => call.operation === 'list-schedules')
  expect(lists.at(-1)?.body).toMatchObject({ terminal: true })
  await answer(lists.at(-1)!, {
    outcome: 'succeeded',
    body: { items: [{ ...DETAIL, control: 'exhausted' }], next: null },
  })
  fireEvent.click(screen.getByRole('button', { name: '回到日程' }))
  expect(screen.getByRole('button', { name: /^月报提醒/ })).toBeTruthy()
  expect(
    screen.getByRole('button', { name: '全部，含已结束的' }).getAttribute('aria-pressed'),
  ).toBe('true')
})

it('S1c a jump to a Job of a schedule still current keeps the current span', async () => {
  const { fake } = await jumped(JOB)
  await answer(await fake.next('read-job'), { outcome: 'succeeded', body: JOB })
  await answer(await fake.next('read-schedule'), { outcome: 'succeeded', body: DETAIL })
  const lists = fake.calls.filter(call => call.operation === 'list-schedules')
  expect(lists.map(call => (call.body as { terminal: boolean }).terminal)).toEqual([false])
})

it('S2 打开会话 on where it runs jumps to the session, at the run the work began in; there is no list of steps', async () => {
  const { navigate } = await jumped(JOB)
  const offered = screen.getAllByRole('button', { name: '打开会话' })
  expect(offered).toHaveLength(1)
  expect(offered[0]!.closest('.fact-list-row')?.textContent).toContain('在哪里跑')
  fireEvent.click(offered[0]!)
  expect(navigate.mock.calls).toEqual([['talk', '{"session":"s-9","run":"run-2"}']])
  expect(screen.queryByLabelText('经过的每一步')).toBeNull()
  expect(document.querySelector('#schedule-job-steps')).toBeNull()
})

it('S3 no run began yet: 打开会话 jumps to the session alone', async () => {
  const where = { ...JOB.where, account: { ...ACCOUNT, since: null, run: null } }
  const { navigate } = await jumped({ ...JOB, where })
  fireEvent.click(screen.getAllByRole('button', { name: '打开会话' })[0]!)
  expect(navigate.mock.calls).toEqual([['talk', '{"session":"s-9"}']])
})

it.each([
  ['what the session left cannot be read', { ...JOB, where: { ...JOB.where, account: null } }],
  [
    'a program carries it out',
    { ...JOB, where: { kind: 'program', program: 'p', execution: 'x' } },
  ],
  ['nothing carries it out yet', { ...JOB, where: null }],
])('S4 %s: there is no 打开会话', async (_name, job) => {
  await jumped(job)
  expect(screen.getByLabelText('运行详情')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '打开会话' })).toBeNull()
})

it('S6a a session that delivered nothing yet has no deliverables section', async () => {
  await jumped(JOB)
  expect(document.querySelector('#schedule-job-results')).toBeNull()
  expect(screen.queryByText('还没有交付物。')).toBeNull()
})

it.each([
  [
    'a session delivered two files',
    { ...JOB.where, account: { ...ACCOUNT, deliverables: ['a.md', 'b.md'] } },
    'a.mdb.md',
  ],
  ['what the session left cannot be read', { ...JOB.where, account: null }, '交付物此刻读不到。'],
])('S6 %s: the deliverables say so', async (_name, where, said) => {
  await jumped({ ...JOB, where })
  const results = document.querySelector('#schedule-job-results')
  expect(results?.textContent).toBe(`交付物${said}`)
  const listed = [...(results?.querySelectorAll('li') ?? [])].map(item => item.textContent)
  expect(listed).toEqual(said === 'a.mdb.md' ? ['a.md', 'b.md'] : [])
})

it.each([
  ['a program carries it out', { kind: 'program', program: 'p', execution: 'x' }],
  ['nothing carries it out yet', null],
])('S6b %s: there is no deliverables section, nothing is to be delivered', async (_name, where) => {
  await jumped({ ...JOB, where })
  expect(screen.getByLabelText('运行详情')).toBeTruthy()
  expect(document.querySelector('#schedule-job-results')).toBeNull()
})

it('S5 an assembly that hands in no way to a session: no 打开会话, and nothing on a status line', async () => {
  const { status } = await jumped(JOB, 'neither')
  expect(screen.queryByRole('button', { name: '打开会话' })).toBeNull()
  expect(status).toEqual([])
})

async function provenance(items: unknown, outcome = 'succeeded') {
  const world = await assembled()
  expect(world.status.map(item => item.id)).toEqual(['schedule.job-provenance'])
  const view = render(
    <>{world.status[0]!.render({ scope: TENANT, subject: { session: 's-9' } })}</>,
  )
  const read = await world.fake.next('read-session-jobs')
  expect(read.body).toEqual({ tenant: readTenantText(TENANT), session: 's-9' })
  expect(view.container.textContent).toBe('')
  await answer(read, outcome === 'succeeded' ? { outcome, body: { items } } : { outcome })
  return { ...world, view }
}

it('P1 a session a Job of a schedule opened says so with the name of the schedule, and the line goes back to that Job', async () => {
  const later = { ...JOB, job: 'job_2', work: agentWork({ mode: 'existing', sessionRef: 's-9' }) }
  const { fake, navigate, view } = await provenance([later, JOB])
  expect(view.container.textContent).toBe('')
  const shown = await fake.next('read-schedule')
  expect(shown.body).toEqual({ tenant: readTenantText(TENANT), schedule: 'sch_monthly' })
  await answer(shown, { outcome: 'succeeded', body: DETAIL })
  expect(view.container.textContent).toBe('由日程「月报提醒」开启')
  fireEvent.click(screen.getByRole('button', { name: '由日程「月报提醒」开启' }))
  expect(navigate.mock.calls).toEqual([['schedules', 'job_1']])
})

it.each([['not-visible'], ['basis-unavailable']])(
  'P2 the schedule answers %s: no line is drawn',
  async outcome => {
    const { fake, view } = await provenance([JOB])
    await answer(await fake.next('read-schedule'), { outcome })
    expect(view.container.textContent).toBe('')
  },
)

it('P2b a schedule without a name is said as one schedule, never as 未命名', async () => {
  const { fake, view } = await provenance([JOB])
  await answer(await fake.next('read-schedule'), {
    outcome: 'succeeded',
    body: { ...DETAIL, label: null },
  })
  expect(view.container.textContent).toBe('由一份日程开启')
})

it('P3 a Job started directly opened it: the line says so and no schedule is read', async () => {
  const { fake, view } = await provenance([{ ...JOB, schedule: null }])
  expect(view.container.textContent).toBe('由一次直接发起的运行开启')
  expect(fake.calls.map(call => call.operation)).toEqual(['read-session-jobs'])
})

it.each([
  ['no Job', [], 'succeeded'],
  [
    'only Jobs sent to a session that was there',
    [{ ...JOB, work: agentWork({ mode: 'existing', sessionRef: 's-9' }) }],
    'succeeded',
  ],
  ['an answer that cannot be read', [], 'basis-unavailable'],
  ['a refusal', [], 'denied'],
])('P4 %s: nothing is drawn', async (_name, items, outcome) => {
  const { view, fake } = await provenance(items, outcome)
  expect(view.container.textContent).toBe('')
  expect(fake.calls.map(call => call.operation)).toEqual(['read-session-jobs'])
})

it.each([
  ['no tenant', undefined],
  ['a text that names no tenant', 'not-a-tenant'],
])('P5 %s: nothing is drawn and nothing is read', async (_name, scope) => {
  const { status, fake } = await assembled()
  const view = render(<>{status[0]!.render({ scope, subject: { session: 's-9' } })}</>)
  expect(view.container.textContent).toBe('')
  expect(fake.calls).toEqual([])
})

it('the model: the session of a Job, the Job that opened a session, the words of the line', () => {
  const detail = JOB as unknown as JobDetail
  expect(sessionOf(detail.where)).toEqual({ session: 's-9', run: 'run-2' })
  expect(sessionOf(null)).toBeNull()
  expect(openerOf([detail])).toBe(detail)
  expect(
    openerOf([{ ...detail, work: tree({ kind: 'program', programRef: 'p' }) } as JobDetail]),
  ).toBe(undefined)
  expect(provenanceText('月报')).toBe('由日程「月报」开启')
  expect(provenanceText(null)).toBe('由一份日程开启')
})

const notice = (event: string, state: string, refusal: string | null = null) => ({
  event,
  state,
  at: instant('2026-11-30T09:00:05Z'),
  ref: state === 'handed' ? 'n-1' : null,
  refusal,
})

/** Each line of 交给通知的事件 without its time, which is relative to now. */
const noticeLines = () =>
  [...(screen.queryByLabelText('交给通知的每个事件')?.querySelectorAll('li') ?? [])].map(line =>
    (line.textContent ?? '').slice((line.firstElementChild?.textContent ?? '').length),
  )

it('N1 only the events not surely handed to notification are listed after the facts, each saying why', async () => {
  const notices = [
    notice('started', 'handed'),
    notice('succeeded', 'pending'),
    notice('failed', 'unknown'),
    notice('due', 'refused', '没有这个来源'),
    notice('blocked', 'refused'),
  ]
  const { fake } = await jumped({ ...JOB, notices })
  await answer(await fake.next('read-job'), { outcome: 'succeeded', body: { ...JOB, notices } })
  expect(noticeLines()).toEqual([
    ' 成功 · 还没交给通知',
    ' 失败 · 不知道通知收到没有',
    ' 到点 · 通知没有接下：没有这个来源',
    ' 受阻 · 通知没有接下',
  ])
})

it('N2 no notices, all handed, or a server that sends none: the group is not drawn', async () => {
  const { notices: _none, ...old } = JOB
  const handed = { ...JOB, notices: [notice('started', 'handed'), notice('succeeded', 'handed')] }
  for (const body of [JOB, handed, old]) {
    const { fake } = await jumped(body)
    await answer(await fake.next('read-job'), { outcome: 'succeeded', body })
    expect(screen.getByLabelText('运行详情').textContent).toContain('要做的事')
    expect(screen.queryByText('交给通知的事件')).toBeNull()
    cleanup()
  }
})
