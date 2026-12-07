// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import type { LoopView } from '../src/model/loop-machine.ts'
import { SessionLoop, SessionLoopRow } from '../src/view/session-loop.tsx'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import { OFFICIAL } from './fixtures/graphs.ts'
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
  expect(now()).toBe('官方环上一次走过的路。')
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
