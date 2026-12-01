// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { readTenantText } from '@omne-harness/public-contract'
import { useSyncExternalStore, type ReactNode } from 'react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { PreferencesDriver } from '../src/model/preferences-driver.ts'
import { TEXTS } from '../src/model/preferences-machine.ts'
import { CeilingSection } from '../src/view/ceiling-section.tsx'
import type { ObjectPicker } from '../src/view/pane.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { TIERED, strategyBody } from './fixtures/preferences.ts'

const TENANT_TEXT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const tenant = readTenantText(TENANT_TEXT)!
const agent = (ref: string) => ({ tenant, recipient: { kind: 'agent', ref } })
const HOUR = { windowMs: 3_600_000, max: 4 }
const ok = (ceiling: { windowMs: number; max: number } | null) => ({
  outcome: 'succeeded',
  body: strategyBody(TIERED, { ceiling }),
})
type Fake = ReturnType<typeof createFakeClient>

beforeAll(stubAnimation)
afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

const picks: ObjectPicker = (_source, subject) =>
  subject.picked === null ? (
    <span>
      <button type="button" onClick={() => subject.pick('s-1')}>
        挑 s-1
      </button>
      <button type="button" onClick={() => subject.pick('s-2')}>
        挑 s-2
      </button>
    </span>
  ) : (
    `会话「${subject.picked}」`
  )
const noPicker: ObjectPicker = (_source, _subject, none) => none()

function Shown({ driver, picker }: { driver: PreferencesDriver; picker: ObjectPicker }): ReactNode {
  const state = useSyncExternalStore(driver.subscribe, driver.getState)
  return <CeilingSection driver={driver} state={state} tenant={TENANT_TEXT} picker={picker} />
}

function shown(picker: ObjectPicker = picks, fake: Fake = createFakeClient()) {
  const driver = new PreferencesDriver({ client: fake.client, tenant })
  render(<Shown driver={driver} picker={picker} />)
  return fake
}

async function picked(ceiling: typeof HOUR | null, ref = 's-1'): Promise<Fake> {
  const fake = shown()
  fireEvent.click(screen.getByRole('button', { name: `挑 ${ref}` }))
  const call = await fake.next('read-strategy')
  expect(call.body).toEqual(agent(ref))
  call.answer(ok(ceiling))
  await settle()
  return fake
}

const section = () =>
  document.querySelector<HTMLElement>('[data-omne-part="notification.preferences.ceiling"]')
/** The ceiling as the form shows it: the switch, then the two fields while it is on. */
const now = () =>
  toggle().getAttribute('aria-checked') === 'true'
    ? `每 ${field('notification-ceiling-window').value} 分钟至多叫醒 ${field('notification-ceiling-max').value} 次`
    : '没有上界'
const form = () => section()!.querySelector('fieldset')!
const alerts = () =>
  within(section()!)
    .queryAllByRole('alert')
    .map(node => node.textContent)
const toggle = () => screen.getByRole('switch', { name: '限制叫醒次数' })
const field = (id: string) => document.getElementById(id) as HTMLInputElement
function type(id: string, text: string): void {
  fireEvent.change(field(id), { target: { value: text } })
  fireEvent.blur(field(id))
}
async function sent(fake: Fake, ceiling: typeof HOUR | null, ref = 's-1') {
  const call = await fake.next('set-wake-ceiling')
  expect(call.body).toEqual({ ...agent(ref), ceiling })
  return call
}

describe('the wake ceiling of an entrusted agent', () => {
  it('is not drawn without a session interface', () => {
    shown(noPicker)
    expect(section()).toBeNull()
  })

  it('picking an agent reads its strategy and shows its ceiling, or that it has none', async () => {
    await picked(HOUR)
    expect([
      section()!.querySelector('.notification-ceiling-name')?.textContent,
      now(),
      toggle().getAttribute('aria-checked'),
      field('notification-ceiling-window').value,
      field('notification-ceiling-max').value,
    ]).toEqual(['会话「s-1」', '每 60 分钟至多叫醒 4 次', 'true', '60', '4'])
    cleanup()
    await picked(null)
    expect([now(), toggle().getAttribute('aria-checked')]).toEqual(['没有上界', 'false'])
  })

  it('turning on, changing both fields and turning off each send the whole ceiling', async () => {
    const fake = await picked(null)
    fireEvent.click(toggle())
    const on = await sent(fake, HOUR)
    await settle()
    expect([form().getAttribute('aria-busy'), form().disabled, now()]).toEqual([
      'true',
      true,
      '每 60 分钟至多叫醒 4 次',
    ])
    on.answer(ok({ windowMs: 3_600_000, max: 3 }))
    await settle()
    expect([form().getAttribute('aria-busy'), form().disabled, now()]).toEqual([
      'false',
      false,
      '每 60 分钟至多叫醒 3 次',
    ])
    type('notification-ceiling-window', '90')
    ;(await sent(fake, { windowMs: 5_400_000, max: 3 })).answer(ok({ windowMs: 5_400_000, max: 3 }))
    await settle()
    type('notification-ceiling-max', '0')
    type('notification-ceiling-max', '2')
    ;(await sent(fake, { windowMs: 5_400_000, max: 2 })).answer(ok({ windowMs: 5_400_000, max: 2 }))
    await settle()
    expect(now()).toBe('每 90 分钟至多叫醒 2 次')
    fireEvent.click(toggle())
    ;(await sent(fake, null)).answer(ok(null))
    await settle()
    expect([
      now(),
      alerts(),
      fake.calls.filter(c => c.operation === 'set-wake-ceiling').length,
    ]).toEqual(['没有上界', [], 4])
  })

  it('a field of the wrong shape is not sent and says so', async () => {
    const fake = await picked(HOUR)
    type('notification-ceiling-window', '0')
    await settle()
    expect([
      field('notification-ceiling-window').getAttribute('aria-invalid'),
      section()!.querySelector('.omne-field-hint, [id$="-hint"]')?.textContent,
      fake.calls.filter(c => c.operation === 'set-wake-ceiling'),
    ]).toEqual(['true', '要写一个大于 0 的整数', []])
  })

  it.each([
    [
      { outcome: 'invalid', body: { reason: 'bound-shorter', why: 'daily' } },
      ['这个 agent 的「daily」最多等的时间比这里的时段短，先改它的提醒方式或把时段放短'],
    ],
    [{ outcome: 'denied' }, [TEXTS.denied]],
  ])('a failed write says why in the section and the value goes back', async (answer, said) => {
    const fake = await picked(HOUR)
    type('notification-ceiling-window', '120')
    ;(await sent(fake, { windowMs: 7_200_000, max: 4 })).answer(answer)
    await settle()
    expect([alerts(), now(), field('notification-ceiling-window').value]).toEqual([
      said,
      '每 60 分钟至多叫醒 4 次',
      '60',
    ])
  })

  it('an unknown result says so, shows the old value and reads the agent again', async () => {
    const fake = await picked(HOUR)
    fireEvent.click(toggle())
    ;(await sent(fake, null)).answer({ outcome: 'unknown' })
    await settle()
    const again = await fake.next('read-strategy')
    expect([again.body, now(), section()!.querySelector('[role="status"]')?.textContent]).toEqual([
      agent('s-1'),
      '每 60 分钟至多叫醒 4 次',
      TEXTS.unknown,
    ])
  })

  it('after picking another agent, a late answer for the first changes nothing on screen', async () => {
    const fake = await picked(HOUR)
    fireEvent.click(toggle())
    const late = await sent(fake, null)
    fireEvent.click(screen.getByRole('button', { name: '挑 s-2' }))
    ;(await fake.next('read-strategy')).answer(ok({ windowMs: 600_000, max: 1 }))
    await settle()
    late.answer(ok(null))
    await settle()
    expect([section()!.querySelector('.notification-ceiling-name')?.textContent, now()]).toEqual([
      '会话「s-2」',
      '每 10 分钟至多叫醒 1 次',
    ])
  })

  it('a server without these operations: the section says it cannot read, and retries', async () => {
    const fake = createFakeClient()
    const client = { ...fake.client } as Record<string, unknown>
    delete client['read-strategy']
    delete client['set-wake-ceiling']
    shown(picks, { ...fake, client: client as never })
    fireEvent.click(screen.getByRole('button', { name: '挑 s-1' }))
    await settle()
    expect(within(section()!).getByText(/读不出/u)).toBeTruthy()
    fireEvent.click(within(section()!).getByRole('button', { name: '重试' }))
    await settle()
    expect(within(section()!).getByText(/读不出/u)).toBeTruthy()
  })
})
