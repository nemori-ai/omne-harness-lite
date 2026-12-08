// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import type { LoopView } from '../src/model/loop-machine.ts'
import { SessionLoop, SessionLoopRow } from '../src/view/session-loop.tsx'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { OFFICIAL, TRIAGE } from './fixtures/graphs.ts'
import { treeOf } from './fixtures/tree.ts'

const pin = { kind: 'named', name: 'default', version: '3' }
const loop = { pin, attendance: 'attended', graph: treeOf(OFFICIAL) }
const standing = {
  regions: [{ path: [], node: 'model', walked: [] }],
  detached: [],
  exits: [{ node: 'take', exit: 'taken', to: 'model', times: 1 }],
}
const driven = { kind: 'driven', execution: 'e1', loop, revision: '4', standing }
const ended = {
  exits: [
    { node: 'take', exit: 'taken', to: 'model', times: 1 },
    { node: 'model', exit: 'reply', to: 'finish', times: 1 },
  ],
  shares: [],
  stopped: [],
}
const idle = { kind: 'idle', next: { pin, graph: treeOf(OFFICIAL) }, last: { standing: ended } }

function drawn(view: Partial<LoopView>, wantsEnded = false) {
  const whole = { shown: null, link: 'open', problem: null, ...view } as LoopView
  return render(
    <SessionLoop driver={{ view: whole, subscribe: () => () => undefined }} ended={wantsEnded} />,
  )
}
const states = () =>
  Object.fromEntries(
    screen
      .getAllByRole('option')
      .map(row => [
        row.querySelector('.omne-linemap-words > span')?.textContent,
        row.dataset['state'],
      ]),
  )
const now = () => document.querySelector('.agent-loop-now')?.textContent

beforeAll(stubAnimation)
afterEach(cleanup)

it('says what the run is doing now, by the stop it stands on', () => {
  drawn({ shown: driven as never })
  expect(now()).toBe('官方环正在做：模型调用。')
  expect(states()).toMatchObject({ 取输入: 'walked', 模型调用: 'doing', 执行动作: 'ahead' })
})

it('marks what it drew as from before the link went, and lights nothing as happening now', () => {
  drawn({ shown: driven as never, link: 'lost' })
  expect(screen.getByText('连接断了，正在重连。')).toBeTruthy()
  expect(now()).toBe('官方环下面是断开之前的样子。')
  expect(Object.values(states()).filter(state => state === 'doing' || state === 'waiting')).toEqual(
    [],
  )
  expect(states()).toMatchObject({ 取输入: 'walked', 模型调用: 'walked' })
})

it('says an open execution it cannot read where it stands, and lights nothing', () => {
  drawn({ shown: { kind: 'undriven', execution: 'e1', loop } as never })
  expect(now()).toBe('官方环这一次执行开着，读不出它站在哪。')
  expect(Object.values(states()).every(state => state === 'ahead')).toBe(true)
})

it('draws the way the last run walked when asked, and the next graph at rest when not', () => {
  drawn({ shown: idle as never }, true)
  expect(now()).toBe('官方环这一次做完了。')
  expect(states()).toMatchObject({
    取输入: 'walked',
    模型调用: 'walked',
    执行动作: 'ahead',
    完成: 'walked',
  })
  cleanup()
  drawn({ shown: idle as never })
  expect(now()).toBe('官方环等你说话。')
  expect(states()).toMatchObject({ 等你说话: 'waiting', 模型调用: 'ahead' })
})

it('says why nothing is shown, without a reconnecting notice when there is no right to see it', () => {
  drawn({ problem: 'denied', link: 'lost' })
  expect(screen.getByText('没有权限看这个会话的环。')).toBeTruthy()
  expect(screen.queryByText('连接断了，正在重连。')).toBeNull()
  expect(screen.queryAllByRole('option')).toEqual([])
})

it('says a graph it cannot read is unreadable, not empty', () => {
  drawn({
    shown: {
      ...driven,
      loop: { ...loop, graph: treeOf({ start: 'nowhere', nodes: {} }) },
    } as never,
  })
  expect(screen.getByText('这张环图读不出。')).toBeTruthy()
})

const still = (view: Partial<LoopView>) => ({
  view: { shown: null, link: 'open', problem: null, ...view } as LoopView,
  subscribe: () => () => undefined,
})

it('reports which stop sent each session the run sent out, and counts them at that stop (C407)', () => {
  const sent: ReadonlyMap<string, string>[] = []
  const sending = {
    ...driven,
    standing: {
      ...standing,
      regions: [{ path: [], node: 'act', walked: [] }],
      detached: [
        { node: 'act', call: 3, reference: 'r1', session: 'ses-child-1' },
        { node: 'act', call: 4, reference: 'r2', session: 'ses-child-2' },
        { node: 'act', call: 5, reference: 'r3' },
      ],
    },
  }
  render(
    <SessionLoop
      driver={still({ shown: sending as never })}
      ended={false}
      onDispatched={map => sent.push(map)}
    />,
  )
  expect(sent.at(-1)).toEqual(
    new Map([
      ['ses-child-1', '执行动作'],
      ['ses-child-2', '执行动作'],
    ]),
  )
  const act = screen.getAllByRole('option').find(row => row.textContent?.includes('执行动作'))
  expect(act?.textContent).toContain('派出 2')
})

it('reports how many places the run waits at for an agent it sent, and again once it moved on (scene 49)', () => {
  const awaiting: number[] = []
  const at = (regions: readonly unknown[]) => ({
    ...driven,
    loop: { ...loop, pin: { kind: 'graph', digest: 'sha256:1' }, graph: treeOf(TRIAGE) },
    standing: { regions, detached: [], exits: [] },
  })
  const shown = (regions: readonly unknown[]) => (
    <SessionLoop
      driver={still({ shown: at(regions) as never })}
      ended={false}
      onAwaiting={count => awaiting.push(count)}
    />
  )
  const { rerender } = render(
    shown([
      { path: [], node: 'each', walked: [], shares: ['open'] },
      { path: [0], node: 'repro', walked: [] },
    ]),
  )
  rerender(shown([{ path: [], node: 'finish', walked: [] }]))
  expect(awaiting).toEqual([1, 0])
})

it('draws one row of a session: its loop, where it stands, three drops while it runs (C407)', () => {
  const running: boolean[] = []
  render(
    <SessionLoopRow
      driver={still({ shown: driven as never })}
      onRunning={on => running.push(on)}
    />,
  )
  const row = document.querySelector('.agent-loop-row')
  expect(row?.textContent).toBe('官方环模型调用')
  expect(row?.querySelector('[data-loading-indicator]')).not.toBeNull()
  expect(running).toEqual([true])
  cleanup()
  render(
    <SessionLoopRow driver={still({ shown: idle as never })} onRunning={on => running.push(on)} />,
  )
  expect(document.querySelector('.agent-loop-row')?.textContent).toBe('官方环做完了')
  expect(document.querySelector('[data-loading-indicator]')).toBeNull()
  expect(running).toEqual([true, false])
})

it('draws a row still reading as the kit loading state, and says it does not run', () => {
  const running: boolean[] = []
  render(<SessionLoopRow driver={still({})} onRunning={on => running.push(on)} />)
  expect(screen.getByRole('status', { name: '正在读' })).toBeTruthy()
  expect(running).toEqual([false])
})

it('says how the last run ended: failed, or interrupted with the stops it finished and the ones it stopped (C408)', () => {
  const at = (last: unknown) =>
    render(
      <SessionLoop
        driver={still({ shown: { ...idle, last: { standing: last } } as never })}
        ended={true}
      />,
    )
  at({
    exits: [
      { node: 'take', exit: 'taken', to: 'model', times: 1 },
      { node: 'model', exit: 'reply', to: 'act', times: 1 },
    ],
    shares: [],
    stopped: [{ node: 'act', times: 1 }],
  })
  expect(now()).toBe('官方环这一次被中断了。做完的：取输入、模型调用；被停下的：执行动作。')
  cleanup()
  at({
    exits: [
      { node: 'take', exit: 'taken', to: 'model', times: 1 },
      { node: 'model', exit: 'blocked', to: 'wait_person', times: 1 },
      { node: 'wait_person', exit: 'nobody', to: 'fail_blocked', times: 1 },
    ],
    shares: [],
    stopped: [],
  })
  expect(now()).toBe('官方环这一次失败了。')
})

it('tells which stop the person picked, with its title and state, none before a pick (C408)', () => {
  const picked: unknown[] = []
  render(
    <SessionLoop
      driver={still({ shown: driven as never })}
      ended={false}
      onSelect={stop => picked.push(stop)}
    />,
  )
  expect(picked).toEqual([null])
  const row = (title: string) =>
    screen.getAllByRole('option').find(option => option.textContent?.includes(title))!
  fireEvent.click(row('模型调用'))
  expect(picked.at(-1)).toEqual({ path: ['model'], title: '模型调用', state: 'doing' })
  fireEvent.click(row('取输入'))
  expect(picked.at(-1)).toEqual({ path: ['take'], title: '取输入', state: 'walked' })
})

it('lists every stop it stopped, and says none was done when none was (C408)', () => {
  render(
    <SessionLoop
      driver={still({
        shown: {
          ...idle,
          last: {
            standing: {
              exits: [],
              shares: [],
              stopped: [
                { node: 'take', times: 1 },
                { node: 'model', times: 1 },
              ],
            },
          },
        } as never,
      })}
      ended={true}
    />,
  )
  expect(now()).toBe('官方环这一次被中断了。做完的：没有；被停下的：取输入、模型调用。')
  cleanup()
  render(<SessionLoop driver={still({ shown: { ...idle, last: undefined } as never })} ended />)
  expect(now()).toBe('官方环等你说话。')
})

it('reports again when what it sent out changes, and reports nothing of a graph it cannot read (C407, C408)', () => {
  const sent: ReadonlyMap<string, string>[] = []
  const picked: unknown[] = []
  const sending = (sessions: readonly string[], graph = loop.graph) => ({
    ...driven,
    loop: { ...loop, graph },
    standing: {
      ...standing,
      regions: [{ path: [], node: 'act', walked: [] }],
      detached: sessions.map((session, call) => ({
        node: 'act',
        call,
        reference: `r${call}`,
        session,
      })),
    },
  })
  const at = (shown: unknown) => (
    <SessionLoop
      driver={still({ shown: shown as never })}
      ended={false}
      onDispatched={map => sent.push(map)}
      onSelect={stop => picked.push(stop)}
    />
  )
  const { rerender } = render(at(sending(['ses-1'])))
  expect(sent.at(-1)).toEqual(new Map([['ses-1', '执行动作']]))
  rerender(at(sending(['ses-1', 'ses-2'])))
  expect(sent.at(-1)).toEqual(
    new Map([
      ['ses-1', '执行动作'],
      ['ses-2', '执行动作'],
    ]),
  )
  fireEvent.click(screen.getAllByRole('option').find(row => row.textContent?.includes('执行动作'))!)
  expect(picked.at(-1)).toMatchObject({ path: ['act'] })
  rerender(at(sending(['ses-1'], treeOf({ start: 'nowhere', nodes: {} }))))
  expect(screen.getByText('这张环图读不出。')).toBeTruthy()
  expect(sent.at(-1)).toEqual(new Map())
  expect(picked.at(-1)).toBeNull()
})
