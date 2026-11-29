// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { LoopData, LoopRecordEntry } from '@omne-harness/agent-contract'
import type { LoopScript } from '@omne-harness/agent-contract/testing'
import { scriptedCompaction, type CompactionStep } from './compaction-world.ts'
import { appendedTo, cancelRun, openLoop, resolvedBy } from './loop-world.ts'
import { replyText, toolCallBlock, type ModelScript, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

type Reply = Readonly<{ blocked?: string; actions?: readonly { id: string }[] }>

// The loop compacts when model() says the request needs it, then asks again; actions are acted as they come.
const heard: LoopData[] = []
const compacting: LoopScript = async call => {
  heard.splice(0)
  await call('take')
  let reply = (await call('model')) as Reply
  for (;;) {
    heard.push(reply as LoopData)
    if (reply.blocked === 'needs-compaction') heard.push(await call('compact'))
    else if ((reply.actions ?? []).length > 0)
      heard.push(await call('act', { ids: (reply.actions ?? []).map(action => action.id) }))
    else break
    reply = (await call('model')) as Reply
  }
  return call('finish')
}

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

async function compactingWorld(step: (request: unknown) => CompactionStep, model = longThenDone()) {
  const compaction = scriptedCompaction(step)
  const w = await openLoop(worlds, compacting, {
    model,
    tool: () => ({ content: [replyText('readme', 'the readme says hello')] }),
    compaction: compaction.service,
    earlier: 'session',
    // About four characters to a token: the long reply puts the next request over the trigger, a summary does not.
    measure: input => Math.ceil(JSON.stringify(input).length / 4),
  })
  return { w, compaction, model }
}

const failureOf = (landed: readonly LoopRecordEntry[]) =>
  landed.flatMap(entry =>
    entry.kind === 'finished' && entry.outcome.kind === 'fail'
      ? [entry.outcome.failure.diagnostic]
      : [],
  )

describe('a loop execution whose request needs compaction', () => {
  it('is not sent: model() says so, compact() adopts the summary into the history, and model() then answers', async () => {
    const { w, compaction, model } = await compactingWorld(() => 'summary')
    const judged = resolvedBy(w)
    await w.createSession('loop-compaction')
    await w.runRound(1, 'read it', 60_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(heard).toMatchObject([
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
    expect(model.asked()).toBe(1)
  })

  it('fails the execution when the request still cannot fit after the compaction', async () => {
    const { w, model } = await compactingWorld(() => 'long-summary')
    const landed = appendedTo(w)
    await w.createSession('loop-compaction-unfit')
    await w.runRound(1, 'read it', 60_000)
    expect(await w.lastOutcome()).toBe('failed')
    expect(failureOf(landed)).toEqual([expect.stringContaining('cannot fit (after-compaction)')])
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
    expect(heard).toEqual([])
  })
})
