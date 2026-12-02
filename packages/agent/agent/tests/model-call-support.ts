import type { BlockId } from '@omne-harness/content-block'
import {
  createTestAgentDependencies,
  openWaitingModelCall,
  testModelRequest,
  type TestAgentControls,
  type WaitingModelCall,
} from '@omne-harness/agent/testing'
import {
  decodeDispatchId,
  decodeResultVersion,
  type ResultPart,
} from '@omne-harness/model-contract'
import { evidence, execution, instance, ok, type Principal } from './journal-support.ts'
import { alice } from './loop-support.ts'

export const REPLY_TEXT = 'hello from the model'

export type ScriptedReply = Readonly<{ texts: readonly string[]; pageSize: number }>

export const ONE_TEXT: ScriptedReply = { texts: [REPLY_TEXT], pageSize: 10 }

function replyParts(reply: ScriptedReply): readonly ResultPart[] {
  return reply.texts.map((text, index) => ({
    kind: 'sealed',
    trims: [],
    block: {
      kind: 'text',
      id: `blk_reply_${index}` as BlockId,
      visibility: { toHuman: true, toModel: true },
      text,
    },
  }))
}

/** The scripted Model starts, dispatches and completes the admitted call with `reply`. */
export function settleModelCall(
  models: TestAgentControls<Principal>['models'],
  waiting: WaitingModelCall,
  reply: ScriptedReply = ONE_TEXT,
): void {
  const call = { tenant: alice.tenant, call: waiting.call }
  const dispatch = ok(decodeDispatchId('mdisp_1'))
  models.start({ ...call, dispatch, firstContent: 'observed' })
  models.recordDispatch({
    ...call,
    record: {
      dispatch,
      supplier: testModelRequest().suppliers[0]!,
      intent: waiting.admission,
      send: 'started',
      firstContent: 'observed',
      terminal: { kind: 'completed', reason: 'stop' },
      account: null,
      materialization: null,
    },
  })
  models.settle({
    ...call,
    version: ok(decodeResultVersion('mrver_1')),
    termination: { kind: 'completed', reason: 'stop' },
    parts: replyParts(reply),
    source: evidence(`settled/${waiting.call}`),
    pageSize: reply.pageSize,
    pageTargetBytes: 65536,
  })
}

/**
 * One execution of alice waiting on a Model call whose reply the scripted Model settled; the pusher's own push was
 * refused, so the frozen delivery is not yet received.
 */
export async function settledModelResult(reply: ScriptedReply = ONE_TEXT) {
  const assembly = createTestAgentDependencies<Principal>({ receivingPrincipal: 'alice' })
  const { controls } = assembly
  const { pusher } = controls
  if (pusher === null) throw new Error('public result pusher required')
  const waiting = await openWaitingModelCall(
    controls.journal,
    pusher.provider.runtime.calls,
    alice,
    execution(),
    instance(),
  )
  controls.access.check.always(input =>
    input.operation === 'receive-result'
      ? { kind: 'denied' }
      : { kind: 'allowed', evidence: evidence('access') },
  )
  settleModelCall(controls.models, waiting, reply)
  const pushed = await pusher.settled({ tenant: alice.tenant, call: waiting.call })
  if (pushed.delivery === null) throw new Error('frozen envelope required')
  controls.access.check.always(() => ({ kind: 'allowed', evidence: evidence('access') }))
  return { assembly, waiting, delivery: pushed.delivery }
}
