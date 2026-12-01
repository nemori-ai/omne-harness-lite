// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { readTenantText } from '@omne-harness/public-contract'
import { useSyncExternalStore, type ReactNode } from 'react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { PreferencesDriver } from '../src/model/preferences-driver.ts'
import { TEXTS } from '../src/model/preferences-machine.ts'
import { DestinationsPane } from '../src/view/destinations-pane.tsx'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import { AT, CHANNELS, destination } from './fixtures/preferences.ts'

const TENANT_TEXT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const tenant = readTenantText(TENANT_TEXT)!
const target = { tenant, recipient: { kind: 'person' } }
const ok = (body: unknown) => ({ outcome: 'succeeded', body })

beforeAll(stubAnimation)
afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

function Shown({ driver }: { driver: PreferencesDriver }): ReactNode {
  const state = useSyncExternalStore(driver.subscribe, driver.getState)
  return <DestinationsPane driver={driver} state={state} tenant={TENANT_TEXT} picker={() => null} />
}

async function shown(destinations: unknown[], channels: unknown[] = CHANNELS) {
  const fake = createFakeClient()
  const driver = new PreferencesDriver({ client: fake.client, tenant })
  driver.open()
  ;(await fake.next('list-destinations')).answer(ok({ destinations }))
  ;(await fake.next('list-channels')).answer(ok({ channels }))
  render(<Shown driver={driver} />)
  await settle()
  return fake
}

const NAMED = '邮件 a@example.com'
const levelOf = (name: string) =>
  within(screen.getByRole('group', { name }))
    .getAllByRole('button')
    .find(button => button.getAttribute('aria-pressed') === 'true')?.textContent
const choose = (name: string, word: string) =>
  fireEvent.click(within(screen.getByRole('group', { name })).getByRole('button', { name: word }))
const alerts = () => screen.queryAllByRole('alert').map(node => node.textContent)
const rows = () =>
  document.querySelectorAll('[data-omne-part="notification.preferences.destinations.row"]')

describe('the pane of destinations', () => {
  it('lists each destination with its channel, address, lowest level and whether it is on', async () => {
    await shown([
      destination('d1'),
      destination('d2', { channel: 'pager', address: '9', builtin: true }),
    ])
    expect(
      [...rows()].map(row =>
        [
          ...row.querySelectorAll(
            '.notification-destinations-name, .notification-destinations-quiet',
          ),
        ].map(node => node.textContent),
      ),
    ).toEqual([
      ['邮件', 'a@example.com'],
      ['pager', '9'],
    ])
    expect(levelOf(`${NAMED}的最低强度`)).toBe('强')
    expect(screen.getByRole('switch', { name: `启用${NAMED}` }).getAttribute('aria-checked')).toBe(
      'true',
    )
    expect(screen.getByRole('button', { name: `删掉${NAMED}` })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '删掉pager 9' })).toBeNull()
  })

  it('a blocked destination says since when', async () => {
    await shown([destination('d1', { blockedSince: AT })])
    expect(rows()[0]?.textContent).toContain('起送不到这里，看看地址还能不能用。')
  })

  it('changing the lowest level sends it and waits on the control', async () => {
    const fake = await shown([destination('d1')])
    choose(`${NAMED}的最低强度`, '弱')
    await settle()
    expect(levelOf(`${NAMED}的最低强度`)).toBe('弱')
    expect(
      screen
        .getByRole('group', { name: `${NAMED}的最低强度` })
        .parentElement?.getAttribute('aria-busy'),
    ).toBe('true')
    const call = await fake.next('change-destination')
    expect(call.body).toEqual({ ...target, id: 'd1', minLevel: 'weak' })
    call.answer(ok(destination('d1', { minLevel: 'weak' })))
    await settle()
    expect(levelOf(`${NAMED}的最低强度`)).toBe('弱')
    expect(alerts()).toEqual([])
  })

  it('when changing the lowest level fails, the row says why and the level goes back', async () => {
    const fake = await shown([destination('d1')])
    choose(`${NAMED}的最低强度`, '弱')
    ;(await fake.next('change-destination')).answer({ outcome: 'not-found' })
    await settle()
    expect(levelOf(`${NAMED}的最低强度`)).toBe('强')
    expect(alerts()).toEqual([TEXTS['not-found']])
  })

  it('turning a destination off sends it; when it fails the switch goes back', async () => {
    const fake = await shown([destination('d1')])
    fireEvent.click(screen.getByRole('switch', { name: `启用${NAMED}` }))
    await settle()
    expect(screen.getByRole('switch', { name: `启用${NAMED}` }).getAttribute('aria-checked')).toBe(
      'false',
    )
    const call = await fake.next('change-destination')
    expect(call.body).toEqual({ ...target, id: 'd1', enabled: false })
    call.answer({ outcome: 'denied' })
    await settle()
    expect(screen.getByRole('switch', { name: `启用${NAMED}` }).getAttribute('aria-checked')).toBe(
      'true',
    )
    expect(alerts()).toEqual([TEXTS.denied])
  })

  it('removing a destination asks first, then removes it', async () => {
    const fake = await shown([destination('d1')])
    fireEvent.click(screen.getByRole('button', { name: `删掉${NAMED}` }))
    expect(fake.calls.filter(call => call.operation === 'remove-destination')).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: '删掉' }))
    const call = await fake.next('remove-destination')
    expect(call.body).toEqual({ ...target, id: 'd1' })
    call.answer(ok({}))
    await settle()
    expect(rows()).toHaveLength(0)
    expect(screen.queryByText('还没有去处')).toBeNull()
  })

  it('when removing fails, the row comes back and says why', async () => {
    const fake = await shown([destination('d1')])
    fireEvent.click(screen.getByRole('button', { name: `删掉${NAMED}` }))
    fireEvent.click(screen.getByRole('button', { name: '删掉' }))
    ;(await fake.next('remove-destination')).answer({ outcome: 'not-writable' })
    await settle()
    expect(rows()).toHaveLength(1)
    expect(alerts()).toEqual([TEXTS['not-writable']])
  })

  it('adds a destination with the channel, address and lowest level, and says the channel leaves the system', async () => {
    const fake = await shown([])
    expect(screen.getByText('会把内容送出这套系统')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('地址'), { target: { value: 'b@example.com' } })
    choose('新去处的最低强度', '弱')
    fireEvent.click(screen.getByRole('button', { name: '加上' }))
    const call = await fake.next('add-destination')
    expect(call.body).toEqual({
      ...target,
      channel: 'mail',
      address: 'b@example.com',
      minLevel: 'weak',
    })
    call.answer(ok(destination('d9', { address: 'b@example.com', minLevel: 'weak' })))
    await settle()
    expect(rows()).toHaveLength(1)
    expect(alerts()).toEqual([])
  })

  it('when adding fails, the form says why', async () => {
    const fake = await shown([])
    fireEvent.change(screen.getByLabelText('地址'), { target: { value: 'nope' } })
    fireEvent.click(screen.getByRole('button', { name: '加上' }))
    ;(await fake.next('add-destination')).answer({
      outcome: 'invalid',
      body: { reason: 'address' },
    })
    await settle()
    expect(rows()).toHaveLength(0)
    expect(alerts()).toEqual([TEXTS.address])
  })

  it('with no channel to add with there is no form and no section for it', async () => {
    await shown([], [])
    expect(screen.queryByRole('form', { name: '加一个去处' })).toBeNull()
    expect(screen.queryByText('加一个去处')).toBeNull()
    expect(screen.queryByText('现在没有可加的渠道')).toBeNull()
  })
})
