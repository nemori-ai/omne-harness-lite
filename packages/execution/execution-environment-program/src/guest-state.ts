/** The two tables of `guest-modules` in the execution spec: one call, and the worker thread of one tenant. */

export type CallState = 'idle' | 'running' | 'interrupting' | 'settled'
export type CallEvent =
  | 'accept-serving'
  | 'accept-failed'
  | 'accept-draining'
  | 'answered'
  | 'threw'
  | 'deadline'
  | 'unresponsive'
  | 'unloaded'
  | 'thread-terminated'
  | 'process-stopped'
export type CallEnd = 'answered' | 'threw' | 'timed-out' | 'terminated' | 'closed' | 'unavailable'
export type CallStep =
  | Readonly<{
      state: CallState
      settle?: CallEnd
      effect?: 'set-interrupt' | 'terminate-thread' | 'drop'
    }>
  | 'unreachable'

const SAME = { same: true } as const
type Cell = CallStep | typeof SAME

const CALL: Readonly<Record<CallState, Readonly<Record<CallEvent, Cell>>>> = {
  idle: {
    'accept-serving': { state: 'running' },
    'accept-failed': { state: 'settled', settle: 'unavailable' },
    'accept-draining': { state: 'settled', settle: 'closed' },
    answered: 'unreachable',
    threw: 'unreachable',
    deadline: 'unreachable',
    unresponsive: 'unreachable',
    unloaded: SAME,
    'thread-terminated': SAME,
    'process-stopped': SAME,
  },
  running: {
    'accept-serving': 'unreachable',
    'accept-failed': 'unreachable',
    'accept-draining': 'unreachable',
    answered: { state: 'settled', settle: 'answered' },
    threw: { state: 'settled', settle: 'threw' },
    deadline: { state: 'interrupting', effect: 'set-interrupt' },
    unresponsive: 'unreachable',
    unloaded: SAME,
    'thread-terminated': { state: 'settled', settle: 'terminated' },
    'process-stopped': { state: 'settled', settle: 'terminated' },
  },
  interrupting: {
    'accept-serving': 'unreachable',
    'accept-failed': 'unreachable',
    'accept-draining': 'unreachable',
    answered: { state: 'settled', settle: 'answered' },
    threw: { state: 'settled', settle: 'timed-out' },
    deadline: SAME,
    unresponsive: { state: 'settled', settle: 'timed-out', effect: 'terminate-thread' },
    unloaded: SAME,
    'thread-terminated': { state: 'settled', settle: 'terminated' },
    'process-stopped': { state: 'settled', settle: 'terminated' },
  },
  settled: {
    'accept-serving': 'unreachable',
    'accept-failed': 'unreachable',
    'accept-draining': 'unreachable',
    answered: { state: 'settled', effect: 'drop' },
    threw: { state: 'settled', effect: 'drop' },
    deadline: SAME,
    unresponsive: SAME,
    unloaded: SAME,
    'thread-terminated': SAME,
    'process-stopped': SAME,
  },
}

export function stepCall(state: CallState, event: CallEvent): CallStep {
  const cell = CALL[state][event]
  return cell === 'unreachable' ? cell : 'same' in cell ? { state } : cell
}

export type ThreadState = 'none' | 'starting' | 'serving' | 'terminating'
export type ThreadEvent =
  | 'want'
  | 'started'
  | 'failed-to-start'
  | 'all-settled'
  | 'unresponsive'
  | 'exited'
  | 'idle-expired'
  | 'last-unloaded'
export type ThreadEffect =
  | 'start'
  | 'queue'
  | 'hand-over'
  | 'hand-queued'
  | 'fail-queued'
  | 'fail-running'
  | 'count-idle'
  | 'terminate'
export type ThreadStep =
  | Readonly<{ state: ThreadState; effects: readonly ThreadEffect[] }>
  | 'unreachable'

type ThreadCell = ThreadStep | typeof SAME | ((queued: boolean) => ThreadStep)

const THREAD: Readonly<Record<ThreadState, Readonly<Record<ThreadEvent, ThreadCell>>>> = {
  none: {
    want: { state: 'starting', effects: ['start', 'queue'] },
    started: 'unreachable',
    'failed-to-start': 'unreachable',
    'all-settled': 'unreachable',
    unresponsive: 'unreachable',
    exited: 'unreachable',
    'idle-expired': 'unreachable',
    'last-unloaded': SAME,
  },
  starting: {
    want: { state: 'starting', effects: ['queue'] },
    started: { state: 'serving', effects: ['hand-queued'] },
    'failed-to-start': { state: 'none', effects: ['fail-queued'] },
    'all-settled': 'unreachable',
    unresponsive: 'unreachable',
    exited: { state: 'none', effects: ['fail-queued'] },
    'idle-expired': 'unreachable',
    'last-unloaded': { state: 'terminating', effects: ['terminate'] },
  },
  serving: {
    want: { state: 'serving', effects: ['hand-over'] },
    started: 'unreachable',
    'failed-to-start': 'unreachable',
    'all-settled': { state: 'serving', effects: ['count-idle'] },
    unresponsive: { state: 'terminating', effects: ['terminate'] },
    exited: { state: 'none', effects: ['fail-running'] },
    'idle-expired': { state: 'terminating', effects: ['terminate'] },
    'last-unloaded': { state: 'terminating', effects: ['terminate'] },
  },
  terminating: {
    want: { state: 'terminating', effects: ['queue'] },
    started: 'unreachable',
    'failed-to-start': 'unreachable',
    'all-settled': 'unreachable',
    unresponsive: SAME,
    exited: queued =>
      queued
        ? { state: 'starting', effects: ['fail-running', 'start'] }
        : { state: 'none', effects: ['fail-running'] },
    'idle-expired': SAME,
    'last-unloaded': SAME,
  },
}

/** `queued`: calls are waiting for this thread; it only decides where a thread that exits goes next. */
export function stepThread(state: ThreadState, event: ThreadEvent, queued = false): ThreadStep {
  const cell = THREAD[state][event]
  if (cell === 'unreachable') return cell
  if (typeof cell === 'function') return cell(queued)
  return 'same' in cell ? { state, effects: [] } : cell
}
