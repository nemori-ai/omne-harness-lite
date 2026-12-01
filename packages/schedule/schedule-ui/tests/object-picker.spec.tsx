// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { scheduleProtocol, type ScheduleProtocol } from '@omne-harness/schedule-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import { readTenantText } from '@omne-harness/public-contract'
import type { RenderPointSink } from '@omne-harness/shell-contract'
import { serveProtocol } from '@omne-harness/shell-contract/testing'
import { createScheduleUiModule } from '../src/cordis.ts'
import { ScheduleObjectPicker, type ObjectPickerSubject } from '../src/view/object-picker.tsx'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { createFakeClient, type FakeClient } from './fixtures/fake-client.ts'
import { startShell } from './fixtures/reference-shell.ts'

type Client = ClientOf<ScheduleProtocol>
const OPERATIONS = Object.keys(scheduleProtocol.operations)
const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

beforeAll(stubAnimation)
afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

const card = (schedule: string, label: string | null) => ({
  schedule,
  label,
  control: 'active',
  standing: 'ready',
  author: { kind: 'human' },
  next: null,
  revision: 1,
})

function drawn(picked: string | null) {
  const fake: FakeClient<Client> = createFakeClient<Client>(OPERATIONS)
  const picks: string[] = []
  const subject: ObjectPickerSubject = {
    tenant: TENANT,
    type: 'schedule.job.succeeded',
    picked,
    pick: schedule => picks.push(schedule),
  }
  const { container } = render(<ScheduleObjectPicker client={fake.client} subject={subject} />)
  return { fake, picks, container }
}

async function answered(fake: FakeClient<Client>, answer: unknown) {
  const call = await fake.next('list-schedules')
  await act(async () => call.answer(answer))
  await settle()
  return call
}

const LISTED = {
  outcome: 'succeeded',
  body: { items: [card('sch_1', '月报'), card('sch_2', null)], next: null },
}

describe('the picker of the schedule whose notifications a person subscribes to', () => {
  it('lists the schedules of the tenant once it is opened, and hands back the one chosen', async () => {
    const { fake, picks } = drawn(null)
    await settle()
    expect(fake.calls).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: '挑一份安排' }))
    const call = await answered(fake, LISTED)
    expect(call.body).toEqual({
      tenant: readTenantText(TENANT),
      control: null,
      terminal: false,
      cursor: null,
      limit: 100,
    })
    expect(screen.getAllByRole('radio').map(row => row.textContent)).toEqual(['月报', 'sch_2'])
    fireEvent.click(screen.getByRole('radio', { name: '月报' }))
    await settle()
    expect(picks).toEqual(['sch_1'])
    expect(screen.queryByRole('radio')).toBeNull()
  })

  it('names the schedule picked, by its reference until the list answers and when the list lacks it', async () => {
    const known = drawn('sch_1')
    expect(known.container.textContent).toBe('sch_1')
    await answered(known.fake, LISTED)
    expect(known.container.textContent).toBe('月报')
    cleanup()
    const gone = drawn('sch_9')
    await answered(gone.fake, LISTED)
    expect(gone.container.textContent).toBe('sch_9')
    expect(gone.picks).toEqual([])
  })

  it('says the list cannot be read, never that there is none', async () => {
    const { fake } = drawn(null)
    fireEvent.click(screen.getByRole('button', { name: '挑一份安排' }))
    await answered(fake, { outcome: 'unavailable' })
    expect(screen.getByText('安排的清单读不出来。').textContent).toBe('安排的清单读不出来。')
    expect(screen.queryByText('还没有安排。')).toBeNull()
  })

  it('says there is no schedule yet when the list is empty', async () => {
    const { fake } = drawn(null)
    fireEvent.click(screen.getByRole('button', { name: '挑一份安排' }))
    await answered(fake, { outcome: 'succeeded', body: { items: [], next: null } })
    expect(screen.getByText('还没有安排。').textContent).toBe('还没有安排。')
    expect(screen.queryByRole('radio')).toBeNull()
  })
})

it('puts the picker under both schedule sources, when the assembly gives the point', async () => {
  const keys: string[] = []
  const objectPickers: RenderPointSink<ObjectPickerSubject> = {
    name: 'notification.object-picker',
    put: (_shell, key) => {
      keys.push(key)
      return () => undefined
    },
  }
  const { root } = await startShell()
  await serveProtocol(root, scheduleProtocol, createFakeClient<Client>(OPERATIONS).client)
  await root.plugin(createScheduleUiModule({ objectPickers }))
  expect(keys).toEqual(['schedule.jobs', 'schedule.reminders'])
})
