// @module-tag slow
import { loopsOf } from './test-loops.ts'
import { afterEach, describe, expect, it } from 'vitest'
import { testEvidence } from '@omne-harness/agent/testing'
import type { AdmissionDecision, LoopRecordEntry } from '@omne-harness/agent-contract'
import { reactLoop } from '@omne-harness/agent-contract/testing'
import type { Message } from '@omne-harness/message'
import { succeed } from '@omne-harness/operation-result'
import {
  decodeToolOperationId,
  resolveToolInvocationRef,
  type BackgroundSource,
} from '@omne-harness/tool-contract'
import { decodeToolDeliveryId } from '@omne-harness/tool-contract/provider'
import {
  appendedTo,
  backgroundConsumption,
  openLoop,
  takenAsInput,
  waitedToolCall,
} from './loop-world.ts'
import { ok, TENANT } from './world.ts'
import {
  evidenceOf,
  openW2World,
  replyText,
  toolCallBlock,
  type ModelScript,
  type W2Options,
  type W2World,
} from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const worker = reactLoop()

function calling(...ids: string[]): ModelScript {
  let asked = 0
  return () =>
    (asked += 1) === 1
      ? { parts: ids.map(id => toolCallBlock(id)), reason: 'tool-suggestions' }
      : { parts: [replyText('said', 'done')], reason: 'stop' }
}

const toolTexts = (view: readonly Message[]) =>
  view.flatMap(message =>
    message.role === 'tool'
      ? [message.blocks.flatMap(block => (block.kind === 'text' ? [block.text] : []))]
      : [],
  )

const UNDECIDED =
  'The tool call did not run: whether it is allowed cannot be decided in this deployment. No rule and no person refused it. Making the same call again will not change this: take another way, or tell the person.'
const UNDECIDED_NOW =
  'The tool call did not run: whether it is allowed could not be settled just now. Nobody refused it. Make the same call again; if this comes back, tell the person.'
const BESIDE =
  'The tool call did not run: another call made together with it could not be judged, and calls made together go out together or not at all. Nobody refused this one: make it again without the other.'

const LABEL = 'wait for the build'

// A placeholder Tool pushes itself for the call it holds, from the source given (Agent SPEC 250).
describe('the placeholder message of a call moved to the background', () => {
  it.each([
    [{ kind: 'threshold', afterMs: 60_000 }, 'it had waited 60 seconds in the foreground'],
    [{ kind: 'foreground-limit', afterMs: 90_000 }, 'it reached 90 seconds in the foreground'],
    [{ kind: 'control', operation: 'top_move', by: 'person' }, 'the user moved it there'],
  ] as const)(
    'states the reason of a %j placeholder, says the outcome comes as a system reminder, and shows neither the label nor the call reference',
    async (given, reason) => {
      const source = (
        given.kind === 'control'
          ? { ...given, operation: ok(decodeToolOperationId(given.operation)) }
          : given
      ) as BackgroundSource
      const gate = Promise.withResolvers<void>()
      const w = await openLoop(worlds, worker, {
        model: calling('call-build'),
        tool: () => ({ content: [replyText('built', 'built')], hold: gate.promise }),
      })
      try {
        await w.createSession(`loop-placeholder-${given.kind}`)
        await w.accept('in-1', 'build it')
        await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
        const execution = await w.execution()
        const reference = await waitedToolCall(w, execution)
        const [invoked] = w.tools.invoke.calls
        if (invoked === undefined) throw new Error('Tool took no call')
        const placed = await w.toolReceiver.push({
          access: w.agentAccess,
          delivery: {
            kind: 'placeholder',
            key: { kind: 'placeholder', producer: 'tool', reference },
            consumer: invoked.request.consumer,
            delivery: ok(decodeToolDeliveryId(`placeholder-${given.kind}`)),
            source,
            label: { intent: LABEL, tool: 'read_file', command: null, preview: LABEL },
            evidence: evidenceOf(`placeholder/${given.kind}`),
          },
          signal: new AbortController().signal,
        })
        expect(placed).toHaveProperty('ok')
        await w.until(async () => (await w.lastOutcome()) === 'completed', 15_000)
        const call = ok(resolveToolInvocationRef(reference, TENANT)).call
        const [text, ...rest] = toolTexts(await w.modelView()).flat()
        expect(rest).toEqual([])
        expect(text).toContain(`This call moved to the background: ${reason}`)
        expect(text).toContain('system reminder that names this background call')
        expect(text).not.toContain(call)
        expect(text).not.toContain(LABEL)
        gate.resolve()
        await w.until(async () => await takenAsInput(w, await backgroundConsumption(w)), 15_000)
      } finally {
        gate.resolve()
      }
    },
  )
})

const judged = (landed: readonly LoopRecordEntry[]) =>
  landed.flatMap(entry => (entry.kind === 'judged' ? [entry.verdict.kind] : []))

// Message admission takes a refusal of every action of the batch; the run goes on to the next model call.
async function refusedBatch(w: W2World, name: string) {
  const landed = appendedTo(w)
  await w.createSession(name)
  await w.accept('in-1', 'read twice')
  await w.until(async () => (await w.lastOutcome()) === 'completed', 15_000)
  return { judged: judged(landed), texts: toolTexts(await w.modelView()) }
}

const ALLOW: AdmissionDecision = { kind: 'allow', evidence: testEvidence('admission/allow') }
const allowing = async () => succeed(ALLOW)

describe('an action admission cannot decide (Agent SPEC 240, 257)', () => {
  it('refuses every action of the batch with the fixed message that names no refusal and no retry', async () => {
    const w = await openLoop(worlds, worker, { model: calling('call-a', 'call-b') })
    w.admission.always(async () =>
      succeed({ kind: 'undecidable', diagnostic: 'no rule matches this deployment' }),
    )
    const refused = await refusedBatch(w, 'loop-undecidable-text')
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(refused.judged).toEqual(['denied', 'denied'])
    expect(refused.texts).toEqual([[UNDECIDED], [UNDECIDED]])
  })
})

it('tells the action that could not be settled for now to come again, and the one beside it that nobody refused it', async () => {
  const w = await openLoop(worlds, worker, { model: calling('call-a', 'call-b') })
  w.admission.always(async input =>
    input.original.callId === 'call-a'
      ? succeed({ kind: 'undecidable', diagnostic: 'the target was not read', passing: true })
      : succeed(ALLOW),
  )
  const refused = await refusedBatch(w, 'loop-undecided-now')
  expect(w.tools.invoke.calls).toHaveLength(0)
  expect(refused.texts).toEqual([[UNDECIDED_NOW], [BESIDE]])
})

describe('the trusted Tool request source cannot decide (Agent SPEC 256)', () => {
  it('refuses the whole batch when the source refuses to prepare an allowed action', async () => {
    const w = await openLoop(worlds, worker, {
      model: calling('call-a', 'call-b'),
      toolRequests: { prepare: async () => ({ failure: { kind: 'denied', action: 'prepare' } }) },
    })
    w.admission.always(allowing)
    const refused = await refusedBatch(w, 'loop-prepare-refused')
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(refused.judged).toEqual(['denied', 'denied'])
    expect(refused.texts).toEqual([[UNDECIDED], [UNDECIDED]])
  })

  it('refuses the whole batch when the host has no trusted Tool request source', async () => {
    const loops = loopsOf({ tested: worker })
    const options: W2Options = { model: calling('call-a', 'call-b'), loops, toolSource: false }
    const w = await openW2World(options)
    worlds.push(w)
    loops.choose('tested')
    w.admission.always(allowing)
    const refused = await refusedBatch(w, 'loop-no-source')
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(w.admission.calls).toHaveLength(0)
    expect(refused.judged).toEqual(['denied', 'denied'])
    expect(refused.texts).toEqual([[UNDECIDED], [UNDECIDED]])
  })
})
