// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import {
  RESULT_VIEW_BLOCK,
  SESSION_TOOL_CALL,
  sessionBlockRender,
  sessionToolCall,
  type PassedOnReader,
  type SessionToolCallSubject,
} from '../src/cordis.ts'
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
    {
      kind: 'tool_result',
      id: 'act_web/result',
      visibility,
      callId: 'c_web',
      brief: '3 处，在 2 个文件里',
    },
    { kind: 'text', id: 'rt_web', visibility, text: '三条结果' },
  ]),
]

/** The same entries, the result of Web with a view of it. */
const VIEWED = ENTRIES.map(entry =>
  entry === ENTRIES[2]
    ? messageEntry('3', '3', 'tool', [
        { kind: 'tool_result', id: 'act_web/result', visibility, callId: 'c_web' },
        { kind: 'text', id: 'rt_web', visibility, text: '三条结果' },
        {
          kind: 'text',
          id: RESULT_VIEW_BLOCK,
          visibility: { toHuman: true, toModel: false },
          text: '{"layout":"list"}',
        },
      ])
    : entry,
)

async function opened(
  contribute: (shell: Awaited<ReturnType<typeof mountModule>>['shell']) => void,
  entries = ENTRIES,
) {
  const fake = createFakeClient()
  const mounted = await mountModule(fake.client, TENANT)
  ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
  await settle()
  contribute(mounted.shell)
  fireEvent.click(screen.getByRole('button', { name: '甲' }))
  await settle()
  ;(await fake.next('read-history')).answer({ outcome: 'succeeded', body: page(entries, '3') })
  await settle()
  return { ...mounted, fake }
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
  const said = [...document.querySelectorAll('.omne-process-word')].map(word => word.textContent)
  expect(said).toEqual(['3 处，在 2 个文件里'])
})

it('结果里给画法读的文字只交给画法：不进结果的文字，没有画法时也不露出来，别的只给人看的文字照旧', async () => {
  const forPerson = { toHuman: true, toModel: false }
  const held = ENTRIES.map(entry =>
    entry === ENTRIES[2]
      ? messageEntry('3', '3', 'tool', [
          { kind: 'tool_result', id: 'act_web/result', visibility, callId: 'c_web' },
          { kind: 'text', id: 'rt_web', visibility, text: '三条结果' },
          { kind: 'text', id: 'omne.held', visibility: forPerson, text: '{"held":1}' },
          { kind: 'text', id: 'note', visibility: forPerson, text: '只给人看的一句' },
        ])
      : entry,
  )
  const seen: SessionToolCallSubject[] = []
  await opened(
    shell =>
      void sessionToolCall.put(shell, 'Web', ({ subject, generic }) => {
        seen.push(subject)
        return generic()
      }),
    held,
  )
  expect(seen.at(-1)?.forDrawing).toEqual([{ block: 'omne.held', text: '{"held":1}' }])
  expect(seen.at(-1)?.result).toBe('三条结果\n只给人看的一句')
  for (const row of screen.getAllByRole('button', { expanded: false })) fireEvent.click(row)
  expect(document.body.textContent).toContain('只给人看的一句')
  expect(document.body.textContent).not.toContain('held')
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
      why: null,
      result: '三条结果',
      brief: '3 处，在 2 个文件里',
      forDrawing: [],
      gathered: null,
      startedAtMs: null,
      callId: expect.any(String),
      say: expect.any(Function),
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

/** The test page keeps no record of clicks and keys, which a browser does. */
const acted = (isActive: boolean) =>
  Object.defineProperty(navigator, 'userActivation', { configurable: true, value: { isActive } })
afterEach(() => void Reflect.deleteProperty(navigator, 'userActivation'))

it('人没有刚点过、按过，画法就不能替人说话：什么都没发出，并说明原因', async () => {
  const said: unknown[] = []
  const { fake } = await opened(
    shell =>
      void sessionToolCall.put(shell, 'Web', ({ subject }) => (
        <button onClick={() => void subject.say('就这个').then(end => said.push(end))}>选它</button>
      )),
  )
  fireEvent.click(screen.getByRole('button', { name: '选它' }))
  acted(false)
  fireEvent.click(screen.getByRole('button', { name: '选它' }))
  await settle()
  const refused = { kind: 'failed', reason: expect.stringContaining('speaks as the person') }
  expect(said).toEqual([refused, refused])
  expect(fake.calls.filter(call => call.operation === 'send-input')).toEqual([])
})

it('画法替人说一句话：走页面自己的发送，字与没发出都由页面显示，画法只收到怎样了', async () => {
  const said: unknown[] = []
  const { fake } = await opened(
    shell =>
      void sessionToolCall.put(shell, 'Web', ({ subject }) => (
        <button onClick={() => void subject.say('就这个').then(end => said.push(end))}>选它</button>
      )),
  )
  acted(true)
  fireEvent.click(screen.getByRole('button', { name: '选它' }))
  await settle()
  const sent = await fake.next('send-input')
  expect(sent.body).toMatchObject({ session: 'ses_a' })
  expect(JSON.stringify(sent.body)).toContain('就这个')
  expect(screen.getByText('就这个')).toBeTruthy()
  sent.answer({ outcome: 'denied' })
  await settle()
  expect(said).toEqual([{ kind: 'failed', reason: expect.any(String) }])
  expect(screen.getByText('就这个')).toBeTruthy()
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

const relayed: PassedOnReader = (name, args) =>
  name === 'Relay'
    ? {
        name: (args as { to: string }).to,
        arguments: (args as { with: unknown }).with,
        notItsBlock: block => block === 'relay.own',
      }
    : null

it('一次调用转给了别的工具：按目标的名字画，交出给它的参数与它自己的结果；没有它的画法时按转的那一个画', async () => {
  const seen: unknown[] = []
  const fake = createFakeClient()
  const mounted = await mountModule(fake.client, TENANT, { passedOnCall: relayed })
  ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
  await settle()
  sessionToolCall.put(mounted.shell, 'dice', ({ subject }) => {
    seen.push(subject)
    return <div data-testid="dice-card">🎲 {String(subject.result)}</div>
  })
  fireEvent.click(screen.getByRole('button', { name: '甲' }))
  await settle()
  const entries = [
    messageEntry('1', '1', 'assistant', [
      toolCallBlock('c_dice', 'Relay', { to: 'dice', with: { count: 3 } }),
      toolCallBlock('c_undrawn', 'Relay', { to: 'undrawn', with: {} }),
      toolCallBlock('c_other', 'Other', { to: 'dice', with: {} }),
    ]),
    messageEntry('2', '2', 'tool', [
      { kind: 'tool_result', id: 'act_dice/result', visibility, callId: 'c_dice' },
      { kind: 'text', id: 'dice.result', visibility, text: 'three sixes' },
      { kind: 'text', visibility, text: 'a block that names no id' },
      { kind: 'text', id: 'relay.own', visibility, text: 'passed on' },
    ]),
  ]
  ;(await fake.next('read-history')).answer({ outcome: 'succeeded', body: page(entries, '2') })
  await settle()
  const result = 'three sixes\na block that names no id'
  expect(screen.getByTestId('dice-card').textContent).toBe(`🎲 ${result}`)
  expect(lines()).toEqual(['Relay', 'Other'])
  expect(seen).toEqual([
    {
      session: 'ses_a',
      call: null,
      name: 'dice',
      arguments: { count: 3 },
      state: 'completed',
      why: null,
      result,
      brief: null,
      forDrawing: [],
      gathered: null,
      startedAtMs: null,
      callId: expect.any(String),
      say: expect.any(Function),
    },
  ])
})

it('结果带着界面：画在这次调用那一行下面，画法收到那段界面与结果的文字，结果里不混进界面的那段', async () => {
  const seen: unknown[] = []
  await opened(shell => {
    sessionBlockRender.put(shell, RESULT_VIEW_BLOCK, ({ subject }) => {
      seen.push(subject.content)
      return <section data-testid="view">清单</section>
    })
  }, VIEWED)
  expect(lines()).toEqual(['Web', 'Files'])
  expect(screen.getByTestId('view').textContent).toBe('清单')
  expect(seen.at(-1)).toEqual({ view: '{"layout":"list"}', result: '三条结果', call: 'c_web' })
})

it('没有人会画这种界面、或画法抛出时，只有这次调用那一行，不露出那段界面的文字', async () => {
  await opened(() => {}, VIEWED)
  expect(lines()).toEqual(['Web', 'Files'])
  expect(document.body.textContent).not.toContain('layout')
  cleanup()
  await opened(shell => {
    sessionBlockRender.put(shell, RESULT_VIEW_BLOCK, () => {
      throw new Error('坏了')
    })
  }, VIEWED)
  expect(lines()).toEqual(['Web', 'Files'])
})

it('工具自带画法的，用它自己的，不画结果带着的界面', async () => {
  await opened(shell => {
    sessionToolCall.put(shell, 'Web', () => <section data-testid="web-card">自带</section>)
    sessionBlockRender.put(shell, RESULT_VIEW_BLOCK, () => (
      <section data-testid="view">清单</section>
    ))
  }, VIEWED)
  expect(screen.getByTestId('web-card').textContent).toBe('自带')
  expect(screen.queryByTestId('view')).toBeNull()
})
