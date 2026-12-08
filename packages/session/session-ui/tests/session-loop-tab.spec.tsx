// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { ChildSessionsStore } from '../src/model/child-sessions.ts'
import type { HistoryEntry } from '../src/model/content.ts'
import type { SessionLoopSource } from '../src/model/session-loop.ts'
import { SessionLoopTab } from '../src/view/session-loop-tab.tsx'
import { OpenHistoryContext } from '../src/view/open-history.ts'
import { listed, listPage } from './fixtures/frames.ts'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 4; turn += 1) await new Promise(resolve => setTimeout(resolve, 0))
  })

const said = (id: string, sender?: string): HistoryEntry => ({
  entryId: id,
  revision: id,
  kind: 'message.system_reminder',
  payload: { kind: 'system_reminder', ...(sender === undefined ? {} : { sender }) },
})

function DrawnMap({
  session,
  ended,
  sent,
  onDispatched,
}: {
  session: string
  ended: boolean
  sent: ReadonlyMap<string, string>
  onDispatched: ((sent: ReadonlyMap<string, string>) => void) | undefined
}) {
  useEffect(() => {
    onDispatched?.(sent)
  }, [sent, onDispatched])
  return <p data-testid={`map:${session}`}>{`${session}|${String(ended)}`}</p>
}

function source(sent: ReadonlyMap<string, string> = new Map()) {
  const running = new Map<string, (on: boolean) => void>()
  const loop: SessionLoopSource = {
    draw: ({ session, ended, onDispatched }) => (
      <DrawnMap session={session} ended={ended} sent={sent} onDispatched={onDispatched} />
    ),
    row: ({ session, onRunning }) => {
      if (onRunning !== undefined) running.set(session, onRunning)
      return <span data-testid={`row:${session}`}>官方环 模型调用</span>
    },
  }
  return { loop, running }
}

function Awaiting({
  count,
  onAwaiting,
}: {
  count: number
  onAwaiting: ((count: number) => void) | undefined
}) {
  useEffect(() => {
    onAwaiting?.(count)
  }, [count, onAwaiting])
  return null
}

function storeOf(...pages: ReturnType<typeof listPage>[]) {
  const list = vi.fn(async () => (pages.length > 1 ? pages.shift()! : pages[0]!))
  return { store: new ChildSessionsStore({ 'list-sessions': list } as never), list }
}

function tab(
  loop: SessionLoopSource,
  store: ChildSessionsStore,
  entries: readonly HistoryEntry[] = [],
  enter = vi.fn(),
) {
  const tree = (shown: readonly HistoryEntry[]) => (
    <OpenHistoryContext.Provider value={{ entries: shown, loaded: true }}>
      <SessionLoopTab source={loop} store={store} tenant={TENANT} session="ses_p" enter={enter} />
    </OpenHistoryContext.Provider>
  )
  const drawn = render(tree(entries))
  return { enter, rerender: (shown: readonly HistoryEntry[]) => drawn.rerender(tree(shown)) }
}

const titles = () =>
  [...document.querySelectorAll('.omne-session-child-title')].map(node => node.textContent)
const opened = (session: string) =>
  document.querySelector(`[data-session="${session}"] [data-expand]`)?.getAttribute('data-open')

it('draws the loop of this session, then the sessions it sent out one to a row (C407)', async () => {
  const { loop } = source()
  const { store, list } = storeOf(listPage([listed('ses_a', '跑测试'), listed('ses_b', '审一遍')]))
  tab(loop, store)
  await settle()
  expect(screen.getByTestId('map:ses_p').textContent).toBe('ses_p|false')
  expect(list).toHaveBeenCalledWith(expect.objectContaining({ parent: 'ses_p' }))
  expect(titles()).toEqual(['跑测试', '审一遍'])
  expect(document.querySelector('.omne-session-children-station')).toBeNull()
  expect(screen.getByTestId('row:ses_a').textContent).toBe('官方环 模型调用')
  expect(screen.getByTestId('map:ses_a').textContent).toBe('ses_a|true')
})

it('opens the running ones while two or fewer run; the person opens and closes a row and goes into its session', async () => {
  const { loop, running } = source()
  const { store } = storeOf(listPage([listed('ses_a', '甲'), listed('ses_b', '乙')]))
  const { enter } = tab(loop, store)
  await settle()
  expect([opened('ses_a'), opened('ses_b')]).toEqual(['false', 'false'])
  act(() => running.get('ses_a')!(true))
  expect([opened('ses_a'), opened('ses_b')]).toEqual(['true', 'false'])
  fireEvent.click(screen.getByRole('button', { name: /甲/ }))
  expect(opened('ses_a')).toBe('false')
  fireEvent.click(screen.getByRole('button', { name: /乙/ }))
  expect(opened('ses_b')).toBe('true')
  fireEvent.click(screen.getAllByRole('button', { name: '进入这个会话' })[1]!)
  expect(enter).toHaveBeenCalledWith('ses_b')
})

it('puts the sessions one stop sent together under that stop, and reads the list again for one it did not know (C407)', async () => {
  const { loop } = source(
    new Map([
      ['ses_a', '审一遍'],
      ['ses_b', '审一遍'],
      ['ses_c', '审一遍'],
    ]),
  )
  const { store, list } = storeOf(
    listPage([listed('ses_a', '甲'), listed('ses_b', '乙')]),
    listPage([listed('ses_a', '甲'), listed('ses_b', '乙'), listed('ses_c', '丙')]),
  )
  tab(loop, store)
  await settle()
  expect(list).toHaveBeenCalledTimes(2)
  expect(document.querySelector('.omne-session-children-station')?.textContent).toBe(
    '审一遍 · 派出 3',
  )
  expect(titles()).toEqual(['甲', '乙', '丙'])
})

it('sends one drop along the trunk when a sentence from a session it sent out newly comes, none for what was read before (C407)', async () => {
  const { loop } = source()
  const { store } = storeOf(listPage([listed('ses_a', '甲')]))
  const { rerender } = tab(loop, store, [said('1', 'ses_a')])
  await settle()
  expect(document.querySelector('.omne-session-children-drop')).toBeNull()
  rerender([said('1', 'ses_a'), said('2')])
  expect(document.querySelector('.omne-session-children-drop')).toBeNull()
  rerender([said('1', 'ses_a'), said('2'), said('3', 'ses_a')])
  const drop = document.querySelector<HTMLElement>('.omne-session-children-drop')
  expect(drop?.style.translate).toBe('0 0')
  expect(drop?.dataset['still']).toBeUndefined()
  fireEvent.transitionEnd(drop!)
  expect(document.querySelector('.omne-session-children-drop')).toBeNull()
})

it('leaves a still mark at the row of the one who spoke where motion is reduced', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduce'),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
  const { loop } = source()
  const { store } = storeOf(listPage([listed('ses_a', '甲')]))
  const { rerender } = tab(loop, store, [])
  await settle()
  const row = document.querySelector<HTMLElement>('[data-session="ses_a"]')!
  Object.defineProperty(row, 'offsetTop', { value: 40 })
  Object.defineProperty(row, 'offsetHeight', { value: 20 })
  rerender([said('1', 'ses_a')])
  const drop = document.querySelector<HTMLElement>('.omne-session-children-drop')
  expect(drop?.dataset['still']).toBe('true')
  expect(drop?.style.translate).toBe('0 50px')
})

it('reads the sessions sent out again when this session has new entries, as one it sent out after the tab was drawn (C407)', async () => {
  const { loop } = source()
  const { store, list } = storeOf(listPage([]), listPage([listed('ses_a', '甲')]))
  const { rerender } = tab(loop, store, [said('1')])
  await settle()
  expect(titles()).toEqual([])
  rerender([said('1'), said('2')])
  await settle()
  expect(list).toHaveBeenCalledTimes(2)
  expect(titles()).toEqual(['甲'])
})

it('says it cannot read the sessions sent out, and draws no column when there are none', async () => {
  const { loop } = source()
  const denied = new ChildSessionsStore({
    'list-sessions': vi.fn(async () => ({ outcome: 'denied' })),
  } as never)
  tab(loop, denied)
  await settle()
  expect(screen.getByText('读不出这个会话派出去的 agent。')).toBeTruthy()
  cleanup()
  const { store } = storeOf(listPage([]))
  tab(loop, store)
  await settle()
  expect(screen.queryByText('读不出这个会话派出去的 agent。')).toBeNull()
  expect(document.querySelector('.omne-session-children')).toBeNull()
})

it('reads the list again once for a session the map names that Session never lists, and not for the ones it lists', async () => {
  const unknown = source(
    new Map([
      ['ses_a', '审一遍'],
      ['ses_x', '审一遍'],
    ]),
  )
  const first = storeOf(listPage([listed('ses_a', '甲')]))
  tab(unknown.loop, first.store)
  await settle()
  expect(first.list).toHaveBeenCalledTimes(2)
  cleanup()
  const known = source(new Map([['ses_a', '审一遍']]))
  const again = storeOf(listPage([listed('ses_a', '甲')]))
  tab(known.loop, again.store)
  await settle()
  expect(again.list).toHaveBeenCalledTimes(1)
})

it('sends no drop from a session it does not list, and a sentence with no sender does not stop a drop on its way', async () => {
  const { loop } = source()
  const { store } = storeOf(listPage([listed('ses_a', '甲')]))
  const { rerender } = tab(loop, store, [])
  await settle()
  rerender([said('1', 'ses_x')])
  await settle()
  expect(document.querySelector('.omne-session-children-drop')).toBeNull()
  rerender([said('1', 'ses_x'), said('2', 'ses_a')])
  expect(document.querySelector('.omne-session-children-drop')).not.toBeNull()
  rerender([said('1', 'ses_x'), said('2', 'ses_a'), said('3')])
  await settle()
  expect(document.querySelector('.omne-session-children-drop')).not.toBeNull()
})

it('reads the list again, soon and then sparser, while the run waits at a stop for an agent it sent, and once after it moved on (scene 49)', async () => {
  vi.useFakeTimers()
  let awaiting = 0
  const loop: SessionLoopSource = {
    draw: ({ onAwaiting }) => <Awaiting count={awaiting} onAwaiting={onAwaiting} />,
    row: () => null,
  }
  const { store, list } = storeOf(listPage([]))
  const { rerender } = tab(loop, store)
  const after = async (ms: number) => {
    await act(() => vi.advanceTimersByTimeAsync(ms))
    return list.mock.calls.length
  }
  expect(await after(0)).toBe(1)
  awaiting = 1
  rerender([])
  expect(await after(0)).toBe(2)
  expect([await after(1000), await after(2000), await after(4000)]).toEqual([3, 4, 5])
  expect(await after(8000 + 15000)).toBe(7)
  awaiting = 0
  rerender([])
  expect(await after(0)).toBe(8)
  expect(await after(60000)).toBe(8)
})
