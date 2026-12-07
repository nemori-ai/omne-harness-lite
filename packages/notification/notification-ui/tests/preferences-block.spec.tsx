// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { readTenantText } from '@omne-harness/public-contract'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { InboxHub, InboxPage } from '../src/index.ts'
import { page } from './fixtures/entries.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { createFakeClient } from './fixtures/fake-client.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
type Fake = ReturnType<typeof createFakeClient>

beforeAll(stubAnimation)
afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

async function shown() {
  const fake = createFakeClient()
  const hub = new InboxHub({ client: fake.client })
  render(<InboxPage hub={hub} tenant={TENANT} />)
  await settle()
  await act(async () => fake.observations[0]!.frame())
  const call = await fake.next('list-inbox')
  call.answer(page([]))
  await settle()
  return fake
}

const toggle = () => screen.getByRole('button', { name: '订阅与提醒' })
const taken = async (fake: Fake, operation: Parameters<Fake['next']>[0]) =>
  (await fake.next(operation)).body

describe('the block of subscriptions and reminders', () => {
  it('the button beside the filter opens it in place of the list, with three panes and one read for each', async () => {
    const fake = await shown()
    expect(toggle().getAttribute('aria-pressed')).toBe('false')
    expect(screen.queryByRole('region', { name: '订阅与提醒' })).toBeNull()

    fireEvent.click(toggle())
    await settle()

    expect(toggle().getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('region', { name: '订阅与提醒' })).toBeTruthy()
    expect(screen.queryByRole('group', { name: '显示哪些通知' })).toBeNull()
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['订阅', '提醒', '去处'])
    expect(screen.getByRole('tab', { name: '订阅' }).getAttribute('aria-selected')).toBe('true')
    const person = { tenant: readTenantText(TENANT), recipient: { kind: 'person' } }
    expect(await taken(fake, 'list-subscriptions')).toEqual(person)
    expect(await taken(fake, 'read-strategy')).toEqual(person)
    expect(await taken(fake, 'list-destinations')).toEqual(person)
    expect(await taken(fake, 'list-channels')).toEqual({ tenant: person.tenant })
  })

  it('P0 the button, the block, its tabs and its panes are parts', async () => {
    await shown()
    fireEvent.click(toggle())
    await settle()
    const on = (name: string) => document.querySelectorAll(`[data-omne-part="${name}"]`)
    expect(on('notification.page.preferences-toggle')[0]).toBe(toggle())
    expect(on('notification.preferences')).toHaveLength(1)
    expect(on('notification.preferences.tabs')).toHaveLength(1)
    expect(on('notification.preferences.tabs.tab')).toHaveLength(3)
    expect(on('notification.preferences.pane')).toHaveLength(3)
  })

  it('pressing the button again brings the list back', async () => {
    await shown()
    fireEvent.click(toggle())
    await settle()
    fireEvent.click(toggle())
    await settle()
    expect(screen.queryByRole('region', { name: '订阅与提醒' })).toBeNull()
    expect(screen.getByText('没有未了结的通知')).toBeTruthy()
  })
})
