// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ChildSessionsStore } from '../src/model/child-sessions.ts'
import type { HistoryEntry } from '../src/model/content.ts'
import { LoopKindsStore } from '../src/model/loop-kinds.ts'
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

function area(
  session: string,
  kinds: LoopKindsStore,
  offered: SessionLoopSource | null = source(),
  entries: readonly HistoryEntry[] = [],
) {
  const cancel = vi.fn()
  const reader = { get: () => offered ?? undefined, subscribe: () => () => undefined }
  const loop = {
    source: reader,
    children: new ChildSessionsStore({ 'list-sessions': async () => listPage([]) } as never),
    enter: vi.fn(),
    kinds,
  }
  render(
    <OpenHistoryContext.Provider value={{ entries, loaded: true }}>
      <MainArea
        loop={loop}
        scope={TENANT}
        state={{ session, run: { kind: 'idle' }, notice: null } as never}
        driver={{ cancel } as never}
        conversation={<p data-testid="conversation">对话</p>}
      />
    </OpenHistoryContext.Provider>,
  )
  return { cancel }
}

const recorded = (
  id: string,
  node: string,
  request: string,
  outcome: Readonly<Record<string, string>>,
): HistoryEntry => ({
  entryId: id,
  revision: id,
  kind: 'run.call-recorded',
  payload: { run: 'run-1', record: { call: Number(id), node, request, outcome } },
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

it('shows what the picked stop was given and gave back, by its name, and says so when it has none (C408)', async () => {
  const entries = [
    recorded('1', 'ask', '读一遍 README', { kind: 'inline', answer: '这是一个 harness。' }),
    recorded('2', 'other', '别的', { kind: 'inline', answer: '别的答复' }),
    recorded('3', 'ask', '再读一遍', { kind: 'withdrawn', answer: '' }),
  ]
  area('ses_w', kindsOf({ ses_w: 'graph' }), source(), entries)
  await settle()
  expect(screen.getByText('点左边的一站，看它交给它的与它交回的。')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '点问一下' }))
  const panel = document.querySelector('.omne-session-carrier-stop')!
  expect(panel.textContent).toContain('问一下')
  expect(panel.textContent).toContain('读一遍 README')
  expect(panel.textContent).toContain('这是一个 harness。')
  expect(panel.textContent).toContain('被撤回')
  expect(panel.textContent).not.toContain('别的答复')
  fireEvent.click(screen.getByRole('button', { name: '点不说话' }))
  expect(panel.textContent).toContain('这一站还没有交回的东西。')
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
