// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  BackgroundCallItem,
  BackgroundCallsStore,
  BackgroundCallsView,
} from '../src/model/background-calls.ts'
import { HandedWork } from '../src/view/background-pane.tsx'
import './fixtures/dom.ts'

afterEach(cleanup)

const item = (id: string, intent: string, extra: Partial<BackgroundCallItem> = {}) =>
  ({
    id,
    producer: { kind: 'tool', call: `ref-${id}` },
    label: { intent, tool: 'Shell', command: 'execute', preview: '' },
    source: 'launched',
    status: 'running',
    stop: null,
    lastLine: null,
    ...extra,
  }) as BackgroundCallItem

/** A background list the case changes, as polls would bring it. */
function listOf(calls: readonly BackgroundCallItem[]) {
  let view: BackgroundCallsView = { kind: 'listed', calls }
  const listeners = new Set<() => void>()
  const store = {
    read: () => view,
    subscribe: (_tenant: string, _session: string, listener: () => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  } as unknown as BackgroundCallsStore
  const change = (next: readonly BackgroundCallItem[]) =>
    act(() => {
      view = { kind: 'listed', calls: next }
      for (const listener of listeners) listener()
    })
  return { store, change }
}

const CALL = item('live', '通话', { producer: { kind: 'tool', call: 'call-1' } } as never)

describe('what the call handed to the background', () => {
  it('on the bar: one line for the first still going, how many there are, and nothing for the call itself', () => {
    const { store, change } = listOf([CALL])
    render(<HandedWork store={store} tenant="t" session="s" own="call-1" at="bar" />)
    const alone = document.body.textContent
    change([CALL, item('a', '读 note.txt'), item('b', '跑测试')])
    expect([alone, screen.getByRole('button').textContent]).toEqual(['', '后台：读 note.txt 等 2 件'])
  })

  it('on the stage: a row each, going or ended; one that left the list stays as ended', () => {
    const { store, change } = listOf([CALL, item('a', '读 note.txt')])
    render(<HandedWork store={store} tenant="t" session="s" own="call-1" at="stage" />)
    const rows = () =>
      screen.getAllByRole('listitem').map(row => [row.getAttribute('data-status'), row.textContent])
    const going = rows()
    change([CALL])
    expect([going, rows()]).toEqual([
      [['running', '读 note.txt处理中']],
      [['gone', '读 note.txt已结束']],
    ])
  })

  it('on the stage with nothing handed over yet: says so in one quiet line', () => {
    const { store } = listOf([CALL])
    render(<HandedWork store={store} tenant="t" session="s" own="call-1" at="stage" />)
    expect(document.body.textContent).toEqual('还没有交出的事')
  })
})
