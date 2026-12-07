// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import type { LoopView } from '../src/model/loop-machine.ts'
import { SessionLoop } from '../src/view/session-loop.tsx'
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
