// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { sessionToolCall, type PassedOnReader, type SessionToolCallSubject } from '../src/cordis.ts'
import { createFakeClient } from './fixtures/fake-client.ts'
import {
  deltaTree,
  listed,
  listPage,
  messageEntry,
  page,
  plainEntry,
  snapshotTree,
  stateFrame,
  toolCallBlock,
  toolResultEntry,
  userEntry,
} from './fixtures/frames.ts'
import { mountModule } from './fixtures/shell.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const RUN = 'run_1'
const asked: SessionToolCallSubject[] = []

beforeEach(() => void (asked.length = 0))
afterEach(cleanup)

async function settle(): Promise<void> {
  await act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

const relayed: PassedOnReader = (name, args) => {
  const to = (args as { to?: { name?: string; with?: unknown } } | null)?.to
  return name === 'Relay' && to?.name !== undefined
    ? { name: to.name, arguments: to.with ?? null, notItsBlock: () => false }
    : null
}

const codeOf = (subject: SessionToolCallSubject): string =>
  (subject.arguments as { code?: string } | null)?.code ?? ''

async function opened(carries: Readonly<Record<string, unknown>>) {
  const fake = createFakeClient()
  const { shell } = await mountModule(fake.client, TENANT, { passedOnCall: relayed })
  ;(await fake.next('list-sessions')).answer(listPage([listed('ses_a', '甲')]))
  await settle()
  const render = ({ subject }: { subject: unknown }) => {
    const call = subject as SessionToolCallSubject
    asked.push(call)
    return (
      <p data-testid="canvas" data-state={call.state}>
        {codeOf(call)}
      </p>
    )
  }
  shell.putItem(
    { point: sessionToolCall.name, key: 'draw' },
    { render, ...carries },
    undefined,
    true,
  )
  fireEvent.click(screen.getByRole('button', { name: '甲' }))
  await settle()
  ;(await fake.next('read-history')).answer({
    outcome: 'succeeded',
    body: page(
      [userEntry('1', '1', '画两幅', 'msg_a'), plainEntry('2', '2', 'run.started', { run: RUN })],
      '2',
    ),
  })
  await settle()
  const observation = fake.observations[0]!
  const frame = async (...frames: Parameters<typeof observation.push>[0][]) => {
    act(() => frames.forEach(each => observation.push(each)))
    await settle()
  }
  return {
    frame,
    wrote: (cursor: number, blocks: Parameters<typeof snapshotTree>[2]) =>
      frame({
        kind: 'delta',
        projection: 'model-output-v1',
        value: deltaTree(
          { cursor: String(cursor - 1), revision: String(cursor - 1) },
          String(cursor),
          String(cursor),
          blocks,
        ),
      }),
    starts: (blocks: Parameters<typeof snapshotTree>[2], anchor = '2') =>
      frame(stateFrame(RUN, anchor), {
        kind: 'snapshot',
        projection: 'model-output-v1',
        value: snapshotTree('1', '1', blocks),
      }),
    logs: async (run: string | null, upper: string, entries: Parameters<typeof page>[0]) => {
      await frame(stateFrame(run, upper))
      ;(await fake.next('read-history')).answer({
        outcome: 'succeeded',
        body: page(entries, upper),
      })
      await settle()
    },
  }
}

const canvases = () => screen.queryAllByTestId('canvas')
const seen = () => canvases().map(node => [node.dataset['state'], node.textContent])

const FIRST = '{"code":"<p>一'
const SECOND = '{"to":{"name":"draw","with":{"code":"<p>二'

it('说了写的途中也画：参数写到哪画到哪；一次回复里的几幅各是各的，经别的工具转来的也一样', async () => {
  const session = await opened({ writing: true })
  await session.starts([
    { index: '0', tool: 'draw', written: FIRST },
    { index: '1', tool: 'Relay', written: '{"to":{"na' },
  ])
  expect(seen()).toEqual([['writing', '<p>一']])
  await session.wrote(2, [
    { index: '1', tool: 'Relay', written: SECOND },
    { index: '0', tool: 'draw', written: `${FIRST}，还有` },
  ])
  expect(seen()).toEqual([
    ['writing', '<p>一，还有'],
    ['writing', '<p>二'],
  ])
  expect(asked.at(-1)).toMatchObject({ session: 'ses_a', call: null, name: 'draw', result: null })
})

it('从写到日志记下、再到有了结果，每一幅都是同一个节点，下一条回复开始时也不动', async () => {
  const session = await opened({ writing: true })
  await session.starts([
    { index: '0', tool: 'draw', written: FIRST },
    { index: '1', tool: 'Relay', written: SECOND },
  ])
  const nodes = canvases()
  expect(nodes).toHaveLength(2)
  const calls = [
    toolCallBlock('c_1', 'draw', { code: '<p>一</p>' }),
    toolCallBlock('c_2', 'Relay', { to: { name: 'draw', with: { code: '<p>二</p>' } } }),
  ]
  await session.wrote(2, [
    { index: '0', block: calls[0]! },
    { index: '1', block: calls[1]! },
  ])
  expect(seen()).toEqual([
    ['working', '<p>一</p>'],
    ['working', '<p>二</p>'],
  ])
  expect(canvases()).toEqual(nodes)
  await session.logs(RUN, '4', [
    messageEntry('3', '3', 'assistant', calls),
    toolResultEntry('4', '4', 'c_1', 'drawn'),
  ])
  expect(seen()).toEqual([
    ['completed', '<p>一</p>'],
    ['working', '<p>二</p>'],
  ])
  expect(canvases()).toEqual(nodes)
  await session.starts([['0', '画好了']], '4')
  expect(canvases()).toEqual(nodes)
})

it('下一条回复先到、日志后读到：上一条里的画不断开', async () => {
  const session = await opened({ writing: true })
  await session.starts([{ index: '0', tool: 'draw', written: FIRST }])
  const nodes = canvases()
  const call = toolCallBlock('c_1', 'draw', { code: '<p>一</p>' })
  await session.wrote(2, [{ index: '0', block: call }])
  await session.starts([['0', '画好了']], '4')
  expect(canvases()).toEqual(nodes)
  await session.logs(RUN, '5', [
    messageEntry('3', '3', 'assistant', [call]),
    toolResultEntry('4', '4', 'c_1', 'drawn'),
  ])
  expect(seen()).toEqual([['completed', '<p>一</p>']])
  expect(canvases()).toEqual(nodes)
})

it('写到一半被停下：已写的留在原处，说没有结果；下一轮开始也不会又说成在写', async () => {
  const session = await opened({ writing: true })
  await session.starts([{ index: '0', tool: 'draw', written: FIRST }])
  const nodes = canvases()
  await session.logs(null, '3', [
    plainEntry('3', '3', 'run.terminal', { terminal: { run: RUN, outcome: 'cancelled' } }),
  ])
  expect(seen()).toEqual([['no-result', '<p>一']])
  expect(canvases()).toEqual(nodes)
  await session.logs('run_2', '5', [
    userEntry('4', '4', '接着', 'msg_b'),
    plainEntry('5', '5', 'run.started', { run: 'run_2' }),
  ])
  expect(seen()).toEqual([['no-result', '<p>一']])
})

it('没有说写的途中也画的画法：参数齐了才画', async () => {
  const session = await opened({})
  await session.starts([
    { index: '0', tool: 'draw', written: FIRST },
    { index: '1', tool: 'Relay', written: SECOND },
  ])
  expect(asked).toEqual([])
  expect(canvases()).toEqual([])
  await session.wrote(2, [
    { index: '0', block: toolCallBlock('c_1', 'draw', { code: '<p>一</p>' }) },
  ])
  expect(seen()).toEqual([['working', '<p>一</p>']])
})
