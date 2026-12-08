// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ChildSessionsStore } from '../src/model/child-sessions.ts'
import type { HistoryEntry } from '../src/model/content.ts'
import { CallRecordsStore } from '../src/model/call-records.ts'
import { LoopKindsStore } from '../src/model/loop-kinds.ts'
import { toTree, type Plain } from '../src/model/plain.ts'
import { readTenantText } from '@omne-harness/public-contract'
import type { PickedStop, SessionLoopSource } from '../src/model/session-loop.ts'
import { BackgroundCallsStore } from '../src/model/background-calls.ts'
import { SideWithBackground } from '../src/view/background-pane.tsx'
import { CarrierStop, MainArea } from '../src/view/carrier-main.tsx'
import { OpenHistoryContext } from '../src/view/open-history.ts'
import './fixtures/dom.ts'
import { listPage } from './fixtures/frames.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

afterEach(cleanup)

const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 4; turn += 1) await new Promise(resolve => setTimeout(resolve, 0))
  })

const ASK: PickedStop = { path: ['ask'], title: '问一下', state: 'walked' }
const QUIET: PickedStop = { path: ['quiet'], title: '不说话', state: 'ahead' }
const NESTED: PickedStop = { path: ['fan', 'read'], title: '读一份', state: 'walked' }

function source(): SessionLoopSource {
  return {
    draw: ({ session, ended, onSelect }) => (
      <div>
        <p data-testid="map">{`${session}|${String(ended)}`}</p>
        <button type="button" onClick={() => onSelect?.(ASK)}>
          点问一下
        </button>
        <button type="button" onClick={() => onSelect?.(QUIET)}>
          点不说话
        </button>
        <button type="button" onClick={() => onSelect?.(NESTED)}>
          点读一份
        </button>
      </div>
    ),
    row: () => null,
  }
}

const kindsOf = (selected: Record<string, string | undefined>) =>
  new LoopKindsStore({
    'read-loop-selection': vi.fn(async ({ session }: { session: string }) => ({
      outcome: 'succeeded',
      body: {
        loop: null,
        revision: '1',
        ...(selected[session] === undefined ? {} : { selected: selected[session] }),
      },
    })),
  } as never)

const NO_RECORDS = new CallRecordsStore({ 'read-call-record': vi.fn() } as never)

function area(
  session: string,
  kinds: LoopKindsStore,
  offered: SessionLoopSource | null = source(),
  entries: readonly HistoryEntry[] = [],
  records: CallRecordsStore = NO_RECORDS,
  state: object = { session, run: { kind: 'idle' }, notice: null },
) {
  const cancel = vi.fn()
  const reader = { get: () => offered ?? undefined, subscribe: () => () => undefined }
  const loop = {
    source: reader,
    children: new ChildSessionsStore({ 'list-sessions': async () => listPage([]) } as never),
    enter: vi.fn(),
    kinds,
    records,
  }
  render(
    <OpenHistoryContext.Provider value={{ entries, loaded: true }}>
      <MainArea
        loop={loop}
        scope={TENANT}
        state={state as never}
        driver={{ cancel } as never}
        conversation={<p data-testid="conversation">对话</p>}
      />
    </OpenHistoryContext.Provider>,
  )
  return { cancel }
}

// A record keeps only the digests of what the call was asked and gave back, as the session's history does.
const recorded = (id: string, node: string, kind: 'heard' | 'withdrawn'): HistoryEntry => ({
  entryId: id,
  revision: id,
  kind: 'run.call-recorded',
  payload: {
    run: 'run-1',
    record: {
      call: Number(id),
      node,
      request: `a${id}`.repeat(32),
      outcome: { kind, answer: `b${id}`.repeat(32) },
    },
  },
})
const kept = (request: Plain, answer: Plain) => ({
  outcome: 'succeeded',
  body: { request: toTree(request), answer: toTree(answer) },
})

it('draws the graph as the main area of a session running a graph handed in, without a composer, and the conversation for the others (C408)', async () => {
  const kinds = kindsOf({ ses_w: 'graph', ses_c: 'named' })
  area('ses_w', kinds)
  await settle()
  expect(screen.getByTestId('map').textContent).toBe('ses_w|true')
  expect(screen.queryByTestId('conversation')).toBeNull()
  expect(document.querySelector('textarea')).toBeNull()
  cleanup()
  area('ses_c', kinds)
  await settle()
  expect(screen.getByTestId('conversation')).toBeTruthy()
  cleanup()
  area('ses_w', kinds, null)
  await settle()
  expect(screen.getByTestId('conversation')).toBeTruthy()
})

it('reads what the picked stop was given and gave back by its records, shows the content and not the digests, and says so when it has none (C408)', async () => {
  const entries = [
    recorded('1', 'ask', 'heard'),
    recorded('2', 'other', 'heard'),
    recorded('3', 'ask', 'withdrawn'),
    { ...recorded('4', 'ask', 'heard'), kind: 'message.user' },
    recorded('5', 'fan/read', 'heard'),
  ]
  const ask = vi.fn(async ({ entry }: { entry: string }) =>
    entry === '1'
      ? kept(
          { instruction: '读一遍 README' },
          { kind: 'heard', value: { ok: true, text: '这是一个 harness。', data: null } },
        )
      : entry === '3'
        ? kept('再读一遍', { kind: 'withdrawn' })
        : kept('读一份', { kind: 'heard', value: '一份读完了' }),
  )
  area(
    'ses_w',
    kindsOf({ ses_w: 'graph' }),
    source(),
    entries,
    new CallRecordsStore({ 'read-call-record': ask } as never),
  )
  await settle()
  expect(screen.getByText('点左边的一站，看它交给它的与它交回的。')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '点问一下' }))
  const panel = document.querySelector('.omne-session-carrier-stop')!
  expect(screen.getAllByRole('status')).toHaveLength(2)
  await settle()
  expect(ask.mock.calls.map(([asked]) => asked)).toEqual([
    { tenant: readTenantText(TENANT), session: 'ses_w', entry: '1' },
    { tenant: readTenantText(TENANT), session: 'ses_w', entry: '3' },
  ])
  expect(panel.textContent).toContain('问一下')
  expect(panel.textContent).toContain('读一遍 README')
  expect(panel.textContent).toContain('这是一个 harness。')
  expect(panel.textContent).not.toContain('heard')
  expect(panel.textContent).toContain('再读一遍')
  expect(panel.textContent).toContain('被撤回')
  expect(panel.textContent).not.toContain('a1a1')
  fireEvent.click(screen.getByRole('button', { name: '点不说话' }))
  expect(panel.textContent).toContain('这一站还没有交回的东西。')
  fireEvent.click(screen.getByRole('button', { name: '点问一下' }))
  await settle()
  expect(ask).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: '点读一份' }))
  await settle()
  expect(ask.mock.calls.at(-1)?.[0]).toMatchObject({ entry: '5' })
  const codes = [...panel.querySelectorAll('.omne-session-carrier-call')].map(
    call => call.textContent,
  )
  expect(codes).toHaveLength(1)
  expect(codes[0]).toContain('一份读完了')
  expect(codes[0]).not.toContain('"一份读完了"')
})

it('shows what a stop was given and gave back as plain text a person reads: a key and its value a line, what is inside indented, a text of several lines as a block (C408)', async () => {
  const ask = vi.fn(async () =>
    kept(
      {
        name: 'Agents',
        arguments: { intent: '读 README', params: { instruction: '读一遍 README。' } },
      },
      {
        kind: 'heard',
        value: { ok: true, data: { report: '## 读完了\n- 它是一个 harness', tags: ['a', 'b'] } },
      },
    ),
  )
  area(
    'ses_w',
    kindsOf({ ses_w: 'graph' }),
    source(),
    [recorded('1', 'ask', 'heard')],
    new CallRecordsStore({ 'read-call-record': ask } as never),
  )
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '点问一下' }))
  await settle()
  const texts = [...document.querySelectorAll('.omne-session-carrier-stop pre')].map(
    code => code.textContent,
  )
  expect(texts).toEqual([
    'name: Agents\narguments:\n  intent: 读 README\n  params:\n    instruction: 读一遍 README。',
    'ok: true\ndata:\n  report:\n    ## 读完了\n    - 它是一个 harness\n  tags:\n    - a\n    - b',
  ])
})

it('says a call could not be read and reads it again when asked (C408)', async () => {
  const ask = vi
    .fn()
    .mockResolvedValueOnce({ outcome: 'not-found', body: {} })
    .mockResolvedValueOnce(kept('读一遍 README', { kind: 'heard', value: '读完了' }))
  const records = new CallRecordsStore({ 'read-call-record': ask } as never)
  area('ses_w', kindsOf({ ses_w: 'graph' }), source(), [recorded('1', 'ask', 'heard')], records)
  await settle()
  fireEvent.click(screen.getByRole('button', { name: '点问一下' }))
  await settle()
  const panel = document.querySelector('.omne-session-carrier-stop')!
  expect(panel.textContent).toContain('暂时读不出这一次调用。')
  fireEvent.click(screen.getByRole('button', { name: '再读' }))
  await settle()
  expect(panel.textContent).toContain('读完了')
  expect(ask).toHaveBeenCalledTimes(2)
})

it('stops only after the person confirms, says what stopping does, and asks again on the same stop when the answer is unknown (C408)', () => {
  const at = (run: object) => {
    const onStop = vi.fn()
    render(<CarrierStop run={run as never} onStop={onStop} />)
    return onStop
  }
  at({ kind: 'idle' })
  expect(screen.queryByRole('button')).toBeNull()
  cleanup()
  const onStop = at({ kind: 'running', run: 'run-1' })
  fireEvent.click(screen.getByRole('button', { name: '停止' }))
  expect(screen.getByText('在跑的节点都会停下，已经做出的效果不撤回。')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '继续跑' }))
  expect(onStop).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '停止' }))
  fireEvent.click(screen.getAllByRole('button', { name: '停止' }).at(-1)!)
  expect(onStop).toHaveBeenCalledTimes(1)
  cleanup()
  at({ kind: 'cancelling', run: 'run-1', controlId: 'c-1', unknown: false })
  expect(screen.getByRole('button', { name: '正在停' }).hasAttribute('disabled')).toBe(true)
  cleanup()
  const again = at({ kind: 'cancelling', run: 'run-1', controlId: 'c-1', unknown: true })
  fireEvent.click(screen.getByRole('button', { name: '再确认停止' }))
  expect(again).toHaveBeenCalledTimes(1)
})

it('keeps the tab 环 out of the side area of a session whose main area is the graph (C408)', async () => {
  const kinds = kindsOf({ ses_w: 'graph', ses_c: 'named' })
  const offered = source()
  const loop = {
    source: { get: () => offered, subscribe: () => () => undefined },
    children: new ChildSessionsStore({ 'list-sessions': async () => listPage([]) } as never),
    enter: vi.fn(),
    kinds,
    records: NO_RECORDS,
  }
  const calls = new BackgroundCallsStore({
    'list-background-calls': async () => ({ outcome: 'succeeded', body: { calls: [] } }),
  } as never)
  const side = (session: string) =>
    render(
      <SideWithBackground
        entries={[{ id: 'notes', label: '笔记', node: <p>笔记</p> }]}
        store={calls}
        loop={loop}
        tenant={TENANT}
        session={session}
        detail={() => null}
      />,
    )
  side('ses_w')
  await settle()
  expect(screen.queryByRole('button', { name: '环' })).toBeNull()
  cleanup()
  side('ses_c')
  await settle()
  expect(screen.getByRole('button', { name: '环' })).toBeTruthy()
})

it('follows the session it is shown for, says the notice of the run, and stops the run when the person confirms (C408)', async () => {
  const kinds = kindsOf({ ses_w: 'graph', ses_c: 'named' })
  const notice = { kind: 'unavailable', text: '连不上服务，停止没有发出去。' }
  const running = { session: 'ses_w', run: { kind: 'running', run: 'run-1' }, notice }
  const { cancel } = area('ses_w', kinds, source(), [], NO_RECORDS, running)
  await settle()
  expect(screen.getByText('连不上服务，停止没有发出去。')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '停止' }))
  fireEvent.click(screen.getByRole('button', { name: '停止' }))
  expect(cancel).toHaveBeenCalledTimes(1)
})

it('changes its main area when the session it shows changes', async () => {
  const kinds = kindsOf({ ses_w: 'graph', ses_c: 'named' })
  const offered = source()
  const page = (session: string) => (
    <OpenHistoryContext.Provider value={{ entries: [], loaded: true }}>
      <MainArea
        loop={{
          source: { get: () => offered, subscribe: () => () => undefined },
          children: new ChildSessionsStore({ 'list-sessions': async () => listPage([]) } as never),
          enter: vi.fn(),
          kinds,
          records: NO_RECORDS,
        }}
        scope={TENANT}
        state={{ session, run: { kind: 'idle' }, notice: null } as never}
        driver={{ cancel: vi.fn() } as never}
        conversation={<p data-testid="conversation">对话</p>}
      />
    </OpenHistoryContext.Provider>
  )
  const { rerender } = render(page('ses_c'))
  await settle()
  expect(screen.getByTestId('conversation')).toBeTruthy()
  rerender(page('ses_w'))
  await settle()
  expect(screen.queryByTestId('conversation')).toBeNull()
})
