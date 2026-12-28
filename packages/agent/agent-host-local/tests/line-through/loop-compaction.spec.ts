// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type {
  LoopExtensionDeclaration,
  LoopPointInput,
  LoopPointPosition,
  LoopRecordEntry,
} from '@omne-harness/agent-contract'
import { reactLoop } from '@omne-harness/agent-contract/testing'
import {
  createScriptedMessageHandoff,
  testAdoption,
  testEvidence,
} from '@omne-harness/agent/testing'
import { succeed } from '@omne-harness/operation-result'
import { scriptedCompaction, type CompactionStep } from './compaction-world.ts'
import { appendedTo, cancelRun, openLoop, resolvedBy, heardBy } from './loop-world.ts'
import { intakeAccess, ok } from './world.ts'
import { operationId } from '@omne-harness/session-contract/testing'
import {
  hostService,
  openW2World,
  replyText,
  toolCallBlock,
  type ModelScript,
  type W2Options,
  type W2World,
} from './w2-world.ts'

type Ended = Readonly<{ terminal: Readonly<{ outcome: string }> }>
const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

// The loop compacts when model() says the request needs it, then asks again; actions are acted as they come.
const compacting = reactLoop({ compaction: true, hear: 'all' })

// The first reply is long enough that the next request needs compaction; the reply after it ends the round.
const LONG = 'memo '.repeat(1_200)
function longThenDone(): ModelScript & { asked: () => number } {
  let asked = 0
  const script = () =>
    ++asked === 1
      ? {
          parts: [replyText('long', LONG), toolCallBlock('call-read')],
          reason: 'tool-suggestions' as const,
        }
      : { parts: [replyText('done', 'done')], reason: 'stop' as const }
  return Object.assign(script, { asked: () => asked })
}

async function compactingWorld(
  step: (request: unknown) => CompactionStep,
  model = longThenDone(),
  handoff?: 'scripted',
) {
  const compaction = scriptedCompaction(step)
  const w = await openLoop(worlds, compacting, {
    model,
    tool: () => ({ content: [replyText('readme', 'the readme says hello')] }),
    compaction: compaction.service,
    earlier: 'session',
    ...(handoff === undefined ? {} : { handoff }),
    // About four characters to a token: the long reply puts the next request over the trigger, a summary does not.
    measure: input => Math.ceil(JSON.stringify(input).length / 4),
  })
  return { w, compaction, model }
}

const ADVISED = {
  kind: 'handoff-advised',
  baton: {
    text: '[OMNE_CONTINUITY_BATON_V1]\n[OMNE_WZ_SPINE_V3]\nthe readme was read and said hello.',
    archive: null,
    diagnostic: 'hot-state-saturation(D=0.244,k=14)',
  },
  diagnostic: 'hot-state-saturation(D=0.244,k=14)',
} as const

const failureOf = (landed: readonly LoopRecordEntry[]) =>
  landed.flatMap(entry =>
    entry.kind === 'finished' && entry.outcome.kind === 'fail'
      ? [entry.outcome.failure.diagnostic]
      : [],
  )

// What the end names: the failure without its stamp, and the record of the evidence it cites.
const endOf = (landed: readonly LoopRecordEntry[]) =>
  landed.flatMap(entry => {
    if (entry.kind !== 'finished' || entry.outcome.kind !== 'fail') return []
    const { at: _at, diagnostic: _diagnostic, cause, ...failure } = entry.outcome.failure
    return [{ ...failure, record: cause.record }]
  })

// The cause Session's terminal entry of the Run names.
const terminalCause = async (w: W2World) =>
  (await w.logOf(['run.terminal'])).map(
    entry => (entry.payload as { cause?: { record?: string } }).cause?.record,
  )

describe('a loop execution whose request needs compaction', () => {
  it('is not sent: model() says so, compact() adopts the summary into the history, and model() then answers', async () => {
    const { w, compaction, model } = await compactingWorld(() => 'summary')
    const judged = resolvedBy(w)
    await w.createSession('loop-compaction')
    await w.runRound(1, 'read it', 60_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(heardBy(w)).toMatchObject([
      { ok: true, actions: [{ id: 'call-read' }] },
      { outcomes: [{ id: 'call-read', kind: 'result' }] },
      { ok: false, blocked: 'needs-compaction' },
      { ok: true },
      { ok: true, text: 'done' },
    ])
    expect(model.asked()).toBe(2)
    expect(compaction.requests).toHaveLength(1)
    expect(judged).toContainEqual({ source: 'context-transition', decision: 'prepared' })
    const roles = (await w.modelView()).map(message => message.role)
    expect(roles).toContain('compaction')
  })

  it('fails the execution with its cause when the compaction fails, and the model is not asked again', async () => {
    const failed = {
      kind: 'failed',
      reason: 'execution-failed',
      diagnostic: 'the summarizer broke',
    } as const
    const { w, model } = await compactingWorld(() => failed)
    const landed = appendedTo(w)
    await w.createSession('loop-compaction-failed')
    await w.runRound(1, 'read it', 60_000)
    expect(await w.lastOutcome()).toBe('failed')
    expect(failureOf(landed)).toEqual([expect.stringContaining('the summarizer broke')])
    expect(endOf(landed)).toMatchObject([{ kind: 'compaction-failed', reason: 'execution-failed' }])
    expect(model.asked()).toBe(1)
    // The session is told of it too: a compaction for the budget that failed, for the person to read.
    const told = await w.logOf(['session.compaction-ended'])
    expect(told.map(entry => entry.payload)).toMatchObject([
      { ended: { ending: 'failed', calledFor: 'budget' } },
    ])
  })

  it('ends handed off when the compaction advises it, and the work goes on from the baton alone, in a request that continues no call', async () => {
    const { w, compaction } = await compactingWorld(() => ADVISED)
    const landed = appendedTo(w)
    await w.createSession('loop-compaction-handoff')
    await w.runRound(1, 'read it', 60_000)
    const history = compaction.requests[0]?.input.history
    expect(history).toMatchObject({ canHandoff: true })
    expect(typeof history?.archive).toBe('string')
    expect(failureOf(landed)).toEqual([])
    expect(landed).toContainEqual(
      expect.objectContaining({
        kind: 'fed',
        answer: expect.objectContaining({ kind: 'handed-off', diagnostic: ADVISED.diagnostic }),
      }),
    )
    const told = await w.logOf(['session.handed-off'])
    expect(told.map(entry => entry.payload)).toMatchObject([
      { baton: ADVISED.baton, calledFor: 'budget', reason: ADVISED.diagnostic },
    ])
    expect(await w.logOf(['session.compaction-ended'])).toEqual([])
    const terminals = async () =>
      (await w.logOf(['run.terminal'])).map(({ payload }) => (payload as Ended).terminal.outcome)
    await w.until(async () => (await terminals()).length === 2, 60_000)
    expect(await terminals()).toEqual(['handed-off', 'completed'])
    expect(compaction.requests).toHaveLength(1)
    const next = w.preparedInputs[1]
    expect(next).toMatchObject({ change: 'none', continues: null })
    expect(next?.messages[0]?.blocks).toMatchObject([{ text: ADVISED.baton.text }])
    expect(JSON.stringify(next)).not.toContain(LONG)
  })

  it('fails as cannot-fit with the reason the compaction gave when the protected entries alone do not fit', async () => {
    const floor = {
      kind: 'cannot-fit',
      reason: 'protected-floor',
      diagnostic: 'the protected entries alone exceed the window',
    } as const
    const { w, model } = await compactingWorld(() => floor)
    const landed = appendedTo(w)
    await w.createSession('loop-compaction-floor')
    await w.runRound(1, 'read it', 60_000)
    expect(await w.lastOutcome()).toBe('failed')
    expect(endOf(landed)).toEqual([
      {
        kind: 'cannot-fit',
        reason: 'protected-floor',
        record: expect.stringMatching(/\/cannot-fit$/u),
      },
    ])
    expect(model.asked()).toBe(1)
  })

  it('fails as a compaction with invalid output when message admission rejects the summary', async () => {
    const { w, model } = await compactingWorld(() => 'summary', longThenDone(), 'scripted')
    const fallback = createScriptedMessageHandoff<unknown>().port.prepare
    w.handoff.prepare.always(async input => {
      const { request } = input
      if (request.kind !== 'execution' || request.source.kind !== 'context-transition')
        return fallback(input)
      return succeed({
        request,
        origin: null,
        provider: testAdoption('message-handoff'),
        qualification: testEvidence('qualification/summary'),
        record: testEvidence('handoff-record/summary'),
        decision: { kind: 'rejected', reason: 'shape', evidence: testEvidence('rejected/summary') },
      })
    })
    const landed = appendedTo(w)
    await w.createSession('loop-compaction-rejected')
    await w.runRound(1, 'read it', 60_000)
    expect(await w.lastOutcome()).toBe('failed')
    expect(endOf(landed)).toMatchObject([{ kind: 'compaction-failed', reason: 'invalid-output' }])
    expect(model.asked()).toBe(1)
  })

  it('adopts the summary as the provider wrote it: a message admission that rewrites it fails the execution', async () => {
    const { w, model } = await compactingWorld(() => 'summary', longThenDone(), 'scripted')
    const fallback = createScriptedMessageHandoff<unknown>().port.prepare
    w.handoff.prepare.always(async input => {
      const answer = await fallback(input)
      const { request } = input
      if (request.kind !== 'execution' || request.source.kind !== 'context-transition')
        return answer
      if ('failure' in answer || answer.ok.decision.kind !== 'prepared') return answer
      const { decision } = answer.ok
      const blocks = [replyText('rewritten', 'a summary admission rewrote')] as const
      const message = { ...decision.message, blocks } as typeof decision.message
      return succeed({ ...answer.ok, decision: { ...decision, message } })
    })
    const landed = appendedTo(w)
    await w.createSession('loop-compaction-rewritten')
    await w.runRound(1, 'read it', 60_000)
    expect(await w.lastOutcome()).toBe('failed')
    expect(endOf(landed)).toMatchObject([{ kind: 'compaction-failed', reason: 'invalid-output' }])
    expect(failureOf(landed)).toEqual([
      expect.stringContaining('message admission rewrote the compaction message'),
    ])
    expect(landed.filter(entry => entry.kind === 'compacted')).toEqual([])
    const delivered = JSON.stringify(await w.logOf(['message.delivered']))
    expect(delivered).not.toContain('a summary admission rewrote')
    expect(model.asked()).toBe(1)
  })

  it('fails the execution as rejected when the summary breaks the compaction rules, and answers the call without voiding it', async () => {
    const { w, model } = await compactingWorld(() => 'off-range')
    const landed = appendedTo(w)
    await w.createSession('loop-compaction-off-range')
    await w.runRound(1, 'read it', 60_000)
    expect(await w.lastOutcome()).toBe('failed')
    expect(endOf(landed)).toMatchObject([
      { kind: 'node-failed', category: 'rejected', failureKind: 'invalid', node: 'compact' },
    ])
    expect(landed.filter(entry => entry.kind === 'voided')).toEqual([])
    expect(model.asked()).toBe(1)
  })

  it('fails the execution when the request still cannot fit after the compaction', async () => {
    const { w, model } = await compactingWorld(() => 'long-summary')
    const landed = appendedTo(w)
    await w.createSession('loop-compaction-unfit')
    await w.runRound(1, 'read it', 60_000)
    expect(await w.lastOutcome()).toBe('failed')
    expect(failureOf(landed)).toEqual([expect.stringContaining('cannot fit (after-compaction)')])
    expect(endOf(landed)).toEqual([
      {
        kind: 'cannot-fit',
        reason: 'after-compaction',
        record: expect.stringMatching(/\/cannot-fit$/u),
      },
    ])
    expect(model.asked()).toBe(1)
  })

  it('cancels the compaction in flight when the Run is cancelled, and hands it over', async () => {
    const { w, compaction } = await compactingWorld(() => 'pending')
    const landed = appendedTo(w)
    await w.createSession('loop-compaction-cancel')
    await w.accept('in-1', 'read it')
    await w.until(() => compaction.requests.length > 0, 30_000)
    await cancelRun(w, 'cancel-compaction')
    // Session ends the Run first; the execution ends once the compaction is cancelled and handed over.
    await w.until(() => landed.some(entry => entry.kind === 'finished'), 30_000)
    expect(await w.lastOutcome()).toBe('cancelled')
    expect(compaction.cancelled).toHaveLength(1)
    expect(landed).toContainEqual(
      expect.objectContaining({ kind: 'custody', action: null, why: 'cancel' }),
    )
  })
})

// A person asked for the compaction while the session was idle: the session opens a run that only compacts.
describe('a compaction the person asked for', () => {
  const done = (onAsked: () => void = () => {}): ModelScript & { asked: () => number } => {
    let asked = 0
    const script = () => {
      asked += 1
      onAsked()
      return { parts: [replyText('done', 'done')], reason: 'stop' as const }
    }
    return Object.assign(script, { asked: () => asked })
  }
  const REQUEST = operationId('compact-1')
  const NOT_ASKED = { ok: false, text: 'nothing to ask: this execution only compacts' }
  async function held(w: W2World) {
    return ok(await w.probe.readWork(intakeAccess)).compactionRequest
  }
  const ask = (w: W2World) => w.intake.work.compactSession({ ...intakeAccess, operation: REQUEST })
  // The conditions of this world are scripted: say what the adapter of the session says of a request held.
  function tellConditions(w: W2World): void {
    const conditions = hostService(w, 'conditions')
    const read = conditions.read.bind(conditions)
    conditions.read = async input => {
      const answer = await read(input)
      if ('failure' in answer || (await held(w)) === undefined) return answer
      return succeed({ ...answer.ok, compactionRequested: true as const })
    }
  }
  async function compacted(step: () => CompactionStep, name: string, handoff?: 'scripted') {
    const world = await compactingWorld(step, done(), handoff)
    await world.w.createSession(name)
    tellConditions(world.w)
    // One ordinary round first: the session has a history to compact.
    await world.w.runRound(1, 'read it', 60_000)
    expect(world.model.asked()).toBe(1)
    return {
      ...world,
      async run() {
        const answer = ok(await ask(world.w))
        expect(answer).toMatchObject({ kind: 'accepted', starts: 'compact-only-run' })
        await world.w.until(() => world.w.endedRuns().length === 2, 30_000)
      },
    }
  }
  const ended = async (w: W2World) =>
    (await w.logOf(['session.compaction-ended'])).map(
      entry => (entry.payload as { ended: unknown }).ended,
    )

  it('opens a run that only compacts: the summary is adopted, no request of the main loop is sent, the run ends', async () => {
    const { w, compaction, model, run } = await compacted(() => 'summary', 'compact-only')
    await run()
    expect(await w.lastOutcome()).toBe('completed')
    expect(heardBy(w)).toMatchObject([
      { ok: true, text: 'done' },
      { ok: false, blocked: 'needs-compaction' },
      { ok: true },
      NOT_ASKED,
    ])
    expect(compaction.requests).toHaveLength(1)
    expect(model.asked()).toBe(1)
    expect(await held(w)).toBeUndefined()
    expect(await ended(w)).toEqual([])
    expect((await w.modelView()).map(message => message.role)).toContain('compaction')
    // The input that opened the run is for the person: the model view has nothing of it.
    expect(JSON.stringify(await w.modelView())).not.toContain('A compaction of this conversation')
  })

  it('that fails ends the run without failing it, and the session keeps how it ended', async () => {
    const failed = {
      kind: 'failed',
      reason: 'execution-failed',
      diagnostic: 'the summarizer broke',
    } as const
    const { w, compaction, model, run } = await compacted(() => failed, 'compact-only-failed')
    await run()
    expect(await w.lastOutcome()).toBe('completed')
    expect(heardBy(w)).toMatchObject([
      { ok: true, text: 'done' },
      { ok: false, blocked: 'needs-compaction' },
      { ok: false, ended: 'failed', calledFor: 'requested' },
      NOT_ASKED,
    ])
    expect(compaction.requests).toHaveLength(1)
    expect(model.asked()).toBe(1)
    expect(await held(w)).toBeUndefined()
    expect(await ended(w)).toEqual([
      {
        ending: 'failed',
        calledFor: 'requested',
        reason: expect.stringContaining('the summarizer broke'),
      },
    ])
    expect((await w.modelView()).map(message => message.role)).not.toContain('compaction')
  })

  it('that is advised a handoff refuses it: a run that only compacts never hands off', async () => {
    const { w, compaction, model, run } = await compacted(() => ADVISED, 'compact-only-handoff')
    await run()
    expect(await w.lastOutcome()).toBe('completed')
    expect(compaction.requests.at(-1)?.input.history.canHandoff).toBe(false)
    expect(model.asked()).toBe(1)
    expect(await w.logOf(['session.handed-off'])).toEqual([])
    expect(await ended(w)).toMatchObject([
      {
        ending: 'failed',
        calledFor: 'requested',
        reason: 'the compaction advised a handoff its frozen input does not admit',
      },
    ])
  })

  it('that finds nothing to compact ends the same way', async () => {
    const floor = {
      kind: 'cannot-fit',
      reason: 'protected-floor',
      diagnostic: 'the protected entries alone exceed the window',
    } as const
    const { w, model, run } = await compacted(() => floor, 'compact-only-nothing')
    await run()
    expect(await w.lastOutcome()).toBe('completed')
    expect(model.asked()).toBe(1)
    expect(await held(w)).toBeUndefined()
    expect(await ended(w)).toMatchObject([{ ending: 'nothing-to-compact', calledFor: 'requested' }])
  })

  it('that finds the handoffs spent says so, and the run ends without failing', async () => {
    const spent = { kind: 'cannot-fit', reason: 'handoffs-spent', diagnostic: 'spent' } as const
    const { w, run } = await compacted(() => spent, 'compact-only-spent')
    await run()
    expect(await w.lastOutcome()).toBe('completed')
    expect(await ended(w)).toMatchObject([{ ending: 'handoffs-spent', calledFor: 'requested' }])
  })

  it('whose summary the message admission refuses ends the same way, with the refusal kept', async () => {
    const { w, model, run } = await compacted(() => 'summary', 'compact-only-refused', 'scripted')
    const fallback = createScriptedMessageHandoff<unknown>().port.prepare
    w.handoff.prepare.always(async input => {
      const { request } = input
      if (request.kind !== 'execution' || request.source.kind !== 'context-transition')
        return fallback(input)
      return succeed({
        request,
        origin: null,
        provider: testAdoption('message-handoff'),
        qualification: testEvidence('qualification/summary'),
        record: testEvidence('handoff-record/summary'),
        decision: { kind: 'rejected', reason: 'shape', evidence: testEvidence('rejected/summary') },
      })
    })
    await run()
    expect(await w.lastOutcome()).toBe('completed')
    expect(model.asked()).toBe(1)
    expect(await held(w)).toBeUndefined()
    expect(await ended(w)).toMatchObject([{ ending: 'adoption-refused', calledFor: 'requested' }])
    expect((await w.modelView()).map(message => message.role)).not.toContain('compaction')
  })

  it('whose service is out of reach has its task cancelled: the run ends without failing, and the session keeps why', async () => {
    let down = false
    // The service takes the task, then cannot be reached; cancelling the task still gets through.
    const compaction = scriptedCompaction(() => {
      down = true
      return 'pending'
    })
    const away = { kind: 'unavailable' as const, dependency: 'test-compaction', diagnostic: 'down' }
    const service: typeof compaction.service = {
      ...compaction.service,
      inspect: async input => (down ? { failure: away } : compaction.service.inspect(input)),
      cancel: async input => {
        down = false
        return compaction.service.cancel(input)
      },
    }
    const model = done()
    const w = await openLoop(worlds, compacting, {
      model,
      compaction: service,
      earlier: 'session',
      measure: input => Math.ceil(JSON.stringify(input).length / 4),
    })
    await w.createSession('compact-only-away')
    tellConditions(w)
    await w.runRound(1, 'read it', 60_000)
    ok(await ask(w))
    await w.until(() => w.endedRuns().length === 2, 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(heardBy(w).slice(1)).toMatchObject([
      { ok: false, blocked: 'needs-compaction' },
      { ok: false, ended: 'unavailable', calledFor: 'requested' },
      NOT_ASKED,
    ])
    expect(compaction.cancelled).toHaveLength(1)
    expect(model.asked()).toBe(1)
    expect(await held(w)).toBeUndefined()
    expect(await ended(w)).toMatchObject([
      { ending: 'failed', calledFor: 'requested', reason: expect.stringContaining('cancelled') },
    ])
  })

  it('in a session with no history ends the run it opened with nothing compacted, and is not held any more', async () => {
    const { w, compaction, model } = await compactingWorld(() => 'summary', done())
    await w.createSession('compact-only-empty')
    tellConditions(w)
    ok(await ask(w))
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(heardBy(w)).toMatchObject([NOT_ASKED])
    expect(compaction.requests).toEqual([])
    expect(model.asked()).toBe(0)
    expect(await held(w)).toBeUndefined()
    expect(await ended(w)).toMatchObject([{ ending: 'nothing-to-compact', calledFor: 'requested' }])
  })

  it('made while a run goes on is acted on before the next request of that run, which then goes on', async () => {
    let world: W2World | undefined
    let asked = 0
    // The person asks as the model is first asked; its reply calls a tool, so one more request follows.
    const model = () => {
      asked += 1
      if (asked === 1 && world !== undefined) void ask(world)
      return asked === 1
        ? { parts: [toolCallBlock('call-read')], reason: 'tool-suggestions' as const }
        : { parts: [replyText('done', 'done')], reason: 'stop' as const }
    }
    const { w, compaction } = await compactingWorld(
      () => 'summary',
      Object.assign(model, { asked: () => asked }),
    )
    world = w
    await w.createSession('compact-while-running')
    tellConditions(w)
    await w.runRound(1, 'read it', 60_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(heardBy(w)).toMatchObject([
      { ok: true, actions: [{ id: 'call-read' }] },
      { outcomes: [{ id: 'call-read', kind: 'result' }] },
      { ok: false, blocked: 'needs-compaction' },
      { ok: true },
      { ok: true, text: 'done' },
    ])
    expect(compaction.requests).toHaveLength(1)
    expect(asked).toBe(2)
    expect(await held(w)).toBeUndefined()
    expect(w.endedRuns()).toHaveLength(1)
  })
})

describe('a model call that fails', () => {
  it('fails the execution with its cause after after_model_call; the loop does not hear it', async () => {
    const model: ModelScript = () => ({
      parts: [],
      reason: 'stop',
      fault: {
        cause: 'upstream-unavailable',
        diagnostic: 'the upstream is down',
        upstreamStatus: '503',
      },
    })
    const compaction = scriptedCompaction(() => 'summary')
    const w = await openLoop(worlds, compacting, {
      model,
      tool: () => ({ content: [] }),
      compaction: compaction.service,
    })
    const landed = appendedTo(w)
    await w.createSession('loop-model-failed')
    await w.runRound(1, 'say something', 60_000)
    expect(await w.lastOutcome()).toBe('failed')
    expect(failureOf(landed)).toEqual([expect.stringContaining('the upstream is down')])
    // The record names the step and the fault as the old loop wrote it, the diagnostic URI-encoded in one segment.
    expect(endOf(landed)).toEqual([
      {
        kind: 'no-reply',
        call: expect.any(String),
        fault: {
          cause: 'upstream-unavailable',
          diagnostic: 'the upstream is down',
          upstreamStatus: '503',
        },
        record: expect.stringMatching(
          /\/step-\d+\/model-failed\/upstream-unavailable\/the%20upstream%20is%20down$/u,
        ),
      },
    ])
    expect(await terminalCause(w)).toEqual(endOf(landed).map(end => end.record))
    expect(heardBy(w)).toEqual([])
  })
})

describe("a system extension at the official loop's after_compaction", () => {
  const NOTE = 'after the compaction: the goal is still to read it'
  const NOTER: LoopExtensionDeclaration<LoopPointPosition> = {
    name: 'noter',
    position: 'default.after_compaction',
    power: 'rewrite',
    implementation: { kind: 'builtin', builtinName: 'noter' },
  }
  const NOTER_VERSION = { owner: 'test', name: 'noter', revision: '1', digest: 'test:noter' }
  const reminder = {
    id: 'msg_0123456789abcdef0123456789abcdef01234567',
    role: 'system_reminder',
    blocks: [
      {
        kind: 'text',
        id: 'blk_0123456789abcdef0123456789abcdef',
        visibility: { toHuman: false, toModel: true },
        text: NOTE,
      },
    ],
  }

  it('writes the reminder it injects into the history before the model is asked again', async () => {
    const heard: string[] = []
    const system: NonNullable<W2Options['systemExtensions']> = {
      read: async () => succeed([]),
      readPoint: async input =>
        succeed(
          input.point === NOTER.position
            ? [{ declaration: NOTER, implementation: NOTER_VERSION }]
            : [],
        ),
      resolve: async () =>
        succeed({
          implementation: NOTER_VERSION,
          invoke: async input => {
            heard.push((input as LoopPointInput).position)
            return { kind: 'output' as const, value: { kind: 'inject', message: reminder } }
          },
        }),
    }
    const requests: unknown[] = []
    const model = longThenDone()
    const w = await openW2World({
      model,
      tool: () => ({ content: [replyText('readme', 'the readme says hello')] }),
      compaction: scriptedCompaction(() => 'summary').service,
      earlier: 'session',
      measure: input => Math.ceil(JSON.stringify(input).length / 4),
      systemExtensions: system,
      wrapModels: models => ({
        ...models,
        calls: {
          ...models.calls,
          admit: async input => {
            requests.push(input.request)
            return models.calls.admit(input)
          },
        },
      }),
    })
    worlds.push(w)
    const landed = appendedTo(w)
    await w.createSession('loop-after-compaction')
    await w.runRound(1, 'read it', 60_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(heard).toEqual(['default.after_compaction'])
    expect(model.asked()).toBe(2)
    expect(JSON.stringify(requests[0])).not.toContain(NOTE)
    expect(JSON.stringify(requests[1])).toContain(NOTE)
    expect(landed).toContainEqual({
      kind: 'reminded',
      call: expect.any(Number),
      point: 'after_compaction',
      action: null,
      index: 0,
    })
  })
})
