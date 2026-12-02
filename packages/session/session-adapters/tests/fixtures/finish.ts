import type { LoopFailure } from '@omne-harness/agent-contract'
import { evidence } from '@omne-harness/session-contract/testing'
import { ok } from './common-journal.ts'
import { finishLoop, read, takeLoop, type LoopScene } from './loop-writes.ts'
import { MODEL_CALL } from './main-reply.ts'
import { handed, type SqlScene } from './sql-scene.ts'

const stamped = (record: string) => ({
  diagnostic: '',
  at: '2026-11-05T00:00:00Z',
  cause: evidence(record),
})

export const refusedByModel = (): LoopFailure => ({
  ...stamped('failure/refused'),
  kind: 'model-refused',
  failure: 'denied',
})

export const noReplyWithFault = (): LoopFailure => ({
  ...stamped('failure/no-reply'),
  kind: 'no-reply',
  call: MODEL_CALL,
  truncated: false,
  fault: { cause: 'upstream-unavailable', upstreamStatus: '504', diagnostic: 'gateway timeout' },
})

export const noReplyThrottled = (): LoopFailure => ({
  ...stamped('failure/no-reply'),
  kind: 'no-reply',
  call: MODEL_CALL,
  truncated: false,
  fault: {
    cause: 'upstream-unavailable',
    upstreamStatus: '429',
    diagnostic: 'http-429',
    throttled: true,
  },
})

export const nodeFailed = (): LoopFailure => ({
  ...stamped('failure/node'),
  kind: 'node-failed',
  category: 'invariant',
  failureKind: 'unavailable',
})

export const nodeFailedDisclosed = (): LoopFailure => ({
  ...stamped('failure/node'),
  kind: 'node-failed',
  category: 'invariant',
  failureKind: 'invalid',
  diagnostic: 'command_limit: maxCommandBytes 5 > 4',
})

export const cannotFit = (): LoopFailure => ({
  ...stamped('failure/cannot-fit'),
  kind: 'cannot-fit',
  reason: 'protected-floor',
})

export async function endWithFailure(s: SqlScene, view: LoopScene['view'], failure: LoopFailure) {
  const opened = ok(await view.loopJournal.openLoop(s.openInput))
  ok(await handed(s, String(s.initial.id), opened.receipt.evidence))
  return endOpened(s, view, failure)
}

// Ends an open execution whose first input Session took over and which waits on nothing: takes
// the input and ends the record as failed.
export async function endOpened(s: SqlScene, view: LoopScene['view'], failure: LoopFailure) {
  const scene = { access: s.access, execution: s.execution, view }
  await takeLoop(scene, 'finish-take')
  const receipt = ok(await finishLoop(scene, 'finish-end', { kind: 'fail', failure }))
  return { receipt, ended: await read(scene) }
}
