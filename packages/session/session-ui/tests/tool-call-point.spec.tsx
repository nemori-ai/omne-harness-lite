// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { SESSION_TOOL_CALL, sessionToolCall } from '../src/cordis.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import {
  listed,
  listPage,
  messageEntry,
  page,
  plainEntry,
  toolCallBlock,
} from './fixtures/frames.ts'
import { mountModule } from './fixtures/shell.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

// Tool's reference of the Web call: the session bound it, and its result marker names the action.
const WEB = '["tool-invocation",2,"call-web","admit-web"]'
const visibility = { toHuman: true, toModel: true }
const ENTRIES = [
  messageEntry('1', '1', 'assistant', [
    toolCallBlock('c_web', 'Web', { query: 'omne' }),
    toolCallBlock('c_files', 'Files', { path: 'notes.md' }),
  ]),
  plainEntry('2', '2', 'call.bound', {
    kind: 'call.bound',
    registration: {
      kind: 'associated',
      binding: { producer: { kind: 'tool', call: WEB }, action: 'act_web' },
      purpose: 'action',
    },
  }),
  messageEntry('3', '3', 'tool', [
    { kind: 'tool_result', id: 'act_web/result', visibility, callId: 'c_web' },
    { kind: 'text', id: 'rt_web', visibility, text: '三条结果' },
  ]),
]

async function opened(
  contribute: (shell: Awaited<ReturnType<typeof mountModule>>['shell']) => void,
) {
  const fake = createFakeClient()
  const mounted = await mountModule(fake.client, TENANT)
  ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
  await settle()
  contribute(mounted.shell)
  fireEvent.click(screen.getByRole('button', { name: '甲' }))
  await settle()
  ;(await fake.next('read-history')).answer({ outcome: 'succeeded', body: page(ENTRIES, '3') })
  await settle()
  return mounted
}

const lines = () =>
  [...document.querySelectorAll('.omne-process-name')].map(name => name.textContent)

it('点的名字是 session.tool-call，每个工具名一项', () => {
  expect(SESSION_TOOL_CALL).toBe('session.tool-call')
  expect(sessionToolCall.name).toBe(SESSION_TOOL_CALL)
  expect(sessionToolCall.contract).toMatchObject({ arity: 'keyed-one' })
})

it('它的键是服务端 tool.tools 上的工具名；读不到时说读不到，不说没有', () => {
  const server = (keys: readonly string[] | undefined) => ({
    keys: (point: string) => (point === 'tool.tools' ? keys : []),
  })
  expect(sessionToolCall.keysFrom).toBe('tool.tools')
  expect(sessionToolCall.keys(server(['Files', 'Web']))).toEqual({
    kind: 'told',
    keys: ['Files', 'Web'],
  })
  expect(sessionToolCall.keys(server(undefined))).toEqual({ kind: 'unavailable' })
  expect(sessionToolCall.keys(undefined)).toEqual({ kind: 'unavailable' })
})

it('没有画法时每次调用都是转写自己的那一行', async () => {
  await opened(() => {})
  expect(lines()).toEqual(['Web', 'Files'])
})

it('给一个工具放了画法，只有它的调用变：收到会话、调用的标识、名字、参数、状态与结果的文字', async () => {
  const seen: unknown[] = []
  await opened(
    shell =>
      void sessionToolCall.put(shell, 'Web', ({ scope, subject }) => {
        seen.push({ scope, subject })
        return <section data-testid="web-card">搜索 {String(subject.result)}</section>
      }),
  )
  expect(screen.getByTestId('web-card').textContent).toBe('搜索 三条结果')
  expect(lines()).toEqual(['Files'])
  expect(seen.at(-1)).toEqual({
    scope: TENANT,
    subject: {
      session: 'ses_a',
      call: WEB,
      name: 'Web',
      arguments: { query: 'omne' },
      state: 'completed',
      result: '三条结果',
    },
  })
})

it('画法可以包着转写自己的那一行画', async () => {
  await opened(
    shell =>
      void sessionToolCall.put(shell, 'Files', ({ generic }) => (
        <div data-testid="framed">{generic()}</div>
      )),
  )
  expect(screen.getByTestId('framed').querySelector('.omne-process-name')?.textContent).toBe(
    'Files',
  )
  expect(lines()).toEqual(['Web', 'Files'])
})

it('画法抛出时这一次调用落回转写自己的那一行', async () => {
  await opened(
    shell =>
      void sessionToolCall.put(shell, 'Web', () => {
        throw new Error('this card is broken')
      }),
  )
  expect(lines()).toEqual(['Web', 'Files'])
})

it('这一轮结束了还没有结果的调用，画法收到的状态是没有结果，结果是空', async () => {
  const seen: unknown[] = []
  await opened(
    shell =>
      void sessionToolCall.put(shell, 'Files', ({ subject }) => {
        seen.push([subject.state, subject.result])
        return null
      }),
  )
  expect(seen.at(-1)).toEqual(['no-result', null])
})

// As a tool of a plugin answers through Tools execute: its own block, then the status block of Tools.
const DICE_TEXT = 'done dice__roll\n{"faces":[2,5,6]}'
const UNNAMED = 'a block that names no id'

it('经 Tools execute 转发的非常驻工具调用，命中目标工具名在 session.tool-call 上的画法，交出解包后的参数与目标自己的结果', async () => {
  const seen: unknown[] = []
  const fake = createFakeClient()
  const mounted = await mountModule(fake.client, TENANT)
  ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
  await settle()
  sessionToolCall.put(mounted.shell, 'dice__roll', ({ subject }) => {
    seen.push(subject)
    return <div data-testid="dice-card">🎲 {String(subject.result)}</div>
  })
  fireEvent.click(screen.getByRole('button', { name: '甲' }))
  await settle()
  const entries = [
    messageEntry('1', '1', 'assistant', [
      toolCallBlock('c_dice', 'Tools', {
        command: 'execute',
        params: { name: 'dice__roll', command: null, arguments: { count: 3 } },
      }),
      toolCallBlock('c_sub', 'Tools', {
        command: 'execute',
        params: { name: 'dice__roll', command: 'roll', arguments: { count: 2 } },
      }),
      toolCallBlock('c_search', 'Tools', {
        command: 'search',
        params: { query: 'dice' },
      }),
      toolCallBlock('c_other', 'OtherTool', {
        command: 'execute',
        params: { name: 'dice__roll', command: null, arguments: { count: 9 } },
      }),
    ]),
    messageEntry('2', '2', 'tool', [
      { kind: 'tool_result', id: 'act_dice/result', visibility, callId: 'c_dice' },
      { kind: 'text', id: 'plugin.result', visibility, text: DICE_TEXT },
      { kind: 'text', visibility, text: UNNAMED },
      { kind: 'text', id: 'Tools.status', visibility, text: 'reference: tr1.WzEsIl0' },
    ]),
  ]
  ;(await fake.next('read-history')).answer({ outcome: 'succeeded', body: page(entries, '2') })
  await settle()
  expect(screen.getAllByTestId('dice-card')[0]?.textContent).toBe(`🎲 ${DICE_TEXT}\n${UNNAMED}`)
  expect(lines()).toEqual(['Tools', 'OtherTool'])
  expect(seen).toEqual([
    {
      session: 'ses_a',
      call: null,
      name: 'dice__roll',
      arguments: { count: 3 },
      state: 'completed',
      result: `${DICE_TEXT}\n${UNNAMED}`,
    },
    {
      session: 'ses_a',
      call: null,
      name: 'dice__roll',
      arguments: { command: 'roll', params: { count: 2 } },
      state: 'no-result',
      result: null,
    },
  ])
})
