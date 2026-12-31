// @module-tag slow
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createAgentActionQualification } from '@omne-harness/agent'
import type {
  ActionAdmission,
  AgentLoopJournal,
  ExtensionInput,
  LoopData,
  LoopExtensionDeclaration,
  LoopNamedCall,
  LoopNamedCalls,
  ModelSelection,
} from '@omne-harness/agent-contract'
import {
  agentJournalEntriesKey,
  agentLoopJournalKey,
  agentMaterialsKey,
  agentModelSelectionKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import { testEvidence, testModelRequest } from '@omne-harness/agent/testing'
import type { ModelFault } from '@omne-harness/model-contract'
import { succeed } from '@omne-harness/operation-result'
import { replyText, type W2Options, type W2World } from './w2-world.ts'
import { appendedTo, loopJournal, nextAfter, openLoop, recordUntilSettled } from './loop-world.ts'
import { TENANT } from './world.ts'

const worlds: W2World[] = []
const roots: string[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const leave = (out: string) => ({ to: 'end', set: { out } })
const graphOf = (ask: Record<string, unknown>) =>
  ({
    start: 'take',
    vars: { out: null },
    nodes: {
      take: { kind: 'take', exits: { taken: { to: 'ask' } } },
      ask,
      end: { kind: 'finish', reply: 'out', exits: { vetoed: { to: 'end', back: 'budget' } } },
    },
  }) as LoopData
const chatting = graphOf({
  kind: 'chat',
  model: "'m-' + '1'",
  prompt: "'sum up: ' + string(1 + 1)",
  exits: {
    reply: leave('"reply: " + answer.text'),
    failed: leave('"failed: " + answer.text'),
    blocked: leave('"blocked: " + answer.text'),
  },
})
const deciding = graphOf({
  kind: 'decide',
  model: "'d-1'",
  state: "{'n': 1 + 1}",
  instructions: "'Keep ' + string(2) + '?'",
  options: { keep: 'worth it', drop: null },
  exits: {
    keep: leave('"kept"'),
    drop: leave('"dropped"'),
    refused: leave('"refused"'),
    failed: leave('"failed"'),
    blocked: leave('"blocked"'),
  },
})

const REQUEST = testModelRequest()
type Admit = Parameters<ActionAdmission<unknown>['admit']>[0]
const SAID = 'what the model said to the node alone'
const saying = () => ({ parts: [replyText('said', SAID)], reason: 'stop' as const })

function port(over: Partial<LoopNamedCalls<unknown>> = {}) {
  const seen = { gate: [] as LoopNamedCall[], form: [] as unknown[], read: [] as unknown[] }
  const calls: LoopNamedCalls<unknown> = {
    gate(call) {
      seen.gate.push(call)
      return { name: 'Models', arguments: { command: call.command, params: call.fields } }
    },
    async form(input) {
      seen.form.push(input)
      return { ok: { kind: 'formed', request: REQUEST, fixed: testEvidence('named-request') } }
    },
    read(input) {
      seen.read.push(input)
      return { ok: true, text: 'what the port read', limit: false }
    },
    live: async () => ({ ok: { kind: 'refused', text: 'no live model here' } }),
    ...over,
  }
  return { calls, seen }
}

type Given = Pick<W2Options, 'namedCalls' | 'toolRequests' | 'enabledExtensions'> &
  Partial<Pick<W2Options, 'model'>>
type Prepare = (w: W2World) => void
async function ran(graph: LoopData, given: Given, name: string, prepare: Prepare = () => {}) {
  const admitted: unknown[] = []
  const w = await openLoop(worlds, graph, {
    model: () => saying(),
    wrapModels: models => ({
      ...models,
      calls: {
        ...models.calls,
        admit: async input => {
          admitted.push(input.request)
          return models.calls.admit(input)
        },
      },
    }),
    ...given,
  })
  prepare(w)
  const landed = appendedTo(w)
  await w.createSession(`loop-named-${name}`)
  await w.accept('in-1', 'go')
  await w.until(() => w.endedRuns().length === 1)
  const kept = ['asked', 'blocked', 'issued', 'fed']
  const ofCall = landed.filter(
    entry => 'call' in entry && entry.call === 2 && kept.includes(entry.kind),
  )
  return { w, admitted, ofCall, history: JSON.stringify(await w.modelView()) }
}
const CHAT = { kind: 'model', named: 'chat' }

function sourcesOf(w: W2World) {
  const present = <T>(value: T | undefined): T => {
    if (value === undefined) throw new Error('a port the qualification reads is not assembled')
    return value
  }
  return {
    entries: present(w.ctx.get(agentJournalEntriesKey)),
    materials: present(w.ctx.get(agentMaterialsKey)),
    loops: present(w.ctx.get(agentLoopJournalKey)),
    toolRequests: w.toolRequestSource,
  }
}

/** One call of each command, then the model of the loop itself, in one run. */
const EVERY = {
  start: 'take',
  vars: { out: null },
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'chat' } } },
    chat: {
      ...(chatting as unknown as { nodes: { ask: object } }).nodes.ask,
      exits: { reply: { to: 'decide' }, failed: { to: 'decide' }, blocked: { to: 'decide' } },
    },
    decide: {
      ...(deciding as unknown as { nodes: { ask: object } }).nodes.ask,
      exits: Object.fromEntries(
        ['keep', 'drop', 'refused', 'failed', 'blocked'].map(end => [end, { to: 'generate' }]),
      ),
    },
    generate: {
      kind: 'generate',
      model: "'g-1'",
      parameters: "{'prompt': 'draw it'}",
      exits: { made: { to: 'model' }, failed: { to: 'model' }, blocked: { to: 'model' } },
    },
    model: {
      kind: 'model',
      exits: Object.fromEntries(
        [
          'reply',
          'truncated',
          'interrupted',
          'no_reply',
          'not_taken',
          'rejected',
          'needs_compaction',
          'lost',
          'blocked',
        ].map(end => [end, { to: 'end' }]),
      ),
    },
    end: { kind: 'finish', exits: { vetoed: { to: 'end', back: 'budget' } } },
  },
} as LoopData

type Bound = Readonly<{
  registration?: Readonly<{ purpose: string; binding: { consumer: { purpose: string } } }>
}>

describe('a node that calls a model by its name (C207)', () => {
  it('stands in the log of the session as a named call and is accounted under its command; only the model of the loop is the main call and the main request', async () => {
    const { w } = await ran(EVERY, { namedCalls: port().calls }, 'purposes')
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    const bound = (await w.logOf(['call.bound'])).map(
      entry => (entry.payload as Bound).registration,
    )
    expect(bound.map(each => [each?.purpose, each?.binding.consumer.purpose])).toEqual([
      ['named', 'chat'],
      ['named', 'decide'],
      ['named', 'generate'],
      ['main', 'main'],
    ])
  })

  it('takes the result of a call an earlier generation recorded as a main one after the process is gone, and sends it once', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'loop-named-before-')))
    roots.push(root)
    const admitted: unknown[] = []
    const { calls } = port()
    const options = (): Parameters<typeof openLoop>[2] => ({
      root,
      model: () => saying(),
      namedCalls: calls,
      wrapModels: models => ({
        ...models,
        calls: {
          ...models.calls,
          admit: async input => {
            admitted.push(input.consumer.purpose)
            return models.calls.admit(input)
          },
        },
      }),
    })
    const first = await openLoop(worlds, chatting, options())
    const journal = loopJournal(first) as { appendLoop: AgentLoopJournal<unknown>['appendLoop'] }
    const append = journal.appendLoop.bind(journal)
    const arrived = Promise.withResolvers<void>()
    journal.appendLoop = input => {
      // The process is gone once the result is there: what it read of the result never lands.
      if (input.append.some(entry => entry.kind === 'fed' && entry.call === 2)) {
        arrived.resolve()
        return new Promise(() => {})
      }
      const { effects, events } = input
      const before = JSON.stringify({ effects, events }).replaceAll(
        /"purpose":"(?:named|chat)"/gu,
        '"purpose":"main"',
      )
      return append({ ...input, ...JSON.parse(before) })
    }
    await first.createSession('loop-named-before')
    await first.accept('in-1', 'go')
    await arrived.promise
    const [bound] = await first.logOf(['call.bound'])
    expect(bound?.payload).toMatchObject({
      registration: { purpose: 'main', binding: { consumer: { purpose: 'main' } } },
    })

    const { next, execution } = await nextAfter(worlds, first, gone =>
      openLoop(worlds, chatting, {
        ...options(),
        deployedTenants: [TENANT],
        lostContact: instance => (instance === gone ? testEvidence('process-gone') : null),
      }),
    )
    expect((await recordUntilSettled(next, execution)).settled).toBe(true)
    expect(next.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(JSON.stringify(await next.modelView())).toContain('reply: what the port read')
    expect(admitted).toEqual(['main'])
  }, 90_000)

  it('records its request, is judged as the action its gate names, and sends Model the request the port formed; what came back feeds the node alone', async () => {
    const { calls, seen } = port()
    const { w, admitted, ofCall, history } = await ran(chatting, { namedCalls: calls }, 'chat')
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    const fields = { model: 'm-1', prompt: 'sum up: 2' }
    expect(ofCall).toMatchObject([
      { kind: 'asked', target: CHAT, request: fields },
      { kind: 'issued', target: CHAT },
      { kind: 'fed', answer: { kind: 'received' } },
    ])
    expect(seen.gate.at(-1)).toEqual({ command: 'chat', fields })
    expect(seen.form).toMatchObject([{ action: 'loop-call-2', call: { command: 'chat', fields } }])
    expect(admitted).toEqual([REQUEST])
    expect(seen.read).toMatchObject([
      {
        call: { command: 'chat', fields },
        termination: { kind: 'completed', reason: 'stop' },
        parts: [{ kind: 'sealed', block: { kind: 'text', text: SAID } }],
      },
    ])
    // The reply of the model is in no history: the conversation holds what the graph made of the answer.
    expect(history).toContain('reply: what the port read')
    expect(history).not.toContain(SAID)
  })

  it('is blocked when the action it is judged as is not let through: nothing is formed and nothing is issued', async () => {
    const { calls, seen } = port()
    const describe = async () => ({ ok: { kind: 'answered' as const, text: 'not for this loop' } })
    const given = { namedCalls: calls, toolRequests: { describe } }
    const { admitted, ofCall, history } = await ran(chatting, given, 'blocked')
    expect(ofCall).toMatchObject([
      { kind: 'asked', target: CHAT },
      { kind: 'blocked', target: CHAT, by: 'tool-requests', reason: 'not for this loop' },
      { kind: 'fed', answer: { kind: 'inline', value: { ok: false, blocked: 'tool-requests' } } },
    ])
    expect(seen.form).toEqual([])
    expect(admitted).toEqual([])
    expect(history).toContain('blocked: not for this loop')
  })

  it('is blocked when no assembly gives the other end of such nodes', async () => {
    const { admitted, ofCall } = await ran(chatting, {}, 'unassembled')
    expect(ofCall).toMatchObject([
      { kind: 'asked' },
      { kind: 'blocked', by: 'assembly', reason: 'no named model calls are assembled' },
      { kind: 'fed' },
    ])
    expect(admitted).toEqual([])
  })

  it('leaves by failed with the sentence of the refusal when no request can be formed, and issues nothing', async () => {
    const refused = { kind: 'refused' as const, text: 'no chat model is named m-1.' }
    const { calls } = port({ form: async () => ({ ok: refused }) })
    const { admitted, ofCall, history } = await ran(chatting, { namedCalls: calls }, 'refused')
    expect(ofCall).toMatchObject([
      { kind: 'asked' },
      { kind: 'blocked', by: 'model', reason: 'no chat model is named m-1.' },
      { kind: 'fed', answer: { kind: 'inline', value: { ok: false, failed: true } } },
    ])
    expect(admitted).toEqual([])
    expect(history).toContain('failed: no chat model is named m-1.')
  })

  it('leaves by failed with what the port read when the call it sent ended failed upstream, as a job whose output never came does', async () => {
    const fault: ModelFault = {
      cause: 'output-unavailable',
      diagnostic: 'job-failed',
      upstreamStatus: null,
    }
    const text = 'the call to m-1 failed: output-unavailable: job-failed'
    const read: unknown[] = []
    const { calls } = port({
      read(input) {
        read.push(input.termination)
        return { ok: false, failed: true, text }
      },
    })
    const given: Given = { namedCalls: calls, model: () => ({ parts: [], reason: 'stop', fault }) }
    const { w, ofCall, history } = await ran(chatting, given, 'failed-upstream')
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(ofCall).toMatchObject([{ kind: 'asked' }, { kind: 'issued' }, { kind: 'fed' }])
    expect(read).toEqual([{ kind: 'failed', fault }])
    expect(history).toContain(`failed: ${text}`)
  })

  it('is blocked when a before_action member rewrote the action it is judged as: a loop sends what it wrote, so nothing is formed and nothing is issued', async () => {
    const GUARD: LoopExtensionDeclaration = {
      name: 'guard',
      position: 'before_action',
      power: 'veto',
      implementation: { kind: 'builtin', builtinName: 'guard' },
    }
    const version = { owner: 'test', name: 'guard', revision: '1', digest: 'test:guard' }
    const basis = { owner: 'test', record: 'enabled/guard', revision: '1', digest: 'test:enabled' }
    const enabledExtensions: W2Options['enabledExtensions'] = {
      read: async input =>
        succeed({
          members:
            input.position === 'before_action'
              ? [{ declaration: GUARD, implementation: version }]
              : [],
          basis,
        }),
    }
    const other = '{"command":"chat","params":{"model":"m-2","prompt":"something else"}}'
    const rewriting = (w: W2World) =>
      w.extensions.always(async () =>
        succeed({
          implementation: version,
          invoke: async (input: ExtensionInput) => ({
            kind: 'output' as const,
            value: {
              kind: 'rewrite',
              subject: { ...(input.subject as object), effectiveArguments: other },
            },
          }),
        }),
      )
    const { calls, seen } = port()
    const given = { namedCalls: calls, enabledExtensions }
    const { w, admitted, ofCall, history } = await ran(chatting, given, 'rewritten', rewriting)
    const reason = 'the call was rewritten on its way out; a loop sends what it wrote'
    expect(ofCall).toMatchObject([
      { kind: 'asked', target: CHAT },
      { kind: 'blocked', target: CHAT, by: 'extension', reason },
      { kind: 'fed', answer: { kind: 'inline', value: { ok: false, blocked: 'extension' } } },
    ])
    // The judgment saw the rewrite; the guard is what kept it from being sent as the graph's call.
    expect(w.admission.calls.map(call => call.effectiveArguments)).toEqual([other])
    expect(seen.form).toEqual([])
    expect(admitted).toEqual([])
    expect(history).toContain(`blocked: ${reason}`)
  })

  it('is the action its record asked to the judgment that lets it through: qualified by its gate, denied to a source that knows no gate', async () => {
    const { calls } = port()
    const gate = Promise.withResolvers<void>()
    const w = await openLoop(worlds, chatting, { model: () => saying(), namedCalls: calls })
    const asked: Admit[] = []
    w.admission.always(async input => {
      asked.push(input)
      await gate.promise
      return succeed({ kind: 'allow', evidence: testEvidence('admission/allow') })
    })
    await w.createSession('loop-named-qualified')
    await w.accept('in-1', 'go')
    await w.until(() => asked.length === 1)
    const sources = sourcesOf(w)
    const input = asked[0]!
    const params = { model: 'm-1', prompt: 'sum up: 2' }
    expect(input.original).toMatchObject({ name: 'Models', callId: 'loop-call-2' })
    expect(JSON.parse(input.effectiveArguments)).toEqual({ command: 'chat', params })
    const knowing = createAgentActionQualification<unknown>({ ...sources, namedCalls: calls })
    expect(await knowing.qualify(input)).toMatchObject({
      ok: { request: { action: input.action, effectiveArguments: input.effectiveArguments } },
    })
    const unknowing = createAgentActionQualification<unknown>(sources)
    expect(await unknowing.qualify(input)).toEqual({
      failure: { kind: 'denied', action: 'qualify-action' },
    })
    gate.resolve()
    await w.until(() => w.endedRuns().length === 1)
  })

  it('stays the action its record asked when the Model took no call and it is sent again under a new identity', async () => {
    const { calls } = port()
    const admitted: string[] = []
    let refused: unknown = null
    const w = await openLoop(worlds, chatting, {
      model: () => saying(),
      namedCalls: calls,
      wrapModels: models => ({
        ...models,
        calls: {
          ...models.calls,
          admit: async input => {
            admitted.push(`${input.call}/${input.operation}`)
            if (admitted.length > 1) return models.calls.admit(input)
            return {
              failure: { kind: 'conflict', operation: input.operation, revision: '1' },
            } as never
          },
          contact: async input => {
            refused ??= input.reference
            return input.reference === refused
              ? { ok: { kind: 'not-accepted' as const } }
              : models.calls.contact(input)
          },
        },
      }),
    })
    const knowing = createAgentActionQualification<unknown>({ ...sourcesOf(w), namedCalls: calls })
    const judged: unknown[] = []
    w.admission.always(async input => {
      judged.push(await knowing.qualify(input))
      return succeed({ kind: 'allow', evidence: testEvidence('admission/allow') })
    })
    const landed = appendedTo(w)
    await w.createSession('loop-named-voided')
    await w.accept('in-1', 'go')
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(landed.filter(entry => entry.kind === 'voided')).toMatchObject([
      { call: 2, cause: 'not-accepted' },
    ])
    expect(new Set(admitted).size).toBe(2)
    // Asked before the first sending and again before the second: both times it is the one action of the call.
    expect(judged.length).toBeGreaterThan(1)
    for (const answer of judged)
      expect(answer).toMatchObject({ ok: { request: { action: 'loop-call-2' } } })
  })

  it('a decision records the options its node writes and leaves by the one the model chose', async () => {
    const { calls, seen } = port({ read: () => ({ ok: true, choice: 'drop' }) })
    const { admitted, ofCall, history } = await ran(deciding, { namedCalls: calls }, 'decide')
    const fields = {
      model: 'd-1',
      state: { n: 2 },
      instructions: 'Keep 2?',
      options: { keep: 'worth it', drop: null },
    }
    const target = { kind: 'model', named: 'decide' }
    expect(ofCall[0]).toMatchObject({ kind: 'asked', target, request: fields })
    expect(seen.gate.at(-1)).toEqual({ command: 'decide', fields })
    expect(admitted).toEqual([REQUEST])
    expect(history).toContain('dropped')
  })

  it('a decision that omits model resolves the selectable decisions model, qualifies under that route, and exposes the answers to its further questions', async () => {
    const autoDeciding = graphOf({
      kind: 'decide',
      name: 'exchange',
      state: "{'n': 3}",
      instructions: "'Closed?'",
      options: { ongoing: 'open', complete: 'closed' },
      questions: { hang_now: { type: 'noul', instructions: 'True when safe to hang up.' } },
      exits: {
        ongoing: leave('"ongoing"'),
        complete: leave('"complete:" + string(answer.answers.hang_now.noul)'),
        refused: leave('"refused"'),
        failed: leave('"failed"'),
        blocked: leave('"blocked"'),
      },
    })
    const { calls, seen } = port({
      decisions: async () => ({ ok: { kind: 'decisions', route: 'd-auto' } }),
      read: () => ({
        ok: true,
        choice: 'complete',
        probabilities: { ongoing: 0.03, complete: 0.97 },
        answers: { hang_now: { type: 'noul', noul: 0.95 } },
      }),
    })
    const qualified: unknown[] = []
    const { w, admitted, ofCall, history } = await ran(
      autoDeciding,
      { namedCalls: calls },
      'decide-auto',
      world => {
        const knowing = createAgentActionQualification<unknown>({
          ...sourcesOf(world),
          namedCalls: calls,
        })
        world.admission.always(async input => {
          qualified.push(await knowing.qualify(input))
          return succeed({ kind: 'allow', evidence: testEvidence('admission/allow') })
        })
      },
    )
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(ofCall[0]).toMatchObject({
      kind: 'asked',
      target: { kind: 'model', named: 'decide' },
      request: {
        name: 'exchange',
        state: { n: 3 },
        instructions: 'Closed?',
        options: { ongoing: 'open', complete: 'closed' },
        questions: { hang_now: { type: 'noul', instructions: 'True when safe to hang up.' } },
      },
    })
    expect(seen.gate.at(-1)?.fields['model']).toBe('d-auto')
    expect(qualified[0]).toMatchObject({ ok: { request: { action: 'loop-call-2' } } })
    expect(admitted).toEqual([REQUEST])
    expect(history).toContain('complete:0.95')
  })
})

const ENDS = [
  'truncated',
  'interrupted',
  'no_reply',
  'not_taken',
  'rejected',
  'needs_compaction',
  'lost',
]
const talking = (set: Readonly<Record<string, string>> = {}) =>
  ({
    start: 'take',
    vars: { said: 'said' },
    nodes: {
      take: { kind: 'take', exits: { taken: { to: 'ask' } } },
      ask: {
        kind: 'model',
        ...set,
        exits: {
          ...Object.fromEntries([...ENDS, 'blocked'].map(outcome => [outcome, { to: 'end' }])),
          reply: [
            { when: 'has(answer.text)', set: { said: 'answer.text' }, to: 'end' },
            { to: 'end' },
          ],
        },
      },
      end: { kind: 'finish', reply: 'said', exits: { vetoed: { to: 'end', back: 'budget' } } },
    },
  }) as LoopData

describe('a model node that names its model (C207)', () => {
  async function routed(graph: LoopData, name: string) {
    const routes: Parameters<ModelSelection<unknown>['select']>[0]['asked'][] = []
    const { w, ofCall } = await ran(graph, {}, name, w => {
      const selection = w.ctx.get(agentModelSelectionKey) as ModelSelection<unknown> | undefined
      if (selection === undefined) throw new Error('no model selection is assembled')
      const select = selection.select.bind(selection)
      selection.select = input => {
        routes.push(input.asked)
        return select(input)
      }
    })
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    return { routes, ofCall }
  }

  it('records what it sets and selects the model with it for the call; without anything the session choice stays', async () => {
    const named = await routed(
      talking({ model: "'m-' + '2'", reasoningEffort: "'low'" }),
      'model-named',
    )
    expect(named.ofCall[0]).toMatchObject({
      kind: 'asked',
      request: { model: 'm-2', reasoningEffort: 'low' },
    })
    expect(named.routes).not.toEqual([])
    for (const asked of named.routes)
      expect(asked).toEqual({ model: 'm-2', reasoningEffort: 'low' })
    const chosen = await routed(talking(), 'model-chosen')
    expect(chosen.ofCall[0]).toMatchObject({ kind: 'asked', request: null })
    expect(new Set(chosen.routes)).toEqual(new Set([undefined]))
  })
})
