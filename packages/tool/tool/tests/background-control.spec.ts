import { afterEach, describe, expect, it } from 'vitest'
import type { ControlReceipt, ToolControl } from '@omne-harness/tool-contract'
import type { Decision } from '../src/ledger-decider.ts'
import { controlIntent } from '../src/control-intent.ts'
import { decideControl, decideReleasePlaceholder } from '../src/ledger-control.ts'
import { decideSettleLost } from '../src/ledger-lost.ts'
import { decideAnswered, decideAsking, lastMarkAt } from '../src/ledger-marks.ts'
import { timerSchedules } from '../src/ledger-timers.ts'
import { taskKey } from '../src/ledger-store.ts'
import {
  admittedCallSnapshot,
  controlCommand,
  decideStop,
  runningCallSnapshot,
  STOP_OPERATION,
} from './control-decider-values.ts'
import {
  afterCommit,
  committed,
  invalidOf,
  mintOf,
  putsOf,
  replied,
  snapshotOfCall,
  suspendedCall,
  withCall,
  withState,
  type CallSnapshot,
  type Record_,
} from './resumption-decider-values.ts'
import { evidence, operationId, principalA, tenantA } from './runtime-values.ts'
import { auditQueues } from './start-values.ts'

const LIMITS = {
  concurrency: 1,
  scopeBudget: null,
  foregroundMs: 90_000,
  backgroundAfterMs: 60_000,
}

afterEach(auditQueues)

const BACKGROUND: ToolControl = { kind: 'background', otherwise: 'reject', by: 'person' }

function permitted(snapshot: CallSnapshot): CallSnapshot {
  return withCall(snapshot, record => {
    const request = record.request as Record_
    const availability = request.availability as Record_
    const definition = availability.definition as Record_
    return {
      ...record,
      request: {
        ...request,
        limits: LIMITS,
        availability: { ...availability, definition: { ...definition, backgroundAllowed: true } },
      },
    }
  })
}

function recordOf(snapshot: CallSnapshot): Record_ {
  if (snapshot.call === null) throw new Error('the snapshot has no call')
  return snapshot.call as unknown as Record_
}

function decide(
  snapshot: CallSnapshot,
  intent: ToolControl = BACKGROUND,
  changes: Record_ = {},
): Decision<ControlReceipt> {
  const decision = decideControl(snapshot, controlCommand(intent, changes), null, mintOf(snapshot))
  if (decision.kind === 'prepare-synthetic')
    throw new Error('a background control prepares no result')
  return decision
}

function callOf(decision: ReturnType<typeof committed>) {
  const [put] = putsOf(decision.writes as never, 'call')
  if (put === undefined) throw new Error('the decision wrote no call record')
  return put.call as Record_
}

function stateOf(decision: ReturnType<typeof committed>) {
  return callOf(decision).state as Record_
}

function tasksOf(decision: ReturnType<typeof committed>) {
  return putsOf(decision.writes as never, 'task').map(put => put.task as Record_)
}

function after(snapshot: CallSnapshot, decision: ReturnType<typeof committed>): CallSnapshot {
  const tasks = tasksOf(decision)
  return {
    ...withCall(snapshot, () => callOf(decision)),
    tasks: [...snapshot.tasks, ...(tasks as never[])],
  }
}

describe('background control of a call (the control intent × call state table)', () => {
  it('moves a running foreground call to the background in one commit and owes one placeholder', async () => {
    const snapshot = permitted(await runningCallSnapshot())
    const before = recordOf(snapshot).state as Record_
    const decision = committed(decide(snapshot))
    const state = stateOf(decision)
    expect(state.relation).toBe('background')
    expect(state.phase).toBe('running')
    expect(state.execution).toEqual(before.execution)
    expect(state.queue).toEqual(before.queue)
    expect(state.foreground).toMatchObject({
      kind: 'background',
      call: before.call,
      source: { kind: 'control', operation: STOP_OPERATION },
      delivery: { kind: 'pending' },
    })
    expect(decision.value.progress.kind).toBe('relation-changed')
    const tasks = tasksOf(decision)
    expect(tasks.map(task => task.kind)).toEqual(['placeholder'])
    expect(tasks[0]).toMatchObject({ state: 'pending', operation: STOP_OPERATION })
  })

  it('moves a call that has not started yet, and it keeps its place in the queue', async () => {
    const snapshot = permitted(await admittedCallSnapshot())
    const before = recordOf(snapshot).state as Record_
    const state = stateOf(committed(decide(snapshot)))
    expect(state.relation).toBe('background')
    expect(state.phase).toBe(before.phase)
    expect(state.queue).toEqual(before.queue)
  })

  it('closes the foreground clock with the elapsed time the command carries', async () => {
    const snapshot = permitted(await runningCallSnapshot())
    const timing = (recordOf(snapshot).state as Record_).timing as Record_
    expect(timing.kind).toBe('running')
    const closed = { kind: 'paused', accumulatedMs: '1200' }
    const state = stateOf(
      committed(decide(snapshot, BACKGROUND, { timing: { from: timing, closed } })),
    )
    expect(state.timing).toEqual(closed)
  })

  it('records an unknown foreground time when the command carries no closed timing for this segment', async () => {
    const snapshot = permitted(await runningCallSnapshot())
    const state = stateOf(committed(decide(snapshot)))
    expect(state.timing).toMatchObject({ kind: 'unknown', diagnostic: 'moved-to-background' })
  })

  it.each([
    [
      'the definition does not permit the background',
      (s: CallSnapshot) => s,
      'background-not-allowed',
    ],
    [
      'the call waits for an external input',
      (s: CallSnapshot) =>
        withState(permitted(s), {
          wait: {
            kind: 'resource',
            wait: 'op-c1/start/wait',
            contract: { id: 'contract', version: '1' },
            deadline: null,
            resume: evidence('resume'),
            registration: evidence('registration'),
          },
        }),
      'waiting',
    ],
  ] as const)('rejects when %s, and the call does not change', async (_name, edit, reason) => {
    const snapshot = edit(await runningCallSnapshot())
    const before = recordOf(snapshot).state as Record_
    const decision = committed(decide(snapshot))
    expect(decision.value.progress).toMatchObject({ kind: 'rejected', reason })
    const state = stateOf(decision)
    expect(state.relation).toBe('foreground')
    expect(state.foreground).toEqual(before.foreground)
    expect(tasksOf(decision)).toEqual([])
  })

  it('rejects a call that waits for a person (Ask) and keeps the wait', async () => {
    const { harness } = await suspendedCall()
    const snapshot = permitted(await snapshotOfCall(harness))
    const decision = committed(decide(snapshot))
    expect(decision.value.progress).toMatchObject({ kind: 'rejected', reason: 'ask-wait' })
    expect(stateOf(decision)).toMatchObject({ phase: 'suspended', relation: 'foreground' })
    expect(tasksOf(decision)).toEqual([])
  })

  it('answers relation-changed for a call in the background and does not move it a second time', async () => {
    const snapshot = permitted(await runningCallSnapshot())
    const first = committed(decide(snapshot))
    const moved = after(snapshot, first)
    const second = committed(
      decide(moved, BACKGROUND, { operation: operationId('background-c1-again') }),
    )
    expect(second.value.progress.kind).toBe('relation-changed')
    expect(stateOf(second).foreground).toEqual(stateOf(first).foreground)
    expect(tasksOf(second)).toEqual([])
  })

  it('answers already-ended for a settled call', async () => {
    const snapshot = withState(permitted(await runningCallSnapshot()), {
      phase: 'settled',
      execution: { kind: 'ended', evidence: evidence('ended') },
    })
    const decision = committed(decide(snapshot))
    expect(decision.value.progress.kind).toBe('already-ended')
    expect(tasksOf(decision)).toEqual([])
  })

  it('answers the receipt again for a resend of the same operation', async () => {
    const snapshot = permitted(await runningCallSnapshot())
    const first = committed(decide(snapshot))
    const recorded = {
      ...snapshot,
      operations: new Map([
        ...snapshot.operations,
        ...putsOf(first.writes as never, 'operation').map(
          put => [(put.operation as Record_).operation as string, put.operation as never] as const,
        ),
      ]),
    }
    expect(replied(decide(recorded))).toEqual({ ok: first.value })
  })
})

describe('what a background control writes', () => {
  const lastControl = (decision: ReturnType<typeof committed>) =>
    (stateOf(decision).controls as Record_[]).at(-1)

  it('appends the control with relation-changed, and the moved call waits for nothing', async () => {
    const snapshot = permitted(await runningCallSnapshot())
    const before = (recordOf(snapshot).state as Record_).controls as unknown[]
    const decision = committed(decide(snapshot))
    expect(stateOf(decision).controls).toHaveLength(before.length + 1)
    expect(lastControl(decision)).toMatchObject({
      operation: STOP_OPERATION,
      intent: BACKGROUND,
      progress: { kind: 'relation-changed' },
    })
    expect(stateOf(decision).wait).toEqual({ kind: 'none' })
  })

  it('keeps the clock of a call that has not started', async () => {
    const snapshot = permitted(await admittedCallSnapshot())
    const timing = (recordOf(snapshot).state as Record_).timing
    expect(stateOf(committed(decide(snapshot))).timing).toEqual(timing)
  })

  it.each([
    ['a rejection', (s: CallSnapshot) => s, 'rejected'],
    [
      'an ended call',
      (s: CallSnapshot) =>
        withState(permitted(s), {
          phase: 'settled',
          execution: { kind: 'ended', evidence: evidence('ended') },
        }),
      'already-ended',
    ],
  ] as const)('appends one control record for %s', async (_name, edit, kind) => {
    const snapshot = edit(await runningCallSnapshot())
    const before = (recordOf(snapshot).state as Record_).controls as unknown[]
    const decision = committed(decide(snapshot))
    expect(stateOf(decision).controls).toHaveLength(before.length + 1)
    expect(lastControl(decision)).toMatchObject({ progress: { kind } })
  })

  it('rejects a running call whose wait is an Ask as an Ask wait', async () => {
    const snapshot = withState(permitted(await runningCallSnapshot()), {
      wait: {
        kind: 'ask',
        wait: 'op-c1/start/wait',
        registration: evidence('registration'),
        resume: evidence('resume'),
        decision: null,
      },
    })
    expect(committed(decide(snapshot)).value.progress).toMatchObject({
      kind: 'rejected',
      reason: 'ask-wait',
    })
  })

  it('withdraws a call that waits for a person when the intent says otherwise withdraw', async () => {
    const { harness } = await suspendedCall()
    const snapshot = permitted(await snapshotOfCall(harness))
    const decision = committed(
      decideStop(snapshot, { kind: 'background', otherwise: 'withdraw', by: 'new-input' }),
    )
    expect(decision.value.state).toMatchObject({
      phase: 'settled',
      relation: 'foreground',
      terminal: { kind: 'interrupted', cause: { kind: 'control', withdrawn: true } },
    })
  })
})

describe('a call in the background that waits on an ask (the row the background report wait opens)', () => {
  async function waitingInBackground() {
    const { harness } = await suspendedCall()
    return withState(permitted(await snapshotOfCall(harness)), { relation: 'background' })
  }

  it('the reach of a run cancellation misses it: the wait stays open', async () => {
    const snapshot = await waitingInBackground()
    const decision = committed(
      decide(
        snapshot,
        { kind: 'withdraw', reach: 'foreground-and-unadmitted' },
        { operation: operationId('cancel-run') },
      ),
    )
    expect(decision.value.progress).toMatchObject({ kind: 'rejected', reason: 'out-of-reach' })
    expect(stateOf(decision)).toMatchObject({ phase: 'suspended', relation: 'background' })
  })

  it('a stop closes the wait and ends the call with the text the segment left', async () => {
    const snapshot = await waitingInBackground()
    const decision = committed(decideStop(snapshot, { kind: 'stop' }))
    expect(decision.value.state).toMatchObject({
      phase: 'settled',
      relation: 'background',
      terminal: { kind: 'interrupted', cause: { kind: 'control' } },
    })
  })

  it('a background intent answers relation-changed', async () => {
    const snapshot = await waitingInBackground()
    const decision = committed(decide(snapshot))
    expect(decision.value.progress.kind).toBe('relation-changed')
  })
})

describe('the public control intent', () => {
  it.each([
    [{ kind: 'background', otherwise: 'reject', by: 'person' }, true],
    [{ kind: 'background', otherwise: 'withdraw', by: 'new-input' }, true],
    [{ kind: 'background', otherwise: 'stop', by: 'limit' }, false],
    [{ kind: 'background' }, false],
    [{ kind: 'background', otherwise: 'reject' }, false],
    [{ kind: 'background', otherwise: 'reject', by: 'limit' }, false],
    [{ kind: 'background', otherwise: 'reject', by: 'person', extra: 1 }, false],
    [{ kind: 'withdraw', reach: 'all' }, true],
    [{ kind: 'withdraw', reach: 'foreground-and-unadmitted' }, true],
    [{ kind: 'withdraw', reach: 'all', extra: 1 }, false],
    [{ kind: 'withdraw', reach: 'some' }, false],
    [{ kind: 'stop', extra: 1 }, false],
    [{ kind: 1 }, false],
  ])('parses %j: %s', (intent, accepted) => {
    expect('ok' in controlIntent({ intent })).toBe(accepted)
  })
})

describe('release of the placeholder delivery', () => {
  async function moved() {
    const snapshot = permitted(await runningCallSnapshot())
    const decision = committed(decide(snapshot))
    const foreground = stateOf(decision).foreground as Record_
    const delivery = foreground.delivery as Record_
    return { snapshot: after(snapshot, decision), delivery }
  }

  function placeholderDelivery(snapshot: CallSnapshot): unknown {
    const foreground = (recordOf(snapshot).state as Record_).foreground as Record_ | null
    return foreground === null ? 'd0' : (foreground.delivery as Record_).delivery
  }

  function release(snapshot: CallSnapshot, changes: Record_ = {}, on: CallSnapshot = snapshot) {
    const consumer = (recordOf(snapshot).request as Record_).consumer
    const command = {
      principal: principalA,
      tenant: tenantA,
      call: recordOf(snapshot).call,
      operation: operationId('release-placeholder-c1'),
      inputDigest: 'digest-release',
      delivery: placeholderDelivery(snapshot),
      consumer,
      evidence: { kind: 'retained', custody: evidence('custody', 'consumer') },
      ...changes,
    }
    return decideReleasePlaceholder(on, command as never, mintOf(on))
  }

  it('releases a pending placeholder and drops its task', async () => {
    const { snapshot } = await moved()
    const decision = committed(release(snapshot))
    expect(decision.value.kind).toBe('released')
    expect(stateOf(decision).foreground).toMatchObject({ delivery: { kind: 'released' } })
    const deleted = decision.writes.flatMap(write => (write.kind === 'delete' ? [write.key] : []))
    expect(deleted).toContain(taskKey({ kind: 'placeholder', operation: STOP_OPERATION }))
  })

  it('answers the released delivery again once it is released', async () => {
    const { snapshot } = await moved()
    const first = committed(release(snapshot))
    const released = withCall(snapshot, () => callOf(first))
    expect(replied(release(released))).toEqual({ ok: first.value })
  })

  it('refuses another delivery identity and a call without a placeholder', async () => {
    const { snapshot } = await moved()
    expect(replied(release(snapshot, { delivery: 'd9' }))).toEqual(
      invalidOf('delivery', 'mismatch'),
    )
    expect(replied(release(permitted(await runningCallSnapshot())))).toEqual(
      invalidOf('placeholder', 'none'),
    )
  })
  it('refuses an unknown call, another consumer and evidence of another owner', async () => {
    const { snapshot } = await moved()
    const consumer = (recordOf(snapshot).request as Record_).consumer as Record_
    expect(replied(release(snapshot, {}, { ...snapshot, call: null }))).toEqual(
      invalidOf('call', 'unknown-call'),
    )
    expect(
      replied(
        release(snapshot, {
          consumer: { ...consumer, position: 'other' },
          evidence: { kind: 'retained', custody: evidence('custody', 'consumer') },
        }),
      ),
    ).toEqual(invalidOf('consumer', 'mismatch'))
    expect(
      replied(
        release(snapshot, { evidence: { kind: 'retained', custody: evidence('custody', 'x') } }),
      ),
    ).toEqual(invalidOf('evidence.custody.owner', 'owner-mismatch'))
  })

  it('records the release as an operation, and a resend recalls it while other input conflicts', async () => {
    const { snapshot } = await moved()
    const first = committed(release(snapshot))
    const [operation] = putsOf(first.writes as never, 'operation')
    if (operation === undefined) throw new Error('the release wrote no operation record')
    expect((operation.operation as Record_).receipt).toEqual({
      kind: 'release-placeholder',
      delivery: first.value,
    })
    const recorded = afterCommit(snapshot, first.writes as never)
    expect(replied(release(recorded))).toEqual({ ok: first.value })
    expect(replied(release(recorded, { inputDigest: 'digest-other' }))).toMatchObject({
      failure: { kind: 'conflict' },
    })
  })

  it('mints the release evidence as a delivery fact that names its handoff', async () => {
    const { snapshot } = await moved()
    const one = committed(release(snapshot)).value
    const other = committed(
      release(snapshot, {
        evidence: { kind: 'retained', custody: evidence('custody-2', 'consumer') },
      }),
    ).value
    expect(one.evidence.record.startsWith('delivery:')).toBe(true)
    expect(one.evidence.digest).not.toBe(other.evidence.digest)
  })

  it('commits without a task delete when the placeholder task is already gone', async () => {
    const { snapshot } = await moved()
    const bare = { ...snapshot, tasks: snapshot.tasks.filter(task => task.kind !== 'placeholder') }
    const decision = committed(release(bare))
    expect(decision.writes.map(write => write.kind)).toEqual(['put', 'put'])
  })
})

describe('a withdraw of a call in the background (the background row of the control table)', () => {
  const WITHDRAW_ALL: ToolControl = { kind: 'withdraw', reach: 'all' }
  const WITHDRAW_FOREGROUND: ToolControl = { kind: 'withdraw', reach: 'foreground-and-unadmitted' }
  async function backgrounded() {
    const snapshot = permitted(await runningCallSnapshot())
    return after(snapshot, committed(decide(snapshot)))
  }

  it('withdraw all sends a stop to a running background call and leaves its original result to come', async () => {
    const moved = await backgrounded()
    const decision = committed(
      decide(moved, WITHDRAW_ALL, { operation: operationId('withdraw-c1') }),
    )
    expect(decision.value.progress.kind).toBe('pending')
    expect(tasksOf(decision).map(task => task.kind)).toEqual(['stop'])
    expect(stateOf(decision)).toMatchObject({ relation: 'background', phase: 'running' })
  })

  it('withdraw of the foreground and the unadmitted is out of reach for a background call and changes nothing', async () => {
    const moved = await backgrounded()
    const decision = committed(
      decide(moved, WITHDRAW_FOREGROUND, { operation: operationId('withdraw-c1') }),
    )
    expect(decision.value.progress).toMatchObject({ kind: 'rejected', reason: 'out-of-reach' })
    expect(tasksOf(decision)).toEqual([])
    expect(stateOf(decision)).toMatchObject({ relation: 'background', phase: 'running' })
  })

  it('a withdraw of a settled background call answers already-ended, whatever its reach', async () => {
    const moved = await backgrounded()
    const settled = withState(moved, {
      phase: 'settled',
      execution: { kind: 'ended', evidence: evidence('ended') },
    })
    for (const intent of [WITHDRAW_ALL, WITHDRAW_FOREGROUND]) {
      const decision = committed(decide(settled, intent, { operation: operationId('withdraw-c1') }))
      expect(decision.value.progress.kind).toBe('already-ended')
      expect(tasksOf(decision)).toEqual([])
    }
  })

  it('withdraw all of a background call that has not started excludes its start and ends it interrupted, and the foreground reach still misses it', async () => {
    const snapshot = permitted(await admittedCallSnapshot())
    const moved = after(snapshot, committed(decide(snapshot)))
    const ended = committed(
      decideStop(moved, WITHDRAW_ALL, { operation: operationId('withdraw-c1') }),
    )
    expect(ended.value.progress.kind).toBe('stopped')
    expect(stateOf(ended)).toMatchObject({
      phase: 'settled',
      relation: 'background',
      execution: { kind: 'not-started' },
      effect: { kind: 'not-occurred' },
      terminal: { kind: 'interrupted', cause: { kind: 'control', withdrawn: true } },
      foreground: { kind: 'background' },
    })
    const missed = committed(
      decide(moved, WITHDRAW_FOREGROUND, { operation: operationId('withdraw-c1') }),
    )
    expect(missed.value.progress).toMatchObject({ kind: 'rejected', reason: 'out-of-reach' })
  })

  it('a withdraw of a background call that settled without ever starting answers already-ended and sends no stop', async () => {
    const snapshot = permitted(await admittedCallSnapshot())
    const settled = withState(after(snapshot, committed(decide(snapshot))), {
      phase: 'settled',
      execution: { kind: 'not-started' },
    })
    const decision = committed(
      decide(settled, WITHDRAW_ALL, { operation: operationId('withdraw-c1') }),
    )
    expect(decision.value.progress.kind).toBe('already-ended')
    expect(tasksOf(decision)).toEqual([])
  })
})

describe('a withdraw or stop of a foreground call (the foreground rows of the control table)', () => {
  const WITHDRAW_ALL: ToolControl = { kind: 'withdraw', reach: 'all' }
  const WITHDRAW_FOREGROUND: ToolControl = { kind: 'withdraw', reach: 'foreground-and-unadmitted' }
  const deletedKeys = (decision: ReturnType<typeof committed>) =>
    (decision.writes as readonly Record_[]).flatMap(write =>
      write.kind === 'delete' ? [String(write.key)] : [],
    )

  it('a withdraw of a running foreground call gives the foreground an interrupted final now and still asks the execution to stop', async () => {
    const snapshot = await runningCallSnapshot()
    const before = recordOf(snapshot).state as Record_
    for (const intent of [WITHDRAW_ALL, WITHDRAW_FOREGROUND]) {
      const decision = committed(
        decideStop(snapshot, intent, { operation: operationId('withdraw-c1') }),
      )
      const state = stateOf(decision)
      expect(state).toMatchObject({
        phase: 'settled',
        relation: 'foreground',
        foreground: { kind: 'final' },
        terminal: { kind: 'interrupted', cause: { kind: 'control', withdrawn: true } },
        effect: { kind: 'unknown', diagnostic: 'withdrawn-execution-still-running' },
      })
      expect(state.execution).toEqual(before.execution)
      expect(state.queue).toEqual(before.queue)
      expect(state.wait).toEqual({ kind: 'none' })
      expect(state.timing).toMatchObject({ kind: 'unknown', diagnostic: 'withdrawn' })
      expect((state.controls as Record_[]).at(-1)).toMatchObject({
        intent,
        progress: { kind: 'pending' },
      })
      expect(decision.value.progress).toEqual({
        kind: 'pending',
        diagnostic: 'stop-not-dispatched',
      })
      expect(
        tasksOf(decision)
          .map(task => task.kind)
          .sort(),
      ).toEqual(['deliver', 'stop'])
    }
  })

  it('a withdrawn call whose execution is then lost ends the execution and gives back its queue position, keeping its terminal', async () => {
    const snapshot = await runningCallSnapshot()
    const withdrawn = after(
      snapshot,
      committed(decideStop(snapshot, WITHDRAW_ALL, { operation: operationId('withdraw-c1') })),
    )
    const before = recordOf(withdrawn).state as Record_
    const continuity = evidence('continuity')
    const command = controlCommand(
      { kind: 'stop' },
      {
        operation: operationId('lost-c1'),
        continuity,
        inputDigest: 'digest-lost',
      },
    )
    const decision = committed(
      decideSettleLost(withdrawn, command as never, null, mintOf(withdrawn)) as never,
    )
    const state = stateOf(decision)
    expect(state).toMatchObject({
      phase: 'settled',
      terminal: before.terminal,
      foreground: before.foreground,
      execution: { kind: 'lost', evidence: continuity },
    })
    expect((state.queue as Record_).kind).not.toBe('held')
    expect(tasksOf(decision).map(task => task.kind)).toContain('queue')
    const receipts = (decision.writes as readonly Record_[]).flatMap(write => {
      const record = write.record as Record_ | undefined
      return write.kind === 'put' && record?.kind === 'operation'
        ? [((record.operation as Record_).receipt as Record_).kind]
        : []
    })
    expect(receipts).toEqual(['settle-lost'])
    const stops = withdrawn.tasks.filter(task => (task as Record_).kind === 'stop')
    expect(stops).toHaveLength(1)
    expect(deletedKeys(decision)).toContain(taskKey(stops[0] as never))
  })

  it('a background that cannot move withdraws the foreground when it says otherwise withdraw', async () => {
    const snapshot = await runningCallSnapshot()
    const decision = committed(
      decideStop(snapshot, { kind: 'background', otherwise: 'withdraw', by: 'new-input' }),
    )
    expect(stateOf(decision)).toMatchObject({
      phase: 'settled',
      relation: 'foreground',
      terminal: { kind: 'interrupted', cause: { kind: 'control', withdrawn: true } },
    })
    expect(tasksOf(decision).map(task => task.kind)).toContain('stop')
  })

  it.each([
    [{ kind: 'stop' } as ToolControl, false],
    [WITHDRAW_ALL, true],
    [WITHDRAW_FOREGROUND, true],
  ])(
    '%j of a foreground call that has not started excludes the start, and the call ends interrupted without an effect',
    async (intent, withdrawn) => {
      const snapshot = await admittedCallSnapshot()
      const decision = committed(decideStop(snapshot, intent))
      expect(decision.value.progress.kind).toBe('stopped')
      expect(stateOf(decision)).toMatchObject({
        phase: 'settled',
        relation: 'foreground',
        foreground: { kind: 'final' },
        execution: { kind: 'not-started' },
        effect: { kind: 'not-occurred' },
        terminal: { kind: 'interrupted', cause: { kind: 'control', withdrawn } },
      })
      expect(tasksOf(decision).some(task => task.kind === 'stop')).toBe(false)
      const owed = snapshot.tasks
        .filter(task => ['queue', 'prepare', 'start'].includes((task as Record_).kind as string))
        .map(task => taskKey(task as never))
      expect(deletedKeys(decision)).toEqual(expect.arrayContaining(owed))
    },
  )
})

describe('the foreground timers (threshold and foreground limit)', () => {
  const request = (limits: Record_) => ({
    limits: { concurrency: 1, scopeBudget: null, ...limits },
  })
  const NOW = '2026-11-16T21:00:00.000Z'
  const RUNNING_400 = { kind: 'running', accumulatedMs: '400', segment: {} } as never

  it('schedules one due entry for each limit the request fixed, after the foreground time still left', () => {
    expect(
      timerSchedules(
        request({ backgroundAfterMs: 1000, foregroundMs: 5000 }) as never,
        RUNNING_400,
        NOW as never,
      ),
    ).toEqual([
      { kind: 'schedule', key: 'timer:threshold', dueAt: '2026-11-16T21:00:00.600Z' },
      { kind: 'schedule', key: 'timer:foreground-limit', dueAt: '2026-11-16T21:00:04.600Z' },
    ])
    expect(
      timerSchedules(
        request({ backgroundAfterMs: null, foregroundMs: 100 }) as never,
        RUNNING_400,
        NOW as never,
      ),
    ).toEqual([{ kind: 'schedule', key: 'timer:foreground-limit', dueAt: NOW }])
    expect(
      timerSchedules(
        request({ backgroundAfterMs: null, foregroundMs: null }) as never,
        RUNNING_400,
        NOW as never,
      ),
    ).toEqual([])
    expect(
      timerSchedules(
        request({ backgroundAfterMs: 1000, foregroundMs: 5000 }) as never,
        { kind: 'paused', accumulatedMs: '0' },
        NOW as never,
      ),
    ).toEqual([])
    expect(
      timerSchedules(
        request({ backgroundAfterMs: 1000, foregroundMs: 5000 }) as never,
        RUNNING_400,
        null,
      ),
    ).toEqual([])
  })

  it('a threshold moves a call that may move with a placeholder whose source is the threshold', async () => {
    const decision = committed(
      decide(
        permitted(await runningCallSnapshot()),
        { kind: 'background', otherwise: 'reject', by: 'limit' },
        { origin: 'threshold' },
      ),
    )
    const placeholder = tasksOf(decision).find(task => task.kind === 'placeholder')
    expect(placeholder).toMatchObject({ source: { kind: 'threshold', afterMs: 60_000 } })
    expect(stateOf(decision)).toMatchObject({
      relation: 'background',
      foreground: { kind: 'background', source: { kind: 'threshold', afterMs: 60_000 } },
    })
  })

  it('a foreground limit moves a call that may move with a placeholder whose source is the limit', async () => {
    const decision = committed(
      decide(
        permitted(await runningCallSnapshot()),
        { kind: 'background', otherwise: 'stop', by: 'limit' },
        { origin: 'foreground-limit' },
      ),
    )
    expect(tasksOf(decision).find(task => task.kind === 'placeholder')).toMatchObject({
      source: { kind: 'foreground-limit', afterMs: 90_000 },
    })
  })

  it('a foreground limit ends the foreground of a call that cannot move: interrupted by the limit now, the execution asked to stop', async () => {
    const snapshot = await runningCallSnapshot()
    const decision = committed(
      decideStop(
        snapshot,
        { kind: 'background', otherwise: 'stop', by: 'limit' },
        { origin: 'foreground-limit' },
      ),
    )
    expect(stateOf(decision)).toMatchObject({
      phase: 'settled',
      relation: 'foreground',
      foreground: { kind: 'final' },
      terminal: { kind: 'interrupted', cause: { kind: 'foreground-limit' } },
      execution: (recordOf(snapshot).state as Record_).execution,
    })
    expect(
      tasksOf(decision)
        .map(task => task.kind)
        .sort(),
    ).toEqual(['deliver', 'stop'])
  })

  it('tells the model why the foreground ended: the time limit, or a withdraw', async () => {
    const snapshot = await runningCallSnapshot()
    const closedResultOf = (intent: ToolControl, changes: Record_) => {
      const first = decideControl(snapshot, controlCommand(intent, changes), null, mintOf(snapshot))
      if (first.kind !== 'prepare-synthetic' || !('closedResult' in first.need))
        throw new Error('no synthetic result was asked for')
      return first.need.closedResult
    }
    const limit = closedResultOf(
      { kind: 'background', otherwise: 'stop', by: 'limit' },
      { origin: 'foreground-limit' },
    )
    // The words the model reads name the terminal the call got: interrupted, by the limit.
    expect(limit).toMatch(/passed the longest time.*check before you make it again/u)
    expect(limit).not.toMatch(/placeholder|background/u)
    expect(closedResultOf({ kind: 'withdraw', reach: 'all' }, {})).toMatch(
      /ended while it was running.*check before you make it again/u,
    )
  })

  it('a move to the background and a settlement both drop the timers of the call', async () => {
    const timers = [
      { kind: 'unschedule', key: 'timer:threshold' },
      { kind: 'unschedule', key: 'timer:foreground-limit' },
    ]
    const moved = committed(decide(permitted(await runningCallSnapshot())))
    expect(moved.writes).toEqual(expect.arrayContaining(timers))
    const withdrawn = committed(
      decideStop(await runningCallSnapshot(), { kind: 'withdraw', reach: 'all' }),
    )
    expect(withdrawn.writes).toEqual(expect.arrayContaining(timers))
  })
})

describe('TL-89 a program whose call is in the background', () => {
  /** A call in the background with a table: one position waits in front of its program, one went to the background. */
  async function program(): Promise<CallSnapshot> {
    const snapshot = permitted(await runningCallSnapshot())
    const moved = after(snapshot, committed(decide(snapshot)))
    const handed = (ordinal: number, background: boolean) =>
      [ordinal, { ordinal, state: 'handed', background }] as const
    return {
      ...moved,
      program: { phase: 'open' },
      positions: new Map([handed(1, false), handed(2, true)]),
    } as never
  }
  const tableOf = (decision: ReturnType<typeof committed>) =>
    putsOf(decision.writes as never, 'program').map(put => put.program as Record_)
  const cut = [
    { ordinal: 1, relation: 'foreground' },
    { ordinal: 2, relation: 'background' },
  ]

  it('is out of reach of a withdrawal of the foreground: no stop is sent and its table gets no barrier', async () => {
    const decision = committed(
      decide(
        await program(),
        { kind: 'withdraw', reach: 'foreground-and-unadmitted' },
        { operation: operationId('withdraw-c1') },
      ),
    )
    expect(decision.value.progress).toMatchObject({ kind: 'rejected', reason: 'out-of-reach' })
    expect(tasksOf(decision)).toEqual([])
    expect(tableOf(decision)).toEqual([])
  })

  it.each([
    [{ kind: 'stop' }, 'stopped'],
    [{ kind: 'withdraw', reach: 'all' }, 'withdrawn'],
  ] as const)(
    '%j reaches it: the stop is sent and its table closes for every position',
    async (intent, cause) => {
      const decision = committed(
        decide(await program(), intent, { operation: operationId('end-c1') }),
      )
      expect(tasksOf(decision).map(task => task.kind)).toEqual(['stop'])
      expect(tableOf(decision)).toEqual([{ phase: 'closing', fence: { reach: 'all', cause, cut } }])
    },
  )
})

describe('TL-87 a program with a position that waits on a person', () => {
  /** A running foreground call that may go to the background, with two positions handed off. */
  async function program(asking: boolean): Promise<CallSnapshot> {
    const snapshot = permitted(await runningCallSnapshot())
    const handed = (ordinal: number, more: Record_) =>
      [ordinal, { ordinal, state: 'handed', background: false, ...more }] as const
    return {
      ...snapshot,
      program: { phase: 'open' },
      positions: new Map([handed(1, asking ? { asking: true } : {}), handed(2, {})]),
    } as never
  }
  const positionsOf = (decision: ReturnType<typeof committed>) =>
    putsOf(decision.writes as never, 'position').map(put => put.position as Record_)

  it('does not move to the background: the control is rejected and names the reason', async () => {
    const decision = committed(decide(await program(true)))
    expect(decision.value.progress).toMatchObject({ kind: 'rejected', reason: 'asking-below' })
    expect(stateOf(decision)).toMatchObject({ relation: 'foreground', phase: 'running' })
    expect(tasksOf(decision)).toEqual([])
  })

  it('moves once no position waits on a person any more', async () => {
    const decision = committed(decide(await program(false)))
    expect(decision.value.progress.kind).toBe('relation-changed')
    expect(stateOf(decision)).toMatchObject({ relation: 'background' })
  })

  it.each([
    [{ kind: 'stop' }],
    [{ kind: 'withdraw', reach: 'all' }],
    [{ kind: 'withdraw', reach: 'foreground-and-unadmitted' }],
  ] as const)('%j ends it all the same, and clears the mark in the same commit', async intent => {
    const decision = committed(decideStop(await program(true), intent))
    expect(positionsOf(decision)).toEqual([{ ordinal: 1, state: 'handed', background: false }])
  })

  describe('its foreground time', () => {
    const LIMIT = 60_000
    const segment = {
      operation: operationId('asked-1'),
      source: 'test-clock',
      epoch: '1',
      marker: evidence('segment-2'),
    }
    const resume = { segment, now: '2026-01-01T00:00:10.000Z' } as never
    /** The program with the threshold set, and what its running segment closes to. */
    async function timed() {
      const snapshot = withCall(await program(false), record => {
        const request = record.request as Record_
        return {
          ...record,
          request: {
            ...request,
            limits: { ...(request.limits as Record_), backgroundAfterMs: LIMIT },
          },
        }
      })
      const timing = (snapshot.call as unknown as { state: { timing: Record_ } }).state.timing
      expect(timing.kind).toBe('running')
      return {
        snapshot,
        close: { from: timing, closed: { kind: 'paused', accumulatedMs: '1500' } },
      }
    }
    /** The snapshot after a decision on positions: its call and its positions as written. */
    const next = (snapshot: CallSnapshot, decision: ReturnType<typeof committed>): CallSnapshot => {
      const positions = new Map(snapshot.positions as Map<number, unknown>)
      for (const position of positionsOf(decision))
        positions.set(position.ordinal as number, position)
      const [call] = putsOf(decision.writes as never, 'call')
      return {
        ...(call === undefined ? snapshot : withCall(snapshot, () => call.call as Record_)),
        positions,
      } as never
    }
    const timingOf = (decision: ReturnType<typeof committed>) =>
      putsOf(decision.writes as never, 'call').map(
        put => ((put.call as Record_).state as Record_).timing,
      )
    const timers = (decision: ReturnType<typeof committed>, kind: string) =>
      (decision.writes as readonly Record_[]).filter(write => write.kind === kind)

    it('stops with the first mark and loses its timers; a second mark changes nothing of it', async () => {
      const { snapshot, close } = await timed()
      const first = committed(decideAsking(snapshot, 1, mintOf(snapshot), close as never))
      expect(timingOf(first)).toEqual([{ kind: 'paused', accumulatedMs: '1500' }])
      expect(timers(first, 'unschedule').map(write => write.key)).toEqual([
        'timer:threshold',
        'timer:foreground-limit',
      ])
      const marked = next(snapshot, first)
      const second = committed(decideAsking(marked, 2, mintOf(marked), close as never))
      expect(timingOf(second)).toEqual([])
      expect(timers(second, 'unschedule')).toEqual([])
    })

    it('is not known once the segment it closed is not the one the call has', async () => {
      const { snapshot } = await timed()
      const stale = { from: { kind: 'running', accumulatedMs: '9' }, closed: { kind: 'paused' } }
      const marked = committed(decideAsking(snapshot, 1, mintOf(snapshot), stale as never))
      expect(timingOf(marked)).toMatchObject([
        { kind: 'unknown', diagnostic: 'asking-elapsed-unavailable' },
      ])
      const none = committed(decideAsking(snapshot, 1, mintOf(snapshot)))
      expect(timingOf(none)).toMatchObject([{ kind: 'unknown' }])
    })

    it('runs again only with the last answer, on the new segment, with the time that is left on its timers', async () => {
      const { snapshot, close } = await timed()
      let now = next(
        snapshot,
        committed(decideAsking(snapshot, 1, mintOf(snapshot), close as never)),
      )
      now = next(now, committed(decideAsking(now, 2, mintOf(now), close as never)))
      const one = committed(decideAnswered(now, 1, mintOf(now), resume))
      expect(timingOf(one)).toEqual([])
      expect(timers(one, 'schedule')).toEqual([])
      now = next(now, one)
      const last = committed(decideAnswered(now, 2, mintOf(now), resume))
      expect(timingOf(last)).toEqual([{ kind: 'running', accumulatedMs: '1500', segment }])
      expect(timers(last, 'schedule')).toEqual([
        { kind: 'schedule', key: 'timer:threshold', dueAt: '2026-01-01T00:01:08.500Z' },
        { kind: 'schedule', key: 'timer:foreground-limit', dueAt: '2026-01-01T00:01:38.500Z' },
      ])
    })

    it('stays stopped when no segment could be begun, and when the answer is for a position that never asked', async () => {
      const { snapshot, close } = await timed()
      const now = next(
        snapshot,
        committed(decideAsking(snapshot, 1, mintOf(snapshot), close as never)),
      )
      const noClock = committed(decideAnswered(now, 1, mintOf(now)))
      expect(timingOf(noClock)).toEqual([])
      const unasked = replied(decideAnswered(snapshot, 2, mintOf(snapshot), resume))
      expect(unasked).toMatchObject({ ok: { ordinal: 2, state: 'handed' } })
    })

    it('stays stopped for a call that no longer runs in front, and the last mark counts only on a stopped call in front', async () => {
      const { snapshot, close } = await timed()
      const now = next(
        snapshot,
        committed(decideAsking(snapshot, 1, mintOf(snapshot), close as never)),
      )
      expect([lastMarkAt(now, 1), lastMarkAt(now, 2), lastMarkAt(snapshot, 1)]).toEqual([
        true,
        false,
        false,
      ])
      const unknown = next(snapshot, committed(decideAsking(snapshot, 1, mintOf(snapshot))))
      expect(lastMarkAt(unknown, 1)).toBe(false)
      const stateOf = (record: Record_) => record.state as Record_
      const gone = [
        withCall(now, record => ({
          ...record,
          state: { ...stateOf(record), relation: 'background' },
        })),
        withCall(now, record => ({ ...record, state: { ...stateOf(record), phase: 'settled' } })),
      ]
      for (const one of gone) {
        expect(lastMarkAt(one, 1)).toBe(false)
        const answered = committed(decideAnswered(one, 1, mintOf(one), resume))
        expect(timingOf(answered)).toEqual([])
        expect(timers(answered, 'schedule')).toEqual([])
      }
    })

    it('starts again with an answer that finds the mark already gone, as a position that was released leaves it', async () => {
      const { snapshot, close } = await timed()
      const marked = next(
        snapshot,
        committed(decideAsking(snapshot, 1, mintOf(snapshot), close as never)),
      )
      const positions = new Map(marked.positions as Map<number, unknown>)
      positions.set(1, { ordinal: 1, state: 'handed', background: false })
      const released = { ...marked, positions } as never as CallSnapshot
      const answered = committed(decideAnswered(released, 1, mintOf(released), resume))
      expect(positionsOf(answered)).toEqual([])
      expect(timingOf(answered)).toEqual([{ kind: 'running', accumulatedMs: '1500', segment }])
    })
  })
})
