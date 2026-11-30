// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { NotificationStrategyBody } from '@omne-harness/notification-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { treeOf } from '../src/model/json-tree.ts'
import { TEXTS } from '../src/model/preferences-machine.ts'
import { InboxHub, InboxPage } from '../src/index.ts'
import type { Params } from '../src/model/strategy-form.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { page } from './fixtures/entries.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { AT, TIERED, strategyBody } from './fixtures/preferences.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const PERSON = { tenant: readTenantText(TENANT), recipient: { kind: 'person' } }
type Fake = ReturnType<typeof createFakeClient>

beforeAll(stubAnimation)
afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

const ok = (body: unknown) => ({ outcome: 'succeeded', body })
const chosenOf = (params: Params) => ({ kind: 'notification.tiered', params: treeOf(params) })
const chosen = (params: Params = TIERED, more: Partial<NotificationStrategyBody> = {}) =>
  strategyBody(params, { chosen: chosenOf(params), ...more })

async function opened(body: NotificationStrategyBody = chosen()): Promise<Fake> {
  const fake = createFakeClient()
  const hub = new InboxHub({ client: fake.client })
  render(<InboxPage hub={hub} tenant={TENANT} />)
  await settle()
  await act(async () => fake.observations[0]!.frame())
  ;(await fake.next('list-inbox')).answer(page([]))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '订阅与提醒' }))
  await settle()
  fireEvent.click(screen.getByRole('tab', { name: '提醒' }))
  ;(await fake.next('read-strategy')).answer(ok(body))
  await settle()
  return fake
}

const pane = () =>
  document.querySelector<HTMLElement>('[data-omne-part="notification.preferences.strategy"]')!
const form = () => pane().querySelector('fieldset')!
const pressed = (group: string) =>
  within(screen.getByRole('group', { name: group }))
    .getAllByRole('button')
    .filter(button => button.getAttribute('aria-pressed') === 'true')
    .map(button => button.textContent)
const alerts = () =>
  within(pane())
    .queryAllByRole('alert')
    .map(alert => alert.textContent)
const field = (id: string) => document.getElementById(id) as HTMLInputElement
function type(id: string, text: string): void {
  fireEvent.change(field(id), { target: { value: text } })
  fireEvent.blur(field(id))
}

async function sent(fake: Fake, params: Params | null) {
  const call = await fake.next('set-strategy')
  expect(call.body).toEqual({ ...PERSON, chosen: params === null ? null : chosenOf(params) })
  return call
}

const REFUSED = {
  outcome: 'invalid',
  body: { reason: 'not-usable', why: 'two batches have one name' },
}

describe('the pane of reminders', () => {
  it('strong notifications go to a batch, and the control waits on the write', async () => {
    const fake = await opened()
    expect(pressed('强通知怎样来')).toEqual(['立刻'])
    fireEvent.click(screen.getByRole('button', { name: '归到daily' }))
    await settle()
    const next: Params = { ...TIERED, strong: { kind: 'batch', batch: 'daily' } }
    const call = await sent(fake, next)
    expect(pressed('强通知怎样来')).toEqual(['归到daily'])
    expect([form().getAttribute('aria-busy'), form().disabled]).toEqual(['true', true])
    call.answer(ok(chosen(next)))
    await settle()
    expect([form().getAttribute('aria-busy'), form().disabled]).toEqual(['false', false])
    expect(pressed('强通知怎样来')).toEqual(['归到daily'])
    expect(alerts()).toEqual([])
  })

  it('a refusal with its reason stands at the top of the pane and the value goes back', async () => {
    const fake = await opened()
    fireEvent.click(screen.getByRole('button', { name: '归到daily' }))
    await settle()
    ;(await sent(fake, { ...TIERED, strong: { kind: 'batch', batch: 'daily' } })).answer(REFUSED)
    await settle()
    expect(alerts()).toEqual(['这样设不能用：two batches have one name'])
    expect(pressed('强通知怎样来')).toEqual(['立刻'])
  })

  it('a kind that is not usable now is said so', async () => {
    const fake = await opened()
    fireEvent.click(screen.getByRole('switch', { name: '忙时先压着' }))
    await settle()
    ;(await sent(fake, { ...TIERED, holdWhenBusy: true })).answer({
      outcome: 'invalid',
      body: { reason: 'unknown-kind', why: '' },
    })
    await settle()
    expect(alerts()).toEqual([TEXTS['unknown-kind']])
    expect(screen.getByRole('switch', { name: '忙时先压着' }).getAttribute('aria-checked')).toBe(
      'false',
    )
  })

  it('a batch is added, its schedule and bound changed, and removed', async () => {
    const fake = await opened()
    fireEvent.click(screen.getByRole('button', { name: '加一批' }))
    const added = {
      ...TIERED,
      batches: [
        ...TIERED.batches,
        { name: '批 2', schedule: { kind: 'every', minutes: 60 }, boundMs: 0 },
      ],
    } as Params
    ;(await sent(fake, added)).answer(ok(chosen(added)))
    await settle()
    expect(
      document.querySelectorAll('[data-omne-part="notification.preferences.strategy.batch"]'),
    ).toHaveLength(2)

    fireEvent.click(
      within(screen.getByRole('group', { name: 'daily的时刻表' })).getByRole('button', {
        name: '每周的时刻',
      }),
    )
    const weekly = {
      ...added,
      batches: [
        {
          name: 'daily',
          schedule: { kind: 'weekly', weekdays: [1, 2, 3, 4, 5], times: ['09:00'] },
          boundMs: 0,
        },
        added.batches[1]!,
      ],
    } as Params
    ;(await sent(fake, weekly)).answer(ok(chosen(weekly)))
    await settle()

    type('notification-strategy-batch-0-bound', '30')
    await settle()
    const bounded = {
      ...weekly,
      batches: [{ ...weekly.batches[0]!, boundMs: 1_800_000 }, weekly.batches[1]!],
    }
    ;(await sent(fake, bounded)).answer(ok(chosen(bounded)))
    await settle()

    fireEvent.click(screen.getByRole('button', { name: '删掉批 2' }))
    const removed = { ...bounded, batches: [bounded.batches[0]!] }
    ;(await sent(fake, removed)).answer(REFUSED)
    await settle()
    expect(alerts()).toEqual(['这样设不能用：two batches have one name'])
    expect(
      document.querySelectorAll('[data-omne-part="notification.preferences.strategy.batch"]'),
    ).toHaveLength(2)
  })

  it('a batch the strong notifications use is not removed, and the row says why', async () => {
    const using: Params = { ...TIERED, strong: { kind: 'batch', batch: 'daily' } }
    const fake = await opened(chosen(using))
    fireEvent.click(screen.getByRole('button', { name: '删掉daily' }))
    await settle()
    expect(alerts()).toEqual(['强通知或归批还在用这一批'])
    expect(fake.calls.filter(call => call.operation === 'set-strategy')).toEqual([])
  })

  it('a quiet span is added, its hours changed and removed', async () => {
    const fake = await opened()
    fireEvent.click(screen.getByRole('button', { name: '加一个安静时段' }))
    const span = {
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      from: '22:00',
      to: '08:00',
      breakthrough: { named: true, types: [] },
    }
    const added: Params = { ...TIERED, quiet: [span] }
    ;(await sent(fake, added)).answer(ok(chosen(added)))
    await settle()
    expect(
      within(screen.getByRole('group', { name: '安静时段 1的周几' }))
        .getAllByRole('checkbox')
        .map(box => box.parentElement?.textContent),
    ).toEqual(['周日', '周一', '周二', '周三', '周四', '周五', '周六'])

    type('notification-strategy-quiet-0-from', '23:30')
    const later: Params = { ...TIERED, quiet: [{ ...span, from: '23:30' }] }
    ;(await sent(fake, later)).answer(REFUSED)
    await settle()
    expect(alerts()).toEqual(['这样设不能用：two batches have one name'])
    expect(field('notification-strategy-quiet-0-from').value).toBe('22:00')

    fireEvent.click(screen.getByRole('button', { name: '删掉安静时段 1' }))
    ;(await sent(fake, TIERED)).answer(ok(chosen(TIERED)))
    await settle()
    expect(
      document.querySelectorAll('[data-omne-part="notification.preferences.strategy.quiet"]'),
    ).toHaveLength(0)
  })

  it('a time or a count in the wrong shape is not sent, and the field says so', async () => {
    const fake = await opened(
      chosen({
        ...TIERED,
        quiet: [
          { weekdays: [0], from: '22:00', to: '08:00', breakthrough: { named: true, types: [] } },
        ],
      }),
    )
    type('notification-strategy-quiet-0-to', '8点')
    type('notification-strategy-batch-0-every', '0')
    type('notification-strategy-debounce-seconds', '1.5')
    await settle()
    const wrong = [
      'notification-strategy-quiet-0-to',
      'notification-strategy-batch-0-every',
      'notification-strategy-debounce-seconds',
    ]
    expect(wrong.map(id => field(id).getAttribute('aria-invalid'))).toEqual([
      'true',
      'true',
      'true',
    ])
    expect(wrong.map(id => document.getElementById(`${id}-hint`)?.textContent)).toEqual([
      '要写 HH:MM 这样的时刻',
      '要写一个大于 0 的整数',
      '要写一个整数',
    ])
    expect(fake.calls.filter(call => call.operation === 'set-strategy')).toEqual([])
  })

  it('rate, remind and debounce are written in minutes and seconds', async () => {
    const fake = await opened()
    fireEvent.click(screen.getByRole('switch', { name: '限制提醒的次数' }))
    const rated: Params = { ...TIERED, rate: { windowMs: 3_600_000, max: 10 } }
    ;(await sent(fake, rated)).answer(ok(chosen(rated)))
    await settle()
    type('notification-strategy-rate-max', '3')
    const fewer: Params = { ...TIERED, rate: { windowMs: 3_600_000, max: 3 } }
    ;(await sent(fake, fewer)).answer(ok(chosen(fewer)))
    await settle()

    fireEvent.click(screen.getByRole('switch', { name: '没处理时再提醒一次' }))
    const reminded: Params = { ...fewer, remind: { afterMs: 1_800_000 } }
    ;(await sent(fake, reminded)).answer(ok(chosen(reminded)))
    await settle()
    fireEvent.change(field('notification-strategy-remind-after'), { target: { value: '45' } })
    fireEvent.keyDown(field('notification-strategy-remind-after'), { key: 'Enter' })
    const later: Params = { ...reminded, remind: { afterMs: 2_700_000 } }
    ;(await sent(fake, later)).answer(REFUSED)
    await settle()
    expect(field('notification-strategy-remind-after').value).toBe('30')

    type('notification-strategy-debounce-seconds', '20')
    const debounced: Params = { ...reminded, debounceMs: 20_000 }
    ;(await sent(fake, debounced)).answer(ok(chosen(debounced)))
    await settle()
    expect(field('notification-strategy-debounce-seconds').value).toBe('20')
    expect(alerts()).toEqual([])
  })

  it('focus is its own write and goes back when refused', async () => {
    const fake = await opened()
    const focus = () => screen.getByRole('switch', { name: '专注' })
    fireEvent.click(focus())
    await settle()
    const call = await fake.next('set-focus')
    expect(call.body).toEqual({ ...PERSON, on: true })
    expect([focus().getAttribute('aria-checked'), focus().getAttribute('aria-busy')]).toEqual([
      'true',
      'true',
    ])
    call.answer({ outcome: 'denied' })
    await settle()
    expect(focus().getAttribute('aria-checked')).toBe('false')
    expect(alerts()).toEqual([TEXTS.denied])

    fireEvent.click(focus())
    ;(await fake.next('set-focus')).answer(ok(chosen(TIERED, { focus: true })))
    await settle()
    expect([focus().getAttribute('aria-checked'), focus().getAttribute('aria-busy')]).toEqual([
      'true',
      'false',
    ])
  })

  it('going back to the default sends no choice, and is offered only while one is chosen', async () => {
    const fake = await opened()
    fireEvent.click(screen.getByRole('button', { name: '改回缺省' }))
    ;(await sent(fake, null)).answer(ok(strategyBody()))
    await settle()
    expect(screen.queryByRole('button', { name: '改回缺省' })).toBeNull()
  })

  it('another kind is read only, with the way back to the default', async () => {
    await opened(
      chosen(TIERED, {
        effective: { kind: 'demo.other', params: treeOf({}), revision: 2, since: AT },
      }),
    )
    expect(pane().querySelector('fieldset')?.textContent).toBe(
      '你选的是另一种策略：demo.other，这里不能改',
    )
    expect(screen.getByRole('button', { name: '改回缺省' })).toBeTruthy()
    expect(screen.queryByRole('group', { name: '强通知怎样来' })).toBeNull()
  })

  it('when the chosen strategy could not answer, a notice says the default reminds', async () => {
    await opened(
      strategyBody(TIERED, {
        failure: { kind: 'notification.tiered', reason: '时区读不到', at: AT },
      }),
    )
    expect(alerts()).toEqual(['你选的策略这一次答不出，照缺省提醒：时区读不到'])
  })

  it('assignments are listed and one can be removed', async () => {
    const assigned = { source: 'demo.things', type: 'done', scope: null, batch: 'daily' }
    const fake = await opened(chosen({ ...TIERED, assign: [assigned] }))
    fireEvent.click(screen.getByRole('button', { name: '删掉demo.things · done的归批' }))
    ;(await sent(fake, TIERED)).answer(ok(chosen(TIERED)))
    await settle()
    expect(screen.queryByRole('heading', { name: '归批' })).toBeNull()
  })
})
