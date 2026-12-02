// @module-tag slow
// The properties of `agent/verification/run-lifecycle` on the engine, each named after its property.
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentLoopJournal, LoopRecordEntry } from '@omne-harness/agent-contract'
import type { LoopScript } from '@omne-harness/agent-contract/testing'
import {
  createScriptedMessageHandoff,
  testAdoption,
  testEvidence,
} from '@omne-harness/agent/testing'
import { succeed } from '@omne-harness/operation-result'
import { appendedTo, loopJournal, openLoop, openOfficial, silent } from './loop-world.ts'
import { replyText, toolCallBlock, type ModelScript, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

function counted(script: ModelScript): ModelScript & { asked: () => number } {
  let asked = 0
  const each: ModelScript = input => {
    asked += 1
    return script(input)
  }
  return Object.assign(each, { asked: () => asked })
}

const failures = (landed: readonly LoopRecordEntry[]) =>
  landed.flatMap(entry =>
    entry.kind === 'finished' && entry.outcome.kind === 'fail' ? [entry.outcome.failure] : [],
  )

const reply = (text: string) => ({ parts: [replyText('said', text)], reason: 'stop' as const })

/** Message admission rejects the model replies `rejects` says, and lets every other message in. */
function rejecting(w: W2World, rejects: (replies: number) => boolean) {
  const fallback = createScriptedMessageHandoff<unknown>().port.prepare
  let replies = 0
  w.handoff.prepare.always(async input => {
    const { request } = input
    const isReply = request.kind === 'execution' && request.source.kind === 'model-reply'
    if (!isReply || !rejects((replies += 1))) return fallback(input)
    return succeed({
      request,
      origin: null,
      provider: testAdoption('message-handoff'),
      qualification: testEvidence('qualification/reply'),
      record: testEvidence(`handoff-record/reply-${replies}`),
      decision: { kind: 'rejected', reason: 'shape', evidence: testEvidence('rejected/reply') },
    })
  })
}

describe('RunLifecycle P2 on the engine: the limit counts calls', () => {
  it('counts each model call a rejected reply is sent again by: rejected every time, the execution fails over its call limit after three model calls', async () => {
    const model = counted(() => reply('a reply admission rejects'))
    const w = await openOfficial(worlds, {
      model,
      tool: () => ({ content: [] }),
      handoff: 'scripted',
      denialBackoffMs: 10,
      maxLoopCalls: 6,
    })
    rejecting(w, () => true)
    const landed = appendedTo(w)
    await w.createSession('lifecycle-rejected-counted')
    await w.accept('in-1', 'say something')
    await w.until(() => w.endedRuns().length === 1, 30_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['failed'])
    expect(failures(landed)).toMatchObject([{ kind: 'guard', limit: 'calls' }])
    expect(model.asked()).toBe(3)
  })

  it('does not count the fail that ends the execution: a script past its limit fails with its own reason, not over the limit', async () => {
    const giveUp: LoopScript = async call => {
      await call('take')
      await call('tool', { name: 'read_file', arguments: { path: 'README.md' } })
      return call('fail', 'gave up')
    }
    const w = await openLoop(worlds, giveUp, {
      model: silent,
      tool: () => ({ content: [replyText('read', 'read')] }),
      maxLoopCalls: 2,
    })
    const landed = appendedTo(w)
    await w.createSession('lifecycle-fail-not-counted')
    await w.accept('in-1', 'read it')
    await w.until(() => landed.some(entry => entry.kind === 'finished'), 30_000)
    expect(failures(landed)).toMatchObject([
      {
        kind: 'node-failed',
        category: 'exception',
        diagnostic: expect.stringContaining('gave up'),
      },
    ])
  })

  it('P2_CompleteIsFinal: completes only after a reply admission let in that proposes no action, not after one with actions or one it rejected', async () => {
    const model = counted(input =>
      input.index === 0
        ? { parts: [toolCallBlock('call-read')], reason: 'tool-suggestions' }
        : reply(input.index === 1 ? 'rejected' : 'the last word'),
    )
    const w = await openOfficial(worlds, {
      model,
      tool: () => ({ content: [replyText('read', 'read')] }),
      handoff: 'scripted',
      denialBackoffMs: 10,
    })
    rejecting(w, replies => replies === 2)
    const landed = appendedTo(w)
    await w.createSession('lifecycle-complete-final')
    await w.runRound(1, 'read it', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(model.asked()).toBe(3)
    // The calls of the run in order, models with how they were answered: the end follows the admitted plain reply.
    const answered = (call: number) => {
      const fed = landed.find(entry => entry.kind === 'fed' && entry.call === call)
      return fed?.kind === 'fed' ? fed.answer.kind : 'none'
    }
    const calls = landed.flatMap(entry =>
      entry.kind === 'asked' && (entry.target.kind === 'model' || entry.target.kind === 'act')
        ? [entry.target.kind === 'model' ? `model:${answered(entry.call)}` : 'act']
        : entry.kind === 'issued' && entry.target.kind === 'finish'
          ? [`finish:${entry.target.outcome.kind}`]
          : [],
    )
    expect(calls).toEqual([
      'model:received',
      'act',
      'model:rejected',
      'model:received',
      'finish:complete',
    ])
  })
})

describe('RunLifecycle P4 on the engine', () => {
  it('P4_WakeOnReceive: wakes as the result is saved, long before its check is due', async () => {
    const gate = Promise.withResolvers<void>()
    const reader: LoopScript = async call => {
      await call('take')
      await call('tool', { name: 'read_file', arguments: { path: 'README.md' } })
      return call('finish', 'read')
    }
    const w = await openLoop(worlds, reader, {
      model: silent,
      tool: () => ({ content: [replyText('read', 'read')], hold: gate.promise }),
      reconciliationDelaysMs: [3_600_000],
    })
    await w.createSession('lifecycle-wake')
    await w.accept('in-1', 'read it')
    await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
    // The drive goes to sleep on the call it waits for; only the saved result can end that wait now.
    await new Promise(resolve => setTimeout(resolve, 500))
    gate.resolve()
    await w.until(() => w.endedRuns().length === 1, 15_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
  })

  it('P4_NoResultLost: a reply pushed while no receiver takes it is pushed again and read, the Model asked once', async () => {
    let refused = 0
    const model = counted(() => reply('said it at last'))
    const w = await openOfficial(worlds, {
      model,
      tool: () => ({ content: [] }),
      wrapModelReceiver: receiver => ({
        ...receiver,
        push: async input =>
          (refused += 1) <= 15
            ? { failure: { kind: 'unavailable', dependency: 'receiver' } }
            : receiver.push(input),
      }),
    })
    await w.createSession('lifecycle-no-receiver')
    await w.runRound(1, 'say something', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(refused).toBeGreaterThan(15)
    expect(model.asked()).toBe(1)
    const texts = (await w.modelView()).filter(message => message.role === 'assistant')
    expect(JSON.stringify(texts)).toContain('said it at last')
  })
})

describe('RunLifecycle P6 on the engine: commits of a step', () => {
  // The model's bound CBase + CAct × actions, with the engine's constants: a step's own commits (take, ask, the two
  // model points, issue, prepare and feed the reply, processed, ask the batch, judge it, feed it, batch ready) and an
  // action's (its two points, sent, accepted, processed, prepare and say its message). No crash, refusal or wait here.
  const C_BASE = 12
  const C_ACT = 7

  /** A run whose reply proposes two calls Tool holds until `open`; the commits are counted step by step. */
  async function counting(name: string) {
    const gate = Promise.withResolvers<void>()
    const w = await openOfficial(worlds, {
      model: input =>
        input.index === 0
          ? {
              parts: [toolCallBlock('call-a'), toolCallBlock('call-b')],
              reason: 'tool-suggestions',
            }
          : reply('both read'),
      tool: () => ({ content: [replyText('read', 'read')], hold: gate.promise }),
    })
    const steps: number[] = []
    const actions: number[] = []
    const journal = loopJournal(w) as { appendLoop: AgentLoopJournal<unknown>['appendLoop'] }
    const append = journal.appendLoop.bind(journal)
    journal.appendLoop = async input => {
      const answer = await append(input)
      if (!('ok' in answer)) return answer
      if (input.append.some(entry => entry.kind === 'taken')) {
        steps.push(0)
        actions.push(0)
      }
      if (steps.length > 0) {
        steps[steps.length - 1]! += 1
        actions[actions.length - 1]! += input.append.filter(entry => entry.kind === 'judged').length
      }
      return answer
    }
    await w.createSession(name)
    await w.accept('in-1', 'read both')
    await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
    const total = () => steps.reduce((sum, count) => sum + count, 0)
    const done = async () => {
      gate.resolve()
      await w.until(() => w.endedRuns().length === 1, 30_000)
      expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    }
    return { steps, actions, total, done }
  }

  it('P6_CommitsBounded: waiting on a call Tool holds commits nothing, however many checks pass', async () => {
    const run = await counting('lifecycle-commits-wait')
    const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
    // The call is handed over and its association written; from then on the drive only waits.
    for (let last = -1; last !== run.total(); await pause(300)) last = run.total()
    const before = run.total()
    // Each check while the call is held asks Tool and writes nothing.
    await pause(2_000)
    expect(run.total()).toBe(before)
    await run.done()
  })

  it('P6_CommitsBounded: a step commits at most CBase + CAct × its actions', async () => {
    const run = await counting('lifecycle-commits-bound')
    await run.done()
    expect(run.actions).toEqual([2, 0])
    const over = run.steps.flatMap((commits, at) => {
      const bound = C_BASE + C_ACT * run.actions[at]!
      return commits > bound ? [{ step: at + 1, commits, bound }] : []
    })
    expect(over).toEqual([])
  })
})
