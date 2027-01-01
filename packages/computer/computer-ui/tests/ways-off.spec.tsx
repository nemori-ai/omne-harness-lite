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

type Listed = () => Promise<unknown>
function shown(ways: ComputerWayOff[], opens: Listed, lists?: Listed) {
  const asked: unknown[] = []
  const client = {
    'list-ways-off': lists ?? (async () => ({ outcome: 'succeeded', body: { ways } })),
    'reopen-way': async (body: unknown) => (asked.push(body), opens()),
  } as unknown as ComputerClient
  const at = (round: number) => (
    <WaysOff client={client} tenant={tenant} disabled={false} round={round} />
  )
  const { rerender } = render(at(0))
  return { asked, again: () => rerender(at(1)) }
}

it('lists what is off in words and where, and takes one up again', async () => {
  const ways: ComputerWayOff[] = [PICK, { way: 'page click' }]
  const { asked } = shown(ways, async () => (ways.shift(), { outcome: 'succeeded', body: {} }))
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

it('comes when the page around it reads anew, where it could not be read at first', async () => {
  const answers = [
    { outcome: 'basis-unavailable', body: {} },
    { outcome: 'succeeded', body: { ways: [PICK] } },
  ]
  const { again } = shown(
    [],
    async () => ({}),
    async () => answers.shift(),
  )
  await new Promise(setImmediate)
  expect(text()).toBe('')
  again()
  await waitFor(() => expect(text()).toContain('Numbers'))
})

it('says nothing where none is off', async () => {
  shown([], async () => ({}))
  await new Promise(setImmediate)
  expect(text()).toBe('')
})

it.each([
  ['native file', '把文件交给开着的应用'],
  ['native wake', '动手之前先叫醒应用'],
  ['picture drag', '按画面上的位置拖动'],
  ['other scroll', '在界面里滚动'],
  ['native fly', 'native fly'],
])('calls %s by words a person has', (way, words) => {
  expect(wordsOf({ way })).toBe(words)
})

it('says which control it is, where only that one is off', async () => {
  shown([{ ...PICK, way: 'native click · button · New Note' }], async () => ({}))
  await waitFor(() => expect(text()).toContain('在普通界面里点按：button › New Note'))
})
