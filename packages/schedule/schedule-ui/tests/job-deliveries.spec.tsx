// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { readTenantText } from '@omne-harness/public-contract'
import { scheduleProtocol, type ScheduleProtocol } from '@omne-harness/schedule-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import { parseInstant, type Instant } from '@omne-harness/utc-instant'
import { JobDetailView } from '../src/view/job-detail.tsx'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { stubInView } from './fixtures/in-view.ts'

type Client = ClientOf<ScheduleProtocol>
const OPERATIONS = Object.keys(scheduleProtocol.operations)
const TENANT = readTenantText(
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}',
)!

function instant(text: string): Instant {
  const parsed = parseInstant(text)
  if (!parsed.ok) throw new Error(text)
  return parsed.value
}

const AT = instant('2026-11-30T09:10:00Z')
const JOB = {
  job: 'job_1',
  state: 'concluded',
  outcome: 'succeeded',
  stop: 'none',
  origin: 'due',
  acceptedAt: AT,
  startedAt: AT,
  endedAt: AT,
  schedule: 'sch_monthly',
  slot: AT,
  local: '2026-11-30T17:00:00',
  calendar: null,
  version: null,
  revision: 2,
  work: { kind: 'null' },
  reason: null,
  where: null,
  events: [],
  notices: [],
}
const ARCHIVE = 'drb_1:reports.save:2026-11.md'

function delivery(item: string, state: string, target: string | null, refusal: string | null) {
  return {
    item,
    state,
    at: AT,
    operationKey: `${item}:job_1`,
    target,
    result: { ref: 'job_1', seriesId: null, scheduledAt: null },
    ref: state === 'handed' ? `${item}-ref` : null,
    refusal,
  }
}

beforeAll(stubAnimation)
beforeEach(() => void stubInView())
afterEach(cleanup)

/** The Job detail read with `deliveries`, the master session titled 月报的主会话; each fact row as term and text. */
async function shown(deliveries: readonly object[] | undefined): Promise<string[][]> {
  const fake = createFakeClient<Client>(OPERATIONS)
  const source = {
    read: (_tenant: unknown, sessions: readonly string[]) =>
      Promise.resolve(new Map(sessions.map(session => [session, '月报的主会话']))),
  }
  render(
    <JobDetailView
      client={fake.client}
      tenant={TENANT}
      opened={{ job: 'job_1', local: undefined }}
      backLabel="回到日程"
      onBack={() => undefined}
      round={0}
      titles={{ get: () => source, subscribe: () => () => undefined }}
    />,
  )
  const read = await fake.next('read-job')
  const body = deliveries === undefined ? JOB : { ...JOB, deliveries }
  await act(async () => {
    read.answer({ outcome: 'succeeded', body })
    await new Promise(resolve => setTimeout(resolve, 0))
  })
  return [...screen.getByLabelText('运行详情').querySelectorAll('.fact-list-row')].map(row => [
    row.querySelector('dt')?.textContent ?? '',
    row.querySelector('dd')?.textContent ?? '',
  ])
}

it('DV1 publication, return and archive all done: one row each, its destination and nothing more', async () => {
  const rows = await shown([
    delivery('archive', 'handed', ARCHIVE, null),
    delivery('return', 'handed', 'ses_master', null),
    delivery('publication', 'handed', null, null),
  ])
  expect(rows).toEqual([
    ['发布', '已发布'],
    ['回传', '已回传给会话「月报的主会话」'],
    ['归档', `已归档到 ${ARCHIVE}`],
  ])
  expect(screen.getByText(ARCHIVE).tagName).toBe('CODE')
})

it('DV2 published but the archive refused: the archive says so with its reason; no return was asked for, so none is listed', async () => {
  const rows = await shown([
    delivery('publication', 'handed', null, null),
    delivery('archive', 'refused', ARCHIVE, '作者是 agent，到点归档没有可判的那次动作'),
  ])
  expect(rows).toEqual([
    ['发布', '已发布'],
    ['归档', `归档到 ${ARCHIVE}，被拒：作者是 agent，到点归档没有可判的那次动作`],
  ])
})

it('DV3 a return not known yet says so and that it is asked again; one not handed yet and a refusal without reason say so', async () => {
  const rows = await shown([
    delivery('return', 'unknown', 'ses_master', null),
    delivery('publication', 'pending', null, null),
    delivery('archive', 'refused', ARCHIVE, null),
  ])
  expect(rows).toEqual([
    ['发布', '还没发布'],
    ['回传', '回传给会话「月报的主会话」，还不知道成没成，会再查'],
    ['归档', `归档到 ${ARCHIVE}，被拒`],
  ])
})

it('DV4 no deliveries, or a server that sends none: no row for any of them', async () => {
  for (const deliveries of [[], undefined]) {
    expect(await shown(deliveries)).toEqual([])
    cleanup()
  }
})
