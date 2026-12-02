// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { LoopData } from '@omne-harness/agent-contract'
import type { LoopScript } from '@omne-harness/agent-contract/testing'
import { testEvidence } from '@omne-harness/agent/testing'
import { operationId, ordinaryInput } from '@omne-harness/session-contract/testing'
import {
  decodeToolOperationId,
  encodeToolOperationRef,
  resolveToolInvocationRef,
  type ToolState,
} from '@omne-harness/tool-contract'
import { decodeToolDeliveryId, decodeToolResultVersion } from '@omne-harness/tool-contract/provider'
import { intakeAccess, ok, TENANT } from './world.ts'
import { openLoop } from './loop-world.ts'
import { evidenceOf, replyText, toolCallBlock, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

type Reply = Readonly<{ actions?: readonly { id: string }[] }>

// One step and the start of the next: the batch the reply proposes is acted, then the next input is taken.
const heard: LoopData[] = []
const stepping: LoopScript = async call => {
  heard.splice(0)
  heard.push(await call('take'))
  const reply = (await call('model')) as Reply
  heard.push(reply as LoopData)
  const ids = (reply.actions ?? []).map(action => action.id)
  if (ids.length > 0) heard.push(await call('act', { ids }))
  heard.push(await call('take'))
  return call('finish', 'done')
}

const URGENT = 'stop and read this'

describe('an urgent input while the step waits on a tool call Tool cannot move (Agent SPEC 312)', () => {
  it('ends the step on the foreground final Tool gives after it withdrew the call; the next take() takes the urgent input', async () => {
    const w = await openLoop(worlds, stepping, {
      model: a =>
        a.index === 0
          ? { parts: [toolCallBlock('call-read')], reason: 'tool-suggestions' }
          : { parts: [replyText('done', 'done')], reason: 'stop' },
      tool: () => ({ content: [replyText('read', 'read')], hold: new Promise(() => {}) }),
    })
    // Tool cannot move the call: it withdraws it and gives its final in the foreground, without a placeholder.
    w.tools.commands.control.always(async input => {
      const parts = ok(resolveToolInvocationRef(input.reference, TENANT))
      const operation = ok(decodeToolOperationId(`top_w2_withdraw_${parts.call}`))
      const consumer = w.tools.invoke.calls[0]?.request.consumer
      if (consumer === undefined) throw new Error('no call was handed to Tool')
      const pushed = await w.toolReceiver.push({
        access: w.agentAccess,
        delivery: {
          kind: 'result',
          key: {
            kind: 'result',
            producer: 'tool',
            reference: input.reference,
            result: ok(decodeToolResultVersion('result-withdrawn')),
          },
          consumer,
          delivery: ok(decodeToolDeliveryId('delivery-withdrawn')),
          relation: 'original',
          terminal: { kind: 'interrupted', cause: { kind: 'control', operation, withdrawn: true } },
          actualTerminal: null,
          effect: { kind: 'not-occurred', evidence: evidenceOf('w2/tool/effect/withdrawn') },
          source: evidenceOf('w2/tool/result/withdrawn'),
          value: {
            content: [replyText('withdrawn', 'withdrawn before it read')],
            data: { kind: 'none' },
            original: { kind: 'none' },
            attachments: [],
          },
          account: null,
        },
        signal: new AbortController().signal,
      })
      if (!('ok' in pushed)) throw new Error(`the final was not saved: ${JSON.stringify(pushed)}`)
      return {
        kind: 'committed',
        operation: ok(encodeToolOperationRef({ ...parts, operation })),
        receipt: {
          operation,
          state: {} as ToolState,
          progress: { kind: 'accepted', evidence: evidenceOf('w2/tool/withdraw') },
        },
      }
    })
    await w.createSession('loop-urgent-withdraw')
    await w.accept('in-1', 'read it')
    await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
    ok(
      await w.intake.management.interrupt({
        ...intakeAccess,
        operation: operationId('urgent-1'),
        run: null,
        urgent: ordinaryInput('urgent-1', URGENT),
        decision: testEvidence('interrupt/urgent-1'),
      }),
    )
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(heard).toMatchObject([
      { inputs: [{ text: 'read it' }] },
      { ok: true, actions: [{ id: 'call-read' }] },
      { outcomes: [{ id: 'call-read', kind: 'result' }] },
      { inputs: [{ text: URGENT }] },
    ])
    expect(w.tools.commands.control.calls.map(input => input.intent)).toEqual([
      { kind: 'background', otherwise: 'withdraw' },
    ])
    expect(w.tools.invoke.calls).toHaveLength(1)
  })
})
