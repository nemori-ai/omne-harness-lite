// @vitest-environment happy-dom
import type { ComputerWayOff } from '@omne-harness/computer-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import type { ComputerClient } from '../src/model/client.ts'
import { wordsOf } from '../src/model/ways-off.ts'
import { WaysOff } from '../src/view/ways-off.tsx'
import { stubAnimation } from './fixtures/dom-stubs.ts'

beforeAll(stubAnimation)
afterEach(cleanup)
const tenant = 'mine' as unknown as TenantId
const PICK = { way: 'native pick', app: { key: 'k1', name: 'Numbers' } }
const text = () => document.body.textContent

function shown(ways: ComputerWayOff[], opens: () => Promise<unknown>) {
  const asked: unknown[] = []
  const client = {
    'list-ways-off': async () => ({ outcome: 'succeeded', body: { ways } }),
    'reopen-way': async (body: unknown) => (asked.push(body), opens()),
  } as unknown as ComputerClient
  render(<WaysOff client={client} tenant={tenant} disabled={false} />)
  return asked
}

it('lists what is off in words and where, and takes one up again', async () => {
  const ways: ComputerWayOff[] = [PICK, { way: 'page click' }]
  const asked = shown(ways, async () => (ways.shift(), { outcome: 'succeeded', body: {} }))
  fireEvent.click(await screen.findByRole('button', { name: '重新启用：在普通界面里选菜单项' }))
  await waitFor(() => expect(text()).not.toContain('Numbers'))
  fireEvent.click(await screen.findByRole('button', { name: '重新启用：在网页内容里点按' }))
  await waitFor(() => expect(text()).toBe(''))
  expect(asked).toEqual([
    { tenant, way: 'native pick', app: 'k1' },
    { tenant, way: 'page click' },
  ])
})

it('says so when nobody knows whether it was taken up again, and keeps it on the list', async () => {
  shown([PICK], () => Promise.reject(new Error('dropped')))
  fireEvent.click(await screen.findByRole('button', { name: /重新启用/u }))
  await waitFor(() => expect(text()).toContain('不知道成没成'))
  expect(text()).toContain('Numbers')
})

it('says nothing where none is off', async () => {
  shown([], async () => ({}))
  await new Promise(setImmediate)
  expect(text()).toBe('')
})

it.each([
  ['native file', '把文件交给开着的应用'],
  ['picture drag', '按画面上的位置拖动'],
  ['other scroll', '在界面里滚动'],
  ['native fly', 'native fly'],
])('calls %s by words a person has', (way, words) => {
  expect(wordsOf({ way })).toBe(words)
})
