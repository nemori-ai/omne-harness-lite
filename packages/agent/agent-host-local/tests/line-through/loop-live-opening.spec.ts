// @module-tag slow
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  LoopData,
  LoopNamedCall,
  LoopNamedCalls,
  LoopOpenings,
  Opening,
} from '@omne-harness/agent-contract'
import { judgeMessage, type Message } from '@omne-harness/message'
import type { LiveModelRequest, ModelRuntime } from '@omne-harness/model-contract'
import { succeed } from '@omne-harness/operation-result'
import { LIVE_LIMITS, LIVE_NAMED, liveDouble } from './live-double.ts'
import { loopJournal, openLoop } from './loop-world.ts'
import { ok } from './world.ts'
import type { W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const READY: Extract<Opening, { kind: 'ready' }> = {
  kind: 'ready',
  instructions: 'You are the voice of a helper.',
  history: [
    { role: 'user', text: 'book the train to Bergen' },
    { role: 'assistant', text: 'Booked, seat 41.' },
    { role: 'developer', text: 'The person shares their screen.' },
  ],
  shorter: [1, 0],
  coverage: {
    history: { epoch: 'e-1', read: 3, dropped: 0, delivered: 3, tokens: 25 },
    measurement: 'counted',
    instructions: { tokens: 14, cut: 0 },
    placeholders: 0,
    record: { owner: 'context', record: 'coverage-1', revision: '1', digest: 'd' },
  },
}

// sha256 of [the prepared instructions, the turns as [role, text]].
const DIGEST = `sha256:${createHash('sha256')
  .update(
    JSON.stringify([
      'You are the voice of a helper.',
      [
        ['user', 'book the train to Bergen'],
        ['assistant', 'Booked, seat 41.'],
        ['developer', 'The person shares their screen.'],
      ],
    ]),
  )
  .digest('hex')}`

const opening = (fields: Readonly<Record<string, LoopData>>): LoopData => ({
  start: 'take',
  vars: { call: '', out: '' },
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'open' } } },
    open: {
      kind: 'live_open',
      instructions: "'be brief'",
      ...fields,
      exits: {
        opened: { to: 'end', set: { out: "'opened'" } },
        failed: { to: 'end', set: { out: "'failed: ' + answer.text" } },
        blocked: { to: 'end', set: { out: "'blocked: ' + answer.text" } },
      },
    },
    end: { kind: 'finish', reply: 'out', exits: { vetoed: { to: 'drain', back: 'budget' } } },
    drain: { kind: 'take', exits: { taken: { to: 'end' } } },
  },
})

function turnsAsMessages(history: LoopData | undefined): readonly Message[] {
  return (Array.isArray(history) ? history : []).map((turn, at) => {
    const { role, text } = turn as { role: string; text: string }
    const judged = judgeMessage({
      id: `msg_opening_turn_number_${String(at).padStart(4, '0')}`,
      role: role === 'developer' ? 'system_reminder' : role,
      blocks: [
        { kind: 'text', id: `t${String(at)}`, visibility: { toHuman: true, toModel: true }, text },
      ],
    })
    if (!('ok' in judged)) throw new Error(judged.rejected)
    return judged.ok
  })
}

/** Forms each live call from its fields, as the named call of Model does, and keeps the calls it formed. */
function forming(over: Partial<LoopNamedCalls<unknown>> = {}) {
  const formed: LoopNamedCall[] = []
  const named: LoopNamedCalls<unknown> = {
    ...LIVE_NAMED,
    async form(input) {
      formed.push(input.call)
      const base = await LIVE_NAMED.form(input)
      if (!('ok' in base) || base.ok.kind !== 'formed') return base
      const request = base.ok.request as LiveModelRequest
      const { fields } = input.call
      return succeed({
        ...base.ok,
        request: {
          ...request,
          instructions: String(fields['instructions']),
          history: turnsAsMessages(fields['history']),
        },
      })
    },
    ...over,
  }
  return { named, formed }
}

async function ran(graph: LoopData, named: LoopNamedCalls<unknown>, answer: Opening | null) {
  const double = liveDouble()
  const sent: LiveModelRequest[] = []
  const asked: Parameters<LoopOpenings<unknown>['prepare']>[0][] = []
  const w = await openLoop(worlds, graph, {
    model: admission => ({ parts: [], reason: 'stop' as const, hold: double.hold(admission.call) }),
    namedCalls: named,
    wrapModels: (models: ModelRuntime<unknown>) => {
      const wrapped = double.wrapModels(models)
      return {
        ...wrapped,
        calls: {
          ...wrapped.calls,
          admit: async input => {
            if (input.request.kind === 'live') sent.push(input.request)
            return wrapped.calls.admit(input)
          },
        },
      }
    },
    wrapModelReceiver: double.wrapModelReceiver,
    liveCalls: double.liveCalls,
    ...(answer === null
      ? {}
      : {
          openings: {
            prepare: async (input: Parameters<LoopOpenings<unknown>['prepare']>[0]) => {
              asked.push(input)
              return succeed(answer)
            },
          },
        }),
  })
  await w.createSession(`loop-live-opening-${String(worlds.length)}`)
  await w.accept('in-1', 'go')
  return { w, double, sent, asked }
}

const reply = async (w: W2World) => JSON.stringify(await w.modelView())
async function recorded(w: W2World) {
  return ok(await loopJournal(w).loadLoop({ ...w.agentAccess, execution: await w.execution() }))
    .entries
}

describe('a live call that opens on the conversation (AG-65)', () => {
  it('sends the prepared instructions before its own and the prepared history; the record keeps neither in full', async () => {
    const { named, formed } = forming()
    const { w, double, sent, asked } = await ran(opening({ conversation: true }), named, READY)
    await w.until(() => double.calls().length === 1, 30_000)
    expect(asked).toEqual([
      expect.objectContaining({
        recipient: { route: 'v-1', profile: expect.any(Object), limits: LIVE_LIMITS },
        instructions: 'be brief',
      }),
    ])
    expect(formed.map(call => call.fields)).toEqual([
      {
        model: 'v-1',
        instructions: 'You are the voice of a helper.\n\nbe brief',
        history: READY.history,
        shorter: [1, 0],
      },
    ])
    expect(sent.map(request => request.instructions)).toEqual([
      'You are the voice of a helper.\n\nbe brief',
    ])
    expect(sent.map(request => request.history.map(message => message.role))).toEqual([
      ['user', 'assistant', 'system_reminder'],
    ])
    const entries = await recorded(w)
    expect(entries.find(entry => entry.kind === 'asked' && entry.target.kind === 'model')).toEqual(
      expect.objectContaining({
        request: {
          conversation: true,
          instructions: 'be brief',
          opening: { digest: DIGEST, messages: 3, tokens: 25 },
        },
      }),
    )
    const written = JSON.stringify(entries)
    for (const said of [READY.instructions, ...READY.history.map(turn => turn.text)])
      expect(written).not.toContain(said)
    double.close(0)
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(await reply(w)).toContain('opened')
  })

  it('fails the node and sends nothing when the opening cannot be read', async () => {
    const { named, formed } = forming()
    const gone: Opening = { kind: 'unavailable', reason: 'history-holder: gone' }
    const { w, sent } = await ran(opening({ conversation: true }), named, gone)
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(await reply(w)).toContain(
      'failed: the conversation cannot be read for the opening: history-holder: gone',
    )
    expect(formed).toEqual([])
    expect(sent).toEqual([])
  })

  it('fails the node and sends nothing where nothing reads the conversation it is for', async () => {
    const { named, formed } = forming()
    const { w, sent } = await ran(opening({ conversation: true }), named, null)
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(await reply(w)).toContain('failed: nothing is assembled that reads the conversation')
    expect([formed, sent]).toEqual([[], []])
  })

  it('fails the node and sends nothing when no live model can be chosen for a call that names none', async () => {
    const text = 'no live model can be chosen now: the call names none.'
    const { named, formed } = forming({ live: async () => ({ ok: { kind: 'refused', text } }) })
    const { w, sent, asked } = await ran(opening({}), named, READY)
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(await reply(w)).toContain(`failed: ${text}`)
    expect([formed, sent, asked]).toEqual([[], [], []])
  })
})
