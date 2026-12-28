// @vitest-environment happy-dom
import type { ItemPutter } from '@omne-harness/shell-contract'
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { SESSION_TOOL_CALL, type SessionToolCallSubject } from '../src/cordis.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import {
  listed,
  listPage,
  messageEntry,
  page,
  plainEntry,
  toolCallBlock,
  userEntry,
} from './fixtures/frames.ts'
import { mountModule } from './fixtures/shell.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

const BOTH = { toHuman: true, toModel: true }
const refer = (action: string) => `ref_${action}`
const bound = (entry: string, action: string) =>
  plainEntry(entry, entry, 'call.bound', {
    kind: 'call.bound',
    consumption: `con_${action}`,
    registration: {
      kind: 'associated',
      binding: { producer: { kind: 'tool', call: refer(action) }, action },
      purpose: 'action',
    },
    association: null,
  })
const placed = (entry: string, action: string, call: string) =>
  messageEntry(entry, entry, 'tool', [
    { kind: 'tool_result', id: `${action}/result`, visibility: BOTH, callId: call },
    { kind: 'text', id: `${action}/placeholder`, visibility: BOTH, text: 'In the background.' },
  ])
const ENTRIES = [
  userEntry('1', '1', '分三路'),
  messageEntry('2', '2', 'assistant', [
    toolCallBlock('a', 'Agents', { name: '优惠券', apart: true }),
    toolCallBlock('b', 'Agents', { name: '查一下' }),
    toolCallBlock('c', 'Agents', { name: '运费', apart: true }),
  ]),
  bound('3', 'a'),
  bound('4', 'b'),
  bound('5', 'c'),
  placed('6', 'a', 'a'),
  placed('7', 'b', 'b'),
  placed('8', 'c', 'c'),
]
const running = (action: string) => ({
  id: action,
  producer: { kind: 'tool', call: refer(action) },
  label: { intent: null, tool: 'Agents', command: 'dispatch', preview: '' },
  source: 'launched',
  status: 'running',
  stop: null,
  lastLine: null,
})

type Drawing = Readonly<{ subject: SessionToolCallSubject; generic: () => React.ReactNode }>
const nameOf = ({ arguments: args }: SessionToolCallSubject) => (args as { name: string }).name

async function opened(item: object | null) {
  const fake = createFakeClient()
  Object.assign(fake.client, {
    'list-background-calls': async () => ({
      outcome: 'succeeded',
      body: { calls: ['a', 'b', 'c'].map(running) },
    }),
  })
  const { shell } = await mountModule(fake.client, TENANT)
  ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
  await settle()
  if (item !== null)
    (shell as ItemPutter).putItem({ point: SESSION_TOOL_CALL, key: 'Agents' }, item)
  fireEvent.click(screen.getByRole('button', { name: '甲' }))
  await settle()
  ;(await fake.next('read-history')).answer({ outcome: 'succeeded', body: page(ENTRIES, '8') })
  await settle()
}

const lines = () => document.querySelectorAll('.omne-process-name').length
const count = () => screen.queryByText(/^后台有/u)?.textContent ?? null
const isApart = ({ arguments: args }: SessionToolCallSubject) =>
  (args as { apart?: boolean }).apart === true
const block = ({ subject, generic }: Drawing) =>
  subject.gathered === null ? (
    generic()
  ) : (
    <ul data-testid="block">
      {subject.gathered.map(call => (
        <li key={call.call}>{nameOf(call)}</li>
      ))}
    </ul>
  )

it('calls whoever draws them takes together are one block, have no line of their own and are not counted once more', async () => {
  await opened({ render: block, gathers: isApart })
  expect(screen.getAllByTestId('block')).toHaveLength(1)
  expect(
    within(screen.getByTestId('block'))
      .getAllByRole('listitem')
      .map(each => each.textContent),
  ).toEqual(['优惠券', '运费'])
  expect(lines()).toBe(1)
  expect(count()).toBe('后台有 1 项在跑')
})

it('nobody takes them together: each has its line, and all are counted', async () => {
  await opened(null)
  expect(lines()).toBe(3)
  expect(count()).toBe('后台有 3 项在跑')
})

it('whoever draws them throws: each has its line again', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  await opened({
    gathers: isApart,
    render: ({ subject, generic }: Drawing) => {
      if (subject.gathered !== null) throw new Error('broken')
      return generic()
    },
  })
  expect(lines()).toBe(3)
})

it('whether they belong together cannot be told: they are calls like any other', async () => {
  await opened({
    render: block,
    gathers: () => {
      throw new Error('broken')
    },
  })
  expect(screen.queryByTestId('block')).toBeNull()
  expect(lines()).toBe(3)
})
