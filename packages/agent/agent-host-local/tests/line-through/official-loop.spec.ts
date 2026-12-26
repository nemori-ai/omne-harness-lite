// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { LoopExtensionDeclaration, LoopRecordEntry } from '@omne-harness/agent-contract'
import { straightLoop } from '@omne-harness/agent-contract/testing'
import { succeed } from '@omne-harness/operation-result'
import {
  createScriptedMessageHandoff,
  testAdoption,
  testEvidence,
  testToolDefinition,
} from '@omne-harness/agent/testing'
import { scriptedCompaction } from './compaction-world.ts'
import {
  appendedTo,
  cancelRun,
  heardBy,
  loopJournal,
  openLoop,
  openOfficial as officialIn,
} from './loop-world.ts'
import { intakeAccess, ok } from './world.ts'
import {
  replyText,
  toolCallBlock,
  type ModelScript,
  type W2Options,
  type W2World,
} from './w2-world.ts'

const worlds: W2World[] = []
const BROKEN_OFF = {
  cause: 'stream-lost',
  diagnostic: 'response-body-lost',
  upstreamStatus: null,
} as const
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

/** The model view from the first assistant message on: each role, and the text of a truncation reminder. */
const sinceFirstReply = async (w: W2World) => {
  const view = await w.modelView()
  return view
    .slice(view.findIndex(message => message.role === 'assistant'))
    .filter(message => message.role !== 'system_reminder' || message.id.endsWith('_truncated'))
    .map(message =>
      message.role === 'system_reminder'
        ? message.blocks.flatMap(block => (block.kind === 'text' ? [block.text] : [])).join('')
        : message.role,
    )
}

describe('take()', () => {
  it('answers the progression read as the step begins, and an empty batch at once', async () => {
    const stepper = straightLoop(['take', 'hear', 'model', 'act', 'take', 'hear'], {
      finish: 'done',
    })
    const w = await openLoop(worlds, stepper, {
      model: () => ({ parts: [toolCallBlock('call-read')], reason: 'tool-suggestions' }),
      tool: () => ({ content: [replyText('readme', 'the readme says hello')] }),
      progression: 'continue',
    })
    const landed = appendedTo(w)
    await w.createSession('loop-take')
    await w.runRound(1, 'read it', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(heardBy(w)).toEqual([
      {
        inputs: [{ id: expect.any(String), text: 'read it', source: 'test.person', media: [] }],
        progression: 'continue',
      },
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

  it('does not fail on a model call with no reply while a new input waits: the next step takes it and answers it', async () => {
    const release = Promise.withResolvers<void>()
    const model = counted(input =>
      input.index === 0
        ? {
            parts: [],
            reason: 'stop',
            hold: release.promise,
            fault: { cause: 'runtime-lost', diagnostic: 'gone', upstreamStatus: null },
          }
        : { parts: [replyText('second', 'second answer')], reason: 'stop' },
    )
    const w = await openOfficial({ model, tool: () => ({ content: [] }) })
    await w.createSession('official-unavailable-handed')
    await w.accept('in-1', 'first question')
    await w.until(() => w.modelCalls.length === 1, 15_000)
    await w.accept('in-2', 'and a second one')
    await w.until(
      async () =>
        ok(await w.transactions.readWork(intakeAccess)).handed.some(id => String(id) === 'in-2'),
      15_000,
    )
    release.resolve()
    await w.until(() => w.endedRuns().length >= 1, 30_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(model.asked()).toBe(2)
    expect(await assistantTexts(w)).toEqual(['second answer'])
  })

  it('fails on a model call with no reply when no new input waits, and asks the Model once', async () => {
    const model = counted(() => ({
      parts: [],
      reason: 'stop',
      fault: { cause: 'runtime-lost', diagnostic: 'gone', upstreamStatus: null },
    }))
    const w = await openOfficial({ model, tool: () => ({ content: [] }) })
    await w.createSession('official-unavailable')
    await w.runRound(1, 'say hello', 30_000)
    expect(await w.lastOutcome()).toBe('failed')
    expect(model.asked()).toBe(1)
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

  it('hands batch_ready the scope of the batch, not what the tools said: a big batch of long results passes', async () => {
    const CALLS = 70
    const model = counted(input =>
      input.index === 0
        ? {
            parts: Array.from({ length: CALLS }, (_, at) => toolCallBlock(`call-${at}`)),
            reason: 'tool-suggestions',
          }
        : { parts: [replyText('done', 'all read')], reason: 'stop' },
    )
    const w = await openOfficial({
      model,
      tool: index => ({ content: [replyText(`file-${index}`, 'x'.repeat(12_000))] }),
    })
    const landed = appendedTo(w)
    await w.createSession('official-big-batch')
    await w.runRound(1, 'read them all', 120_000)
    expect(await w.lastOutcome()).toBe('completed')
    const [handed] = landed.flatMap(entry => (entry.kind === 'pass-opened' ? [entry.object] : []))
    const { outcomes } = handed as Readonly<{ outcomes: readonly Record<string, unknown>[] }>
    expect(outcomes).toHaveLength(CALLS)
    expect(new Set(outcomes.map(outcome => Object.keys(outcome).sort().join()))).toEqual(
      new Set(['id,kind']),
    )
    expect(new Set(outcomes.map(outcome => outcome['kind']))).toEqual(new Set(['result']))
  }, 180_000)

  it('describes each action of a batch as often as any other, however far into the batch it is', async () => {
    const CALLS = 20
    const described = new Map<string, number>()
    const model = counted(input =>
      input.index === 0
        ? {
            parts: Array.from({ length: CALLS }, (_, at) => toolCallBlock(`call-${at}`)),
            reason: 'tool-suggestions',
          }
        : { parts: [replyText('done', 'all read')], reason: 'stop' },
    )
    const w = await openOfficial({
      model,
      tool: index => ({ content: [replyText(`file-${index}`, 'a file')] }),
      toolRequests: {
        describe: async input => {
          described.set(input.action, (described.get(input.action) ?? 0) + 1)
          return {
            ok: { kind: 'tool', definition: testToolDefinition(testAdoption('w2-read_file')) },
          }
        },
      },
    })
    await w.createSession('official-described')
    await w.runRound(1, 'read them all', 60_000)
    expect(await w.lastOutcome()).toBe('completed')
    const times = [...described.values()]
    expect(times).toHaveLength(CALLS)
    expect(new Set(times).size).toBe(1)
    expect(times[0]).toBeLessThanOrEqual(2)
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

// One member at one position, answering by how many times it was asked.
function memberAt(position: string, answer: (asked: number) => unknown) {
  const declaration = {
    name: 'member',
    position,
    power: 'veto',
    implementation: { kind: 'builtin', builtinName: 'member' },
  } as LoopExtensionDeclaration
  const implementation = { owner: 'test', name: 'member', revision: '1', digest: 'test:member' }
  let asked = 0
  const basis = { owner: 'test', record: 'r', revision: '1', digest: 'test:r' }
  const enabledExtensions: NonNullable<W2Options['enabledExtensions']> = {
    read: async input =>
      succeed({
        members: input.position === position ? [{ declaration, implementation }] : [],
        basis,
      }),
    readPoint: async input =>
      succeed({
        members:
          input.point === position ? [{ declaration: declaration as never, implementation }] : [],
        basis,
      }),
  }
  const install = (w: W2World) =>
    w.extensions.always(async () =>
      succeed({
        implementation,
        invoke: async () => ({ kind: 'output' as const, value: answer(++asked) as never }),
      }),
    )
  return { enabledExtensions, install, asked: () => asked }
}

const failures = (landed: readonly LoopRecordEntry[]) =>
  landed.flatMap(entry =>
    entry.kind === 'finished' && entry.outcome.kind === 'fail' ? [entry.outcome.failure] : [],
  )

describe('how the official loop ends', () => {
  it('fails as cannot fit when a member vetoes the compaction, and does not compact', async () => {
    const member = memberAt('default.before_compaction', () => ({
      kind: 'veto',
      reason: 'no summaries here',
    }))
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
      enabledExtensions: member.enabledExtensions,
    })
    member.install(w)
    const landed = appendedTo(w)
    await w.createSession('official-compaction-vetoed')
    await w.runRound(1, 'read it', 60_000)
    expect(await w.lastOutcome()).toBe('failed')
    expect(compaction.requests).toHaveLength(0)
    expect(failures(landed)).toMatchObject([
      {
        kind: 'cannot-fit',
        reason: 'after-compaction',
        diagnostic: expect.stringContaining('no summaries here'),
      },
    ])
  })

  it('still fails when the pass before the end vetoes that failure, and says the veto it did not take', async () => {
    const compacting = memberAt('default.before_compaction', () => ({
      kind: 'veto',
      reason: 'no summaries here',
    }))
    const ending = memberAt('before_terminal', () => ({ kind: 'veto', reason: 'not yet' }))
    const enabledExtensions = {
      ...compacting.enabledExtensions,
      read: ending.enabledExtensions.read,
    }
    let ended = 0
    let asked = 0
    const model: ModelScript = () =>
      ++asked === 1
        ? {
            parts: [replyText('long', 'memo '.repeat(1_200)), toolCallBlock('call-read')],
            reason: 'tool-suggestions',
          }
        : { parts: [replyText('done', 'done')], reason: 'stop' }
    const w = await openOfficial({
      model,
      tool: () => ({ content: [replyText('readme', 'the readme says hello')] }),
      compaction: scriptedCompaction(() => 'summary').service,
      earlier: 'session',
      measure: input => Math.ceil(JSON.stringify(input).length / 4),
      enabledExtensions,
    })
    w.extensions.always(async input => {
      const atEnd = JSON.stringify(input.passage).includes('before_terminal')
      if (atEnd) ended += 1
      const reason = atEnd ? 'not yet' : 'no summaries here'
      return succeed({
        implementation: { owner: 'test', name: 'member', revision: '1', digest: 'test:member' },
        invoke: async () => ({ kind: 'output' as const, value: { kind: 'veto', reason } as never }),
      })
    })
    const landed = appendedTo(w)
    await w.createSession('official-failure-vetoed')
    await w.runRound(1, 'read it', 60_000)
    expect(await w.lastOutcome()).toBe('failed')
    expect(ended).toBe(1)
    expect(failures(landed)).toMatchObject([
      {
        kind: 'cannot-fit',
        diagnostic: expect.stringMatching(
          /no summaries here; a veto before the end was not taken: not yet$/u,
        ),
      },
    ])
    expect((await assistantTexts(w)).filter(text => text.includes('veto'))).toEqual([])
  })

  it('does not pass batch_ready for a batch every action of which was denied, and takes another step', async () => {
    const member = memberAt('before_action', () => ({ kind: 'veto', reason: 'not here' }))
    const model = counted(input =>
      input.index === 0
        ? { parts: [toolCallBlock('call-a'), toolCallBlock('call-b')], reason: 'tool-suggestions' }
        : { parts: [replyText('done', 'neither read')], reason: 'stop' },
    )
    const w = await openOfficial({
      model,
      tool: () => ({ content: [replyText('readme', 'the readme says hello')] }),
      enabledExtensions: member.enabledExtensions,
    })
    member.install(w)
    const landed = appendedTo(w)
    await w.createSession('official-batch-denied')
    await w.runRound(1, 'read both', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(model.asked()).toBe(2)
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(landed.flatMap(entry => (entry.kind === 'pass-opened' ? [entry.point] : []))).toEqual([])
  })

  it('waits after a member vetoes the model call, and asks again once a new input comes', async () => {
    let released = false
    const member = memberAt('before_model_call', () =>
      released ? { kind: 'observed' } : { kind: 'veto', reason: 'not now' },
    )
    const model = counted(() => ({ parts: [replyText('said', 'said it')], reason: 'stop' }))
    const w = await openOfficial({
      model,
      tool: () => ({ content: [] }),
      enabledExtensions: member.enabledExtensions,
    })
    member.install(w)
    await w.createSession('official-model-vetoed')
    await w.accept('in-1', 'say something')
    await w.until(() => member.asked() >= 1, 15_000)
    // The vetoed step is neither taken for a completion nor tried again while no input comes.
    await new Promise(resolve => setTimeout(resolve, 1_000))
    expect(member.asked()).toBe(1)
    expect(w.endedRuns()).toEqual([])
    released = true
    await w.accept('in-2', 'now say it')
    await w.until(() => w.endedRuns().length >= 1, 30_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(model.asked()).toBe(1)
  })

  it('fails at once when a member vetoes the model call and nobody attends: there is no input to wait for (D1)', async () => {
    const member = memberAt('before_model_call', () => ({ kind: 'veto', reason: 'not now' }))
    const model = counted(() => ({ parts: [replyText('said', 'said it')], reason: 'stop' }))
    const w = await openOfficial({
      model,
      tool: () => ({ content: [] }),
      enabledExtensions: member.enabledExtensions,
    })
    member.install(w)
    const landed = appendedTo(w)
    const journal = loopJournal(w)
    const open = journal.openLoop.bind(journal)
    const pinned: unknown[] = []
    Object.assign(journal, {
      openLoop: (input: Parameters<typeof open>[0]) => {
        pinned.push(input.adoption)
        return open(input)
      },
    })
    await w.createSession('official-unattended-vetoed', { attendance: 'unattended' })
    await w.accept('in-1', 'say something')
    await w.until(() => w.endedRuns().length >= 1, 30_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['failed'])
    expect(pinned).toMatchObject([{ name: 'default', attendance: 'unattended' }])
    expect(JSON.stringify(failures(landed))).toContain(
      'the model call was blocked and there is nobody to wait for',
    )
    expect(member.asked()).toBe(1)
    expect(model.asked()).toBe(0)
  })

  it('goes on after a reply cut at a limit: keeps what was sealed, records the cut, asks again and finishes', async () => {
    const model = counted(input =>
      input.index === 0
        ? { parts: [replyText('half', 'the first half')], reason: 'limit', cut: 'and then' }
        : { parts: [replyText('rest', 'the rest')], reason: 'stop' },
    )
    const w = await openOfficial({ model, tool: () => ({ content: [] }) })
    const landed = appendedTo(w)
    await w.createSession('official-truncated')
    await w.runRound(1, 'write it all', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(model.asked()).toBe(2)
    expect(await assistantTexts(w)).toEqual(['the first half', 'the rest'])
    expect(
      landed.flatMap(entry =>
        entry.kind === 'fed' && entry.answer.kind === 'truncated' ? [entry.answer] : [],
      ),
    ).toEqual([
      {
        kind: 'truncated',
        consumption: expect.any(String),
        source: 'output-budget',
        dropped: [{ kind: 'text' }],
      },
    ])
    expect(await sinceFirstReply(w)).toEqual([
      'assistant',
      expect.stringMatching(/^Your previous reply stopped at the output limit of the model/),
      'assistant',
    ])
    expect(landed.filter(entry => entry.kind === 'truncation-reminded')).toEqual([
      { kind: 'truncation-reminded', call: expect.any(Number) },
    ])
  })

  it('goes on after a reply cut before anything was sealed: nothing enters the history for it', async () => {
    const model = counted(input =>
      input.index === 0
        ? { parts: [], reason: 'limit', cut: 'only half' }
        : { parts: [replyText('whole', 'a whole reply')], reason: 'stop' },
    )
    const w = await openOfficial({ model, tool: () => ({ content: [] }) })
    await w.createSession('official-truncated-empty')
    await w.runRound(1, 'say something', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(model.asked()).toBe(2)
    expect(await assistantTexts(w)).toEqual(['a whole reply'])
    const [reminder, reply] = (await w.modelView())
      .filter(message => message.role !== 'user')
      .filter(message => message.role !== 'system_reminder' || message.id.endsWith('_truncated'))
    expect(reminder).toMatchObject({ role: 'system_reminder' })
    expect(JSON.stringify(reminder)).not.toContain('were not run')
    expect(JSON.stringify(reminder)).toContain('Nothing of it was kept.')
    expect(reply).toMatchObject({ role: 'assistant' })
  })

  it('says nothing was kept after a reply that broke off before any block arrived whole, and asks again', async () => {
    const model = counted(input =>
      input.index === 0
        ? { parts: [], reason: 'stop', fault: BROKEN_OFF, cut: 'only half' }
        : { parts: [replyText('whole', 'a whole reply')], reason: 'stop' },
    )
    const w = await openOfficial({
      model,
      tool: () => ({ content: [] }),
      brokenReplyDelaysMs: [50],
    })
    await w.createSession('official-broken-empty')
    await w.runRound(1, 'say something', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(await assistantTexts(w)).toEqual(['a whole reply'])
    const reminders = (await w.modelView()).filter(message => message.id.endsWith('_truncated'))
    expect(reminders).toHaveLength(1)
    expect(JSON.stringify(reminders)).toContain('broke off')
    expect(JSON.stringify(reminders)).toContain('Nothing of it was kept.')
    expect(JSON.stringify(reminders)).not.toContain('were kept')
  })

  it('acts the calls a truncated reply sealed, never the one cut half-way, then asks again', async () => {
    const model = counted(input =>
      input.index === 0
        ? {
            parts: [toolCallBlock('call-whole')],
            reason: 'limit',
            cutCall: { tool: 'Files', value: '{"path":' },
          }
        : { parts: [replyText('done', 'read it')], reason: 'stop' },
    )
    const w = await openOfficial({
      model,
      tool: () => ({ content: [replyText('readme', 'the readme says hello')] }),
    })
    const landed = appendedTo(w)
    await w.createSession('official-truncated-call')
    await w.runRound(1, 'read and write', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(model.asked()).toBe(2)
    expect(w.tools.invoke.calls).toHaveLength(1)
    expect(
      landed.flatMap(entry =>
        entry.kind === 'fed' && entry.answer.kind === 'truncated' ? [entry.answer.dropped] : [],
      ),
    ).toEqual([[{ kind: 'tool-call', name: 'Files' }]])
    expect(await sinceFirstReply(w)).toEqual([
      'assistant',
      'tool',
      expect.stringContaining('These tool calls arrived only in part and were not run: Files.'),
      'assistant',
    ])
  })

  it('goes on after the stream of a reply broke off: keeps and acts what arrived whole, says it broke, asks again', async () => {
    const model = counted(input =>
      input.index === 0
        ? {
            parts: [replyText('said', 'reading it'), toolCallBlock('call-whole')],
            reason: 'stop',
            fault: BROKEN_OFF,
            cutCall: { tool: 'Files', value: '{"path":' },
          }
        : { parts: [replyText('done', 'read it')], reason: 'stop' },
    )
    const w = await openOfficial({
      model,
      tool: () => ({ content: [replyText('readme', 'the readme says hello')] }),
      brokenReplyDelaysMs: [50],
    })
    const landed = appendedTo(w)
    await w.createSession('official-broken')
    await w.runRound(1, 'read and write', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(model.asked()).toBe(2)
    expect(w.tools.invoke.calls).toHaveLength(1)
    expect(
      landed.flatMap(entry =>
        entry.kind === 'fed' && entry.answer.kind === 'truncated' ? [entry.answer] : [],
      ),
    ).toMatchObject([{ source: 'stream-broken', dropped: [{ kind: 'tool-call', name: 'Files' }] }])
    expect(await assistantTexts(w)).toEqual(['reading it', 'read it'])
    expect(await sinceFirstReply(w)).toEqual([
      'assistant',
      'tool',
      expect.stringMatching(/^The connection to the model broke off .* were not run: Files\./),
      'assistant',
    ])
  })

  it('fails with the real fault once replies broke off in a row more often than it waits for', async () => {
    const model = counted(() => ({ parts: [], reason: 'stop', fault: BROKEN_OFF, cut: 'half' }))
    const w = await openOfficial({
      model,
      tool: () => ({ content: [] }),
      brokenReplyDelaysMs: [10, 20],
    })
    const landed = appendedTo(w)
    await w.createSession('official-broken-always')
    await w.runRound(1, 'never arrives', 30_000)
    expect(await w.lastOutcome()).toBe('failed')
    expect(model.asked()).toBe(3)
    expect(failures(landed)).toMatchObject([{ kind: 'no-reply', fault: BROKEN_OFF }])
  })

  it('ends as cancelled while it waits after a broken-off reply, and does not wait the delay out', async () => {
    const model = counted(() => ({ parts: [], reason: 'stop', fault: BROKEN_OFF, cut: 'half' }))
    const w = await openOfficial({
      model,
      tool: () => ({ content: [] }),
      brokenReplyDelaysMs: [86_400_000],
    })
    const landed = appendedTo(w)
    await w.createSession('official-broken-cancelled')
    await w.accept('in-1', 'say something')
    await w.until(() => landed.some(e => e.kind === 'fed' && e.answer.kind === 'truncated'), 15_000)
    await cancelRun(w, 'while-waiting')
    await w.until(() => w.endedRuns().length >= 1, 15_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['cancelled'])
    expect(model.asked()).toBe(1)
  })

  it('fails at once on a fault that does not pass, though part of the reply had come', async () => {
    const fault = { ...BROKEN_OFF, cause: 'upstream-protocol' } as const
    const model = counted(() => ({ parts: [], reason: 'stop', fault, cut: 'half' }))
    const w = await openOfficial({ model, tool: () => ({ content: [] }) })
    const landed = appendedTo(w)
    await w.createSession('official-broken-for-good')
    await w.runRound(1, 'cannot be read', 30_000)
    expect(await w.lastOutcome()).toBe('failed')
    expect(model.asked()).toBe(1)
    expect(failures(landed)).toMatchObject([{ kind: 'no-reply', fault }])
  })

  it('ends over its call budget, not as completed, when every reply is cut', async () => {
    const model = counted(() => ({ parts: [], reason: 'limit', cut: 'half' }))
    const w = await openOfficial({ model, tool: () => ({ content: [] }), maxLoopCalls: 6 })
    const landed = appendedTo(w)
    await w.createSession('official-truncated-always')
    await w.runRound(1, 'never ends', 30_000)
    expect(await w.lastOutcome()).toBe('failed')
    expect(failures(landed)).toMatchObject([{ kind: 'guard', limit: 'calls' }])
    expect(model.asked()).toBeGreaterThan(1)
    expect(landed.filter(entry => entry.kind === 'truncation-reminded')).toHaveLength(
      model.asked() - 1,
    )
  })

  it('fails as over its budget, saying which, when its calls reach the limit', async () => {
    const model = counted(input => ({
      parts: [toolCallBlock(`call-${input.index}`)],
      reason: 'tool-suggestions',
    }))
    const w = await openOfficial({
      model,
      tool: () => ({ content: [replyText('read', 'read')] }),
      maxLoopCalls: 6,
    })
    const landed = appendedTo(w)
    await w.createSession('official-budget')
    await w.runRound(1, 'keep reading', 30_000)
    expect(await w.lastOutcome()).toBe('failed')
    const [ended] = w.endedRuns()
    expect(await w.runEnd(ended!.run)).toEqual({
      conclusion: 'fail',
      failure: { kind: 'guard' },
      standing: expect.any(Object),
    })
    expect(failures(landed)).toMatchObject([{ kind: 'guard', limit: 'calls' }])
    expect(model.asked()).toBe(2)
    expect(w.tools.invoke.calls).toHaveLength(1)
  })

  it('finishes past its call limit: the end itself is not a call the limit counts', async () => {
    const model = counted(() => ({ parts: [replyText('said', 'said it')], reason: 'stop' }))
    const w = await openOfficial({ model, tool: () => ({ content: [] }), maxLoopCalls: 2 })
    await w.createSession('official-budget-end')
    await w.runRound(1, 'say something', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(model.asked()).toBe(1)
  })

  it('ends with the standing it walked, and Session keeps it with the end as Agent wrote it (C311)', async () => {
    const model = counted(() => ({ parts: [replyText('said', 'said it')], reason: 'stop' }))
    const w = await openOfficial({ model, tool: () => ({ content: [] }) })
    const landed = appendedTo(w)
    await w.createSession('official-standing')
    await w.runRound(1, 'say something', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    const finished = landed.find(entry => entry.kind === 'finished')
    if (finished?.kind !== 'finished') throw new Error('the execution did not finish')
    expect(finished.standing.exits).toContainEqual({
      node: 'take',
      exit: 'taken',
      to: 'model',
      times: 1,
    })
    const [ended] = w.endedRuns()
    expect((await w.runEnd(ended!.run))?.standing).toEqual(finished.standing)
  })
  it.each([
    ['allowed', 'cancelled', 'cancelled', 0],
    ['denied', 'complete', 'completed', 1],
  ] as const)(
    'asks Session to cancel the Run when a member stops it as cancelled; control %s, the execution ends %s',
    async (decision, outcome, run, asked) => {
      const member = memberAt('before_model_call', () => ({
        kind: 'stop',
        terminal: 'cancelled',
        reason: 'the person left',
      }))
      const model = counted(() => ({ parts: [replyText('said', 'said it')], reason: 'stop' }))
      const w = await openOfficial({
        model,
        tool: () => ({ content: [] }),
        enabledExtensions: member.enabledExtensions,
      })
      member.install(w)
      w.access.check.always(input =>
        input.operation === 'control' && decision === 'denied'
          ? { kind: 'denied' }
          : { kind: 'allowed', evidence: testEvidence(`access/${input.operation}`) },
      )
      const landed = appendedTo(w)
      await w.createSession(`official-stop-${decision}`)
      await w.accept('in-1', 'say something')
      await w.until(() => landed.some(entry => entry.kind === 'finished'), 30_000)
      expect(landed.filter(entry => entry.kind === 'finished')).toEqual([
        { kind: 'finished', outcome: { kind: outcome }, standing: expect.any(Object) },
      ])
      // A stop is a request to cancel the Run, not a failure: Session cancels it, and the execution follows.
      await w.until(async () => (await w.lastOutcome()) !== null, 15_000)
      expect(await w.lastOutcome()).toBe(run)
      expect(model.asked()).toBe(asked)
    },
  )
})
