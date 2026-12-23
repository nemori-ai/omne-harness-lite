import { afterEach, describe, expect, it } from 'vitest'
import type { ToolControl } from '@omne-harness/tool-contract'
import { succeed } from '@omne-harness/operation-result'
import { asking, askingAuthor, checkpointBinding, scriptedBridge } from './checkpoint-values.ts'
import { decideStop } from './control-decider-values.ts'
import {
  FIRST,
  committed,
  settle,
  snapshotOfCall,
  withCall,
  type CallSnapshot,
  type Record_,
} from './resumption-decider-values.ts'
import { evidence } from './runtime-values.ts'
import { askContract } from './scope-values.ts'
import { admitCall, auditQueues, startHarness, testAuthority } from './start-values.ts'

afterEach(auditQueues)

type Opened = 'waits' | undefined
type Stage = 'opening' | 'open'

/** A call suspended on an ask; its resumed segment never ends. */
async function suspend(background: Opened) {
  const contract = askContract(1_024, 'some-wait', background)
  const authority = testAuthority()
  const author = askingAuthor(
    () => Promise.resolve(asking('{"waiting":true}', 'go on?', contract)),
    () => new Promise(() => undefined),
  )
  const bridge = scriptedBridge('registers')
  const checkpoint = checkpointBinding(authority, author)
  const released = { kind: 'released', evidence: evidence('environment-released') } as const
  const harness = startHarness({
    authority,
    bindingsPort: () => checkpoint.bindings,
    decisions: bridge,
    driverRetryDelayMs: 5,
    environmentsPort: base =>
      Object.assign(base, {
        release: () => Promise.resolve(succeed(released)),
        inspectRelease: () => Promise.resolve(succeed(released)),
      }),
  })
  await admitCall(harness, 'c1')
  await harness.drive('c1')
  await settle(harness)
  return { harness, bridge }
}

/** Reads the suspended call back with the background its definition allows. */
async function waiting(background: Opened, allowed = true) {
  const { harness } = await suspend(background)
  return withCall(await snapshotOfCall(harness), record => {
    const request = record.request as Record_
    const availability = request.availability as Record_
    const definition = { ...(availability.definition as Record_), backgroundAllowed: allowed }
    return { ...record, request: { ...request, availability: { ...availability, definition } } }
  })
}

/** The window between the suspension and the registration of its wait: the state names no wait yet. */
function at(stage: Stage, snapshot: CallSnapshot): CallSnapshot {
  if (stage === 'open') return snapshot
  const waits = new Map(
    [...snapshot.waits].map(([key, saved]) => {
      const { intent } = saved.record
      return [key, { ...saved, record: { intent, phase: 'opening', operation: 'op-c1/ensure' } }]
    }),
  )
  return {
    ...withCall(snapshot, record => ({
      ...record,
      state: { ...(record.state as Record_), wait: { kind: 'none' } },
    })),
    waits: waits as never,
  }
}

const control = (snapshot: CallSnapshot, intent: unknown, extra: Record_ = {}) =>
  committed(decideStop(snapshot, intent as ToolControl, extra))

const stateOf = (decision: ReturnType<typeof control>) => decision.value.state as unknown as Record_
const recordOf = (snapshot: CallSnapshot) => snapshot.call as unknown as Record_

describe.each(['opening', 'open'] as const)('a foreground call whose wait is %s', stage => {
  it('goes to the background when the contract of the wait lets it, and keeps the wait', async () => {
    const snapshot = at(stage, await waiting('waits'))
    const before = recordOf(snapshot).state as Record_
    const moved = control(snapshot, { kind: 'background', otherwise: 'reject' })
    expect(moved.value.progress).toMatchObject({ kind: 'relation-changed' })
    expect(stateOf(moved)).toMatchObject({
      phase: 'suspended',
      relation: 'background',
      checkpoint: before.checkpoint,
      wait: before.wait,
      foreground: { kind: 'background' },
    })
    expect(moved.writes.filter(write => write.kind === 'delete')).toEqual([])
  })

  it('stays in the foreground when a person answers the wait', async () => {
    const snapshot = at(stage, await waiting(undefined))
    const kept = control(snapshot, { kind: 'background', otherwise: 'reject' })
    expect(kept.value.progress).toMatchObject({ kind: 'rejected', reason: 'ask-wait' })
    expect(stateOf(kept)).toMatchObject({ phase: 'suspended', relation: 'foreground' })
  })

  it('stays in the foreground when its definition does not permit the background', async () => {
    const snapshot = at(stage, await waiting('waits', false))
    const kept = control(snapshot, { kind: 'background', otherwise: 'reject' })
    expect(kept.value.progress).toMatchObject({
      kind: 'rejected',
      reason: 'background-not-allowed',
    })
  })
})

describe('the foreground clock of a call that waits', () => {
  it('keeps running through a wait that may move, and stops for a person', async () => {
    const mine = (recordOf(await waiting('waits')).state as Record_).timing
    expect(mine).toMatchObject({ kind: 'running', accumulatedMs: '0' })
    const asked = (recordOf(await waiting(undefined)).state as Record_).timing
    expect(asked).toMatchObject({ kind: 'paused' })
  })

  it('goes on unbroken when the wait is answered', async () => {
    const { harness, bridge } = await suspend('waits')
    const before = (await harness.state('c1')).timing
    bridge.decide(FIRST, { kind: 'declined' })
    await harness.drive('c1')
    await settle(harness)
    expect(await harness.state('c1')).toMatchObject({ phase: 'running', timing: before })
    expect(before).toMatchObject({ kind: 'running' })
  })

  it('is closed with the time the command carries when control closes the wait', async () => {
    const snapshot = await waiting('waits')
    const from = (recordOf(snapshot).state as Record_).timing as never
    const closed = { kind: 'paused', accumulatedMs: '60000' } as const
    const ended = control(
      snapshot,
      { kind: 'withdraw', reach: 'all' },
      { timing: { from, closed } },
    )
    expect(stateOf(ended)).toMatchObject({
      phase: 'settled',
      timing: { kind: 'closed', accumulatedMs: '60000' },
    })
  })

  it('names the foreground limit as the cause when the limit ends a wait that may not move', async () => {
    const ended = control(
      await waiting('waits', false),
      { kind: 'background', otherwise: 'stop' },
      { origin: 'foreground-limit' },
    )
    expect(stateOf(ended)).toMatchObject({
      terminal: { kind: 'interrupted', cause: { kind: 'foreground-limit' } },
    })
  })
})
