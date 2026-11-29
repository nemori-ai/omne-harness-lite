import { describe, expect, it } from 'vitest'
import {
  stepCall,
  stepThread,
  type CallEvent,
  type CallState,
  type ThreadEvent,
  type ThreadState,
} from '../src/guest-state.ts'

const CALL_EVENTS: readonly CallEvent[] = [
  'accept-serving',
  'accept-failed',
  'accept-draining',
  'answered',
  'threw',
  'deadline',
  'unresponsive',
  'unloaded',
  'thread-terminated',
  'process-stopped',
]

// The rows of the spec's table of one call, cell by cell: `=` is unchanged, `x` unreachable.
const CALL_ROWS: Readonly<Record<CallState, readonly string[]>> = {
  idle: ['running', 'settled:unavailable', 'settled:closed', 'x', 'x', 'x', 'x', '=', '=', '='],
  running: [
    'x',
    'x',
    'x',
    'settled:answered',
    'settled:threw',
    'interrupting!set-interrupt',
    'x',
    '=',
    'settled:terminated',
    'settled:terminated',
  ],
  interrupting: [
    'x',
    'x',
    'x',
    'settled:answered',
    'settled:timed-out',
    '=',
    'settled:timed-out!terminate-thread',
    '=',
    'settled:terminated',
    'settled:terminated',
  ],
  settled: ['x', 'x', 'x', 'settled!drop', 'settled!drop', '=', '=', '=', '=', '='],
}

function written(state: CallState, cell: string) {
  if (cell === 'x') return 'unreachable'
  if (cell === '=') return { state }
  const [head = '', effect] = cell.split('!')
  const [next, settle] = head.split(':')
  return {
    state: next,
    ...(settle === undefined ? {} : { settle }),
    ...(effect === undefined ? {} : { effect }),
  }
}

describe('one call of a guest: every cell of the table', () => {
  for (const [state, row] of Object.entries(CALL_ROWS) as [CallState, readonly string[]][])
    for (const [at, event] of CALL_EVENTS.entries())
      it(`${state} × ${event}`, () => {
        expect(stepCall(state, event)).toEqual(written(state, row[at] ?? ''))
      })
})

const THREAD_EVENTS: readonly ThreadEvent[] = [
  'want',
  'started',
  'failed-to-start',
  'all-settled',
  'unresponsive',
  'exited',
  'idle-expired',
  'last-unloaded',
]

const THREAD_ROWS: Readonly<Record<ThreadState, readonly string[]>> = {
  none: ['starting!start,queue', 'x', 'x', 'x', 'x', 'x', 'x', '='],
  starting: [
    'starting!queue',
    'serving!hand-queued',
    'none!fail-queued',
    'x',
    'x',
    'none!fail-queued',
    'x',
    'terminating!terminate',
  ],
  serving: [
    'serving!hand-over',
    'x',
    'x',
    'serving!count-idle',
    'terminating!terminate',
    'none!fail-running',
    'terminating!terminate',
    'terminating!terminate',
  ],
  terminating: ['terminating!queue', 'x', 'x', 'x', '=', 'none!fail-running', '=', '='],
}

function threadWritten(state: ThreadState, cell: string) {
  if (cell === 'x') return 'unreachable'
  if (cell === '=') return { state, effects: [] }
  const [next, effects = ''] = cell.split('!')
  return { state: next, effects: effects.split(',') }
}

describe('the thread of one tenant: every cell of the table', () => {
  for (const [state, row] of Object.entries(THREAD_ROWS) as [ThreadState, readonly string[]][])
    for (const [at, event] of THREAD_EVENTS.entries())
      it(`${state} × ${event}`, () => {
        expect(stepThread(state, event)).toEqual(threadWritten(state, row[at] ?? ''))
      })

  it('a thread that exits while it ends starts again when calls are waiting for it', () => {
    expect(stepThread('terminating', 'exited', true)).toEqual({
      state: 'starting',
      effects: ['fail-running', 'start'],
    })
  })
})
