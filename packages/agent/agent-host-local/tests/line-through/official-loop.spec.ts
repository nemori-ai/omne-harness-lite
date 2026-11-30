// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { LoopData, LoopExtensionDeclaration } from '@omne-harness/agent-contract'
import type { LoopScript } from '@omne-harness/agent-contract/testing'
import { succeed } from '@omne-harness/operation-result'
import {
  createScriptedMessageHandoff,
  testAdoption,
  testEvidence,
} from '@omne-harness/agent/testing'
import { scriptedCompaction } from './compaction-world.ts'
import { appendedTo, openLoop, openOfficial as officialIn } from './loop-world.ts'
import { intakeAccess, ok } from './world.ts'
import {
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

const openOfficial = (options: Omit<W2Options, 'loops' | 'reception'>) =>
  officialIn(worlds, options)

function counted(script: ModelScript): ModelScript & { asked: () => number } {
  let asked = 0
  const each: ModelScript = input => {
    asked += 1
    return script(input)
  }
  return Object.assign(each, { asked: () => asked })
}

const assistantTexts = async (w: W2World) =>
  (await w.modelView())
    .filter(message => message.role === 'assistant')
    .flatMap(message =>
      message.blocks.flatMap(block => (block.kind === 'text' ? [block.text] : [])),
    )

describe('take()', () => {
  it('answers the progression read as the step begins, and an empty batch at once', async () => {
    const heard: LoopData[] = []
    const stepper: LoopScript = async call => {
      heard.splice(0)
      heard.push(await call('take'))
      const reply = (await call('model')) as Readonly<{ actions?: readonly { id: string }[] }>
      await call('act', { ids: (reply.actions ?? []).map(action => action.id) })
      heard.push(await call('take'))
      return call('finish', 'done')
    }
    const w = await openLoop(worlds, stepper, {
      model: () => ({ parts: [toolCallBlock('call-read')], reason: 'tool-suggestions' }),
      tool: () => ({ content: [replyText('readme', 'the readme says hello')] }),
      progression: 'continue',
    })
    const landed = appendedTo(w)
    await w.createSession('loop-take')
    await w.runRound(1, 'read it', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(heard).toEqual([
      { inputs: [{ id: expect.any(String), text: 'read it' }], progression: 'continue' },
      { inputs: [], progression: 'continue' },
    ])
    const fed = landed.flatMap(entry =>
      entry.kind === 'fed' && entry.answer.kind === 'inline' ? [entry.answer.value] : [],
    )
    expect(fed).toContainEqual({ inputs: [], progression: 'continue' })
  })
})

describe('the official loop default', () => {
  it('only replies: one model call, the reply in history, the round completed', async () => {
    const model = counted(() => ({ parts: [replyText('hi', 'hello there')], reason: 'stop' }))
    const w = await openOfficial({ model, tool: () => ({ content: [] }) })
    await w.createSession('official-reply')
    await w.runRound(1, 'say hello', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(model.asked()).toBe(1)
    expect(await assistantTexts(w)).toEqual(['hello there'])
  })

  it('acts a reply with two calls as one batch, passes batch_ready, then asks again and finishes', async () => {
    const model = counted(input =>
      input.index === 0
        ? {
            parts: [toolCallBlock('call-a'), toolCallBlock('call-b')],
            reason: 'tool-suggestions',
          }
        : { parts: [replyText('done', 'both read')], reason: 'stop' },
    )
    const w = await openOfficial({
      model,
      tool: () => ({ content: [replyText('readme', 'the readme says hello')] }),
    })
    const landed = appendedTo(w)
    await w.createSession('official-batch')
    await w.runRound(1, 'read both', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(model.asked()).toBe(2)
    expect(w.tools.invoke.calls).toHaveLength(2)
    expect(landed.flatMap(entry => (entry.kind === 'pass-opened' ? [entry.point] : []))).toEqual([
      'batch_ready',
    ])
    expect(await assistantTexts(w)).toEqual(['both read'])
  })

  it('compacts when the request needs it, through its two points, and asks again', async () => {
    let asked = 0
    const model: ModelScript = () =>
      ++asked === 1
        ? {
            parts: [replyText('long', 'memo '.repeat(1_200)), toolCallBlock('call-read')],
            reason: 'tool-suggestions',
          }
        : { parts: [replyText('done', 'done')], reason: 'stop' }
    const compaction = scriptedCompaction(() => 'summary')
    const w = await openOfficial({
      model,
      tool: () => ({ content: [replyText('readme', 'the readme says hello')] }),
      compaction: compaction.service,
      earlier: 'session',
      measure: input => Math.ceil(JSON.stringify(input).length / 4),
    })
    await w.createSession('official-compaction')
    await w.runRound(1, 'read it', 60_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(asked).toBe(2)
    expect(compaction.requests).toHaveLength(1)
    expect((await w.modelView()).map(message => message.role)).toContain('compaction')
  })

  it('does not end with an input Session handed to it and it did not take: it takes it and answers it first', async () => {
    const release = Promise.withResolvers<void>()
    const model = counted(input =>
      input.index === 0
        ? { parts: [replyText('first', 'first answer')], reason: 'stop', hold: release.promise }
        : { parts: [replyText('second', 'second answer')], reason: 'stop' },
    )
    const w = await openOfficial({ model, tool: () => ({ content: [] }) })
    await w.createSession('official-handed')
    await w.accept('in-1', 'first question')
    await w.until(() => w.modelCalls.length === 1, 15_000)
    await w.accept('in-2', 'and a second one')
    // Session counts an input it handed to the execution as the execution's to take: it lets an end through.
    await w.until(
      async () =>
        ok(await w.transactions.readWork(intakeAccess)).handed.some(id => String(id) === 'in-2'),
      15_000,
    )
    release.resolve()
    await w.until(() => w.endedRuns().length >= 1, 30_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(model.asked()).toBe(2)
    expect(await assistantTexts(w)).toEqual(['first answer', 'second answer'])
  })

  it('takes another step when the finish is vetoed, and finishes after the next reply', async () => {
    const GUARD: LoopExtensionDeclaration = {
      name: 'guard',
      position: 'before_terminal',
      power: 'veto',
      implementation: { kind: 'builtin', builtinName: 'guard' },
    }
    const version = { owner: 'test', name: 'guard', revision: '1', digest: 'test:guard' }
    let checked = 0
    const model = counted(input =>
      input.index === 0
        ? { parts: [replyText('first', 'first try')], reason: 'stop' }
        : { parts: [replyText('second', 'second try')], reason: 'stop' },
    )
    const w = await openOfficial({
      model,
      tool: () => ({ content: [] }),
      enabledExtensions: {
        read: async input =>
          succeed({
            members:
              input.position === 'before_terminal'
                ? [{ declaration: GUARD, implementation: version }]
                : [],
            basis: { owner: 'test', record: 'r', revision: '1', digest: 'test:r' },
          }),
      },
    })
    w.extensions.always(async () =>
      succeed({
        implementation: version,
        invoke: async () => {
          checked += 1
          return {
            kind: 'output' as const,
            value: checked === 1 ? { kind: 'veto', reason: 'not done yet' } : { kind: 'observed' },
          }
        },
      }),
    )
    await w.createSession('official-vetoed')
    await w.runRound(1, 'wrap up', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(model.asked()).toBe(2)
    expect(await assistantTexts(w)).toEqual(['first try', 'second try'])
  })

  it('sends a rejected reply again after the backoff as a new step, and keeps only the admitted one', async () => {
    const model = counted(input =>
      input.index === 0
        ? { parts: [replyText('bad', 'a reply admission rejects')], reason: 'stop' }
        : { parts: [replyText('good', 'a fine reply')], reason: 'stop' },
    )
    const w = await openOfficial({
      model,
      tool: () => ({ content: [] }),
      handoff: 'scripted',
      denialBackoffMs: 50,
    })
    let rejected = false
    const fallback = createScriptedMessageHandoff<unknown>().port.prepare
    w.handoff.prepare.always(async input => {
      const { request } = input
      const isReply = request.kind === 'execution' && request.source.kind === 'model-reply'
      if (!isReply || rejected) return fallback(input)
      rejected = true
      return succeed({
        request,
        origin: null,
        provider: testAdoption('message-handoff'),
        qualification: testEvidence('qualification/reply'),
        record: testEvidence('handoff-record/reply'),
        decision: { kind: 'rejected', reason: 'shape', evidence: testEvidence('rejected/reply') },
      })
    })
    await w.createSession('official-rejected')
    await w.runRound(1, 'say something', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(model.asked()).toBe(2)
    expect(await assistantTexts(w)).toEqual(['a fine reply'])
  })
})
