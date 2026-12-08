// @module-tag slow
import { loopsOf, type TestLoop } from './test-loops.ts'
import { afterEach, describe, expect, it } from 'vitest'
import { createAgentActionQualification } from '@omne-harness/agent'
import type {
  ActionAdmission,
  ExtensionInput,
  LoopData,
  LoopExtensionDeclaration,
  LoopPointDeclaration,
  LoopPointInput,
  LoopPointPosition,
  LoopRecordEntry,
  AgentLoopJournal,
} from '@omne-harness/agent-contract'
import { succeed } from '@omne-harness/operation-result'
import { reactLoop, straightLoop, hearThen } from '@omne-harness/agent-contract/testing'
import { testEvidence } from '@omne-harness/agent/testing'
import { loopGraphDigest } from '@omne-harness/session-contract'
import {
  agentJournalEntriesKey,
  agentLoopJournalKey,
  agentMaterialsKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import { appendedTo, fedInline, heardBy, listen, loopJournal } from './loop-world.ts'
import { ok } from './world.ts'
import {
  openW2World,
  replyText,
  toolCallBlock,
  type ModelScript,
  type ToolScript,
  type W2Options,
  type W2World,
} from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const README = 'the readme says hello'
const slowRead: ToolScript = () => ({ content: [replyText('readme', README)], delayMs: 800 })

const silent: ModelScript = () => {
  throw new Error('a session that chose a loop asks the Model nothing here')
}

async function openLooped(
  scripts: Readonly<Record<string, TestLoop>>,
  chosen: string,
  model: ModelScript = silent,
  wrapModels?: W2Options['wrapModels'],
  enabledExtensions?: W2Options['enabledExtensions'],
  systemExtensions?: W2Options['systemExtensions'],
  tool: ToolScript = slowRead,
) {
  const loops = loopsOf(scripts)
  const w = await openW2World({
    model,
    ...(wrapModels === undefined ? {} : { wrapModels }),
    ...(enabledExtensions === undefined ? {} : { enabledExtensions }),
    ...(systemExtensions === undefined ? {} : { systemExtensions }),
    tool,
    loops,
  })
  worlds.push(w)
  listen(w)
  loops.choose(chosen)
  return w
}

// What each opening pins, as it is opened: once the round ends the record may be settled and gone.
function pinsOf(w: W2World): unknown[] {
  const journal = loopJournal(w) as { openLoop: AgentLoopJournal<unknown>['openLoop'] }
  const pinned: unknown[] = []
  const open = journal.openLoop.bind(journal)
  journal.openLoop = async input => {
    const answer = await open(input)
    if ('ok' in answer) pinned.push(input.adoption)
    return answer
  }
  return pinned
}

async function recordOf(w: W2World) {
  const journal = w.ctx.get(agentLoopJournalKey)
  if (journal === undefined) throw new Error('no loop journal is assembled')
  return ok(await journal.loadLoop({ ...w.agentAccess, execution: await w.execution() }))
}

const GUARD: LoopExtensionDeclaration = {
  name: 'guard',
  position: 'before_action',
  power: 'veto',
  implementation: { kind: 'builtin', builtinName: 'guard' },
}
const GUARD_VERSION = { owner: 'test', name: 'guard', revision: '1', digest: 'test:guard' }

/** The tenant has one extension enabled at before_action; the implementation answers as `answer` says. */
async function guarded(w: W2World, answer: (input: ExtensionInput) => unknown) {
  w.extensions.always(async () =>
    succeed({
      implementation: GUARD_VERSION,
      invoke: async (input: ExtensionInput) => ({ kind: 'output' as const, value: answer(input) }),
    }),
  )
}

const enabledGuard: W2Options['enabledExtensions'] = {
  async read(input) {
    const members =
      input.position === 'before_action'
        ? [{ declaration: GUARD, implementation: GUARD_VERSION }]
        : []
    const basis = { owner: 'test', record: 'enabled/guard', revision: '1', digest: 'test:enabled' }
    return succeed({ members, basis })
  },
}

describe('a session that chose a loop', () => {
  it('keeps a request of any size and any keys: the record names it, the Journal keeps it once', async () => {
    const content = 'x'.repeat(6000)
    const writer = straightLoop(
      ['take', ['tool', 'read_file', { path: 'notes.md', content, role: 'draft' }], 'hear'],
      { finish: 'kept' },
    )
    const w = await openLooped({ writer }, 'writer')
    await w.createSession('loop-large-request')
    await w.runRound(1, 'write the notes', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(heardBy(w)).toMatchObject([{ ok: true }])
    expect(w.tools.invoke.calls).toHaveLength(1)
  })

  it('runs the graph handed in with the session, read back by its digest, and pins the digest (C304)', async () => {
    const handed = straightLoop(['take', ['tool', 'read_file', { path: 'README.md' }]], {
      finish: 'read',
    })
    const digest = loopGraphDigest(handed as never)
    const loops = loopsOf({}, {}, { handed })
    const w = await openW2World({ model: silent, tool: slowRead, loops })
    worlds.push(w)
    const pinned = pinsOf(w)
    loops.choose({ digest })
    await w.createSession(
      'loop-handed',
      { initialLoop: { digest, basis: testEvidence('loop') } },
      handed as never,
    )
    await w.runRound(1, 'read the readme', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.tools.invoke.calls).toHaveLength(1)
    expect(w.modelCalls).toEqual([])
    expect(pinned).toEqual([{ digest, attendance: 'attended', closing: 'custody' }])
  })

  it('is driven by its decider: one input taken, one tool call, the reply in history', async () => {
    const reader = straightLoop(['take', ['tool', 'read_file', { path: 'README.md' }], 'hear'], {
      reply: '"read: " + heard.text',
    })
    const w = await openLooped({ reader }, 'reader')
    await w.createSession('loop-reader')
    const round = w.runRound(1, 'read the readme', 30_000)
    await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
    const pending = await recordOf(w)
    expect(pending.entries.map(entry => entry.kind)).toEqual([
      'adopted',
      'agent-pass',
      'agent-passed',
      'taken',
      'fed',
      'asked',
      'agent-pass',
      'agent-passed',
      'issued',
    ])
    expect(pending.entries[5]).toMatchObject({
      call: 2,
      target: { kind: 'tool', tool: 'read_file', action: 'loop-call-2' },
      request: { name: 'read_file', arguments: { path: 'README.md' } },
    })
    expect(pending.entries[0]).toMatchObject({
      kind: 'adopted',
      adoption: { name: 'reader', version: '1', attendance: 'attended', closing: 'custody' },
    })
    await round
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.modelCalls).toEqual([])
    expect(w.tools.invoke.calls).toHaveLength(1)
    expect(fedInline(pending.entries, 1)).toMatchObject([{ inputs: [{ text: 'read the readme' }] }])
    expect(heardBy(w)).toMatchObject([{ ok: true, text: README }])
    const replies = (await w.modelView()).filter(message => message.role === 'assistant')
    expect(replies.at(-1)?.blocks).toMatchObject([{ kind: 'text', text: `read: ${README}` }])
  })

  it('asks admission only for the request its record holds, and asks again by the record when admission could not answer', async () => {
    const reader = straightLoop(['take', ['tool', 'read_file', { path: 'README.md' }]], {
      finish: 'read',
    })
    const w = await openLooped({ reader }, 'reader')
    const present = <T>(value: T | undefined): T => {
      if (value === undefined) throw new Error('a port the qualification reads is not assembled')
      return value
    }
    type Admit = Parameters<ActionAdmission<unknown>['admit']>[0]
    const seen: Record<string, unknown>[] = []
    async function observe(input: Admit) {
      const record = await recordOf(w)
      const qualifier = createAgentActionQualification({
        entries: present(w.ctx.get(agentJournalEntriesKey)),
        materials: present(w.ctx.get(agentMaterialsKey)),
        loops: present(w.ctx.get(agentLoopJournalKey)),
        toolRequests: w.toolRequestSource,
      })
      const other = JSON.stringify({ path: 'LICENSE' })
      seen.push({
        kinds: record.entries.map(entry => entry.kind),
        definition: record.definition,
        asked: await qualifier.qualify(input),
        other: await qualifier.qualify({ ...input, effectiveArguments: other }),
      })
    }
    w.admission.once(async input => {
      await observe(input)
      return { ok: { kind: 'unavailable', diagnostic: 'the policy is not readable now' } }
    })
    w.admission.once(async input => {
      await observe(input)
      return { ok: { kind: 'allow', evidence: testEvidence('admission/loop-call-2') } }
    })
    await w.createSession('loop-asked')
    await w.runRound(1, 'read the readme', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(seen).toHaveLength(2)
    for (const at of seen) {
      expect(at['kinds']).toEqual([
        'adopted',
        'agent-pass',
        'agent-passed',
        'taken',
        'fed',
        'asked',
        'agent-pass',
        'agent-passed',
      ])
      expect(at['asked']).toMatchObject({
        ok: { version: 1, agentDefinition: at['definition'], request: { action: 'loop-call-2' } },
      })
      expect(at['other']).toEqual({ failure: { kind: 'denied', action: 'qualify-action' } })
    }
  })

  it('asks the model on the session history: its reply enters history and the decider hears its text', async () => {
    const talker = straightLoop(['take', 'model', 'hear'])
    const w = await openLooped({ talker }, 'talker', () => ({
      parts: [replyText('hello', 'hello back')],
      reason: 'stop',
    }))
    await w.createSession('loop-talker')
    await w.runRound(1, 'hello there', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.modelCalls).toHaveLength(1)
    expect(heardBy(w)).toEqual([{ ok: true, text: 'hello back', actions: [] }])
    const view = await w.modelView()
    expect(view.map(message => message.role).slice(-2)).toEqual(['user', 'assistant'])
    expect(view.at(-1)?.blocks).toMatchObject([{ kind: 'text', text: 'hello back' }])
  })

  it('acts the action the model proposed: the tool message pairs it in history and the model hears it next', async () => {
    const worker = reactLoop({ hear: 'all' })
    let asked = 0
    const w = await openLooped({ worker }, 'worker', () => {
      asked += 1
      return asked === 1
        ? { parts: [toolCallBlock('call-read')], reason: 'tool-suggestions' }
        : { parts: [replyText('said', 'the readme says hello')], reason: 'stop' }
    })
    await w.createSession('loop-worker')
    await w.runRound(1, 'what does the readme say', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.modelCalls).toHaveLength(2)
    expect(w.tools.invoke.calls).toHaveLength(1)
    expect(heardBy(w)).toMatchObject([
      { ok: true, actions: [{ id: 'call-read', name: 'read_file' }] },
      { outcomes: [{ id: 'call-read', kind: 'result', ok: true, text: README }] },
      { ok: true, text: 'the readme says hello', actions: [] },
    ])
    const view = await w.modelView()
    expect(view.map(message => message.role).slice(-4)).toEqual([
      'user',
      'assistant',
      'tool',
      'assistant',
    ])
    expect(view.at(-3)?.blocks).toMatchObject([{ kind: 'tool_call', callId: 'call-read' }])
    expect(view.at(-2)?.blocks[0]).toMatchObject({ kind: 'tool_result', callId: 'call-read' })
  })

  it('acts a batch of two: the vetoed one takes its denial, the other runs after the barrier, and the answer lists both in the order named', async () => {
    const worker = reactLoop({ hear: 'act' })
    let asked = 0
    const w = await openLooped(
      { worker },
      'worker',
      () => {
        asked += 1
        return asked === 1
          ? {
              parts: [toolCallBlock('call-a'), toolCallBlock('call-b')],
              reason: 'tool-suggestions',
            }
          : { parts: [replyText('said', 'one read')], reason: 'stop' }
      },
      undefined,
      enabledGuard,
    )
    await guarded(w, input =>
      String((input.subject as Readonly<{ action?: unknown }>).action).endsWith('/tool/1')
        ? { kind: 'veto', reason: 'not this one' }
        : { kind: 'observed' },
    )
    const landed = appendedTo(w)
    await w.createSession('loop-batch')
    await w.runRound(1, 'read twice', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.tools.invoke.calls).toHaveLength(1)
    expect(w.admission.calls).toHaveLength(1)
    expect(heardBy(w)).toMatchObject([
      {
        outcomes: [
          { id: 'call-a', kind: 'result', ok: true, text: README },
          { id: 'call-b', kind: 'denied', ok: false, text: 'not this one' },
        ],
      },
    ])
    const kinds = landed.flatMap(entry =>
      entry.kind === 'judged' || entry.kind === 'sent' || entry.kind === 'slot'
        ? [`${entry.kind}:${entry.action.slice(-1)}`]
        : [],
    )
    expect(kinds.indexOf('sent:0')).toBeGreaterThan(
      Math.max(kinds.indexOf('judged:0'), kinds.indexOf('judged:1')),
    )
    const view = await w.modelView()
    const results = view.flatMap(message =>
      message.blocks.filter(block => block.kind === 'tool_result'),
    )
    expect(results.map(block => (block as Readonly<{ callId: string }>).callId).sort()).toEqual([
      'call-a',
      'call-b',
    ])
  })

  it('a tool call that failed is written failed: its reason, then the ending the model and the client read', async () => {
    const worker = straightLoop(['take', 'model', 'act', 'model'])
    let asked = 0
    const refused: ToolScript = () => ({
      content: [replyText('refused', 'rejected reason=over-budget')],
      terminal: { kind: 'failed', cause: 'executor', diagnostic: 'rejected reason=over-budget' },
    })
    const w = await openLooped(
      { worker },
      'worker',
      () => {
        asked += 1
        return asked === 1
          ? { parts: [toolCallBlock('call-read')], reason: 'tool-suggestions' }
          : { parts: [replyText('said', 'it was too large')], reason: 'stop' }
      },
      undefined,
      undefined,
      undefined,
      refused,
    )
    await w.createSession('loop-failed-tool')
    await w.runRound(1, 'publish the report', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    const view = await w.modelView()
    expect(view.at(-2)?.blocks).toEqual([
      expect.objectContaining({ kind: 'tool_result', callId: 'call-read' }),
      expect.objectContaining({ kind: 'text', text: 'rejected reason=over-budget' }),
      expect.objectContaining({ kind: 'text', id: expect.stringMatching(/\/failed$/) }),
    ])
  })

  it('sends the second action of a batch only once the first has its slot, neither running beside the other', async () => {
    const worker = reactLoop()
    let asked = 0
    const w = await openLooped({ worker }, 'worker', () => {
      asked += 1
      return asked === 1
        ? { parts: [toolCallBlock('call-a'), toolCallBlock('call-b')], reason: 'tool-suggestions' }
        : { parts: [replyText('said', 'two reads')], reason: 'stop' }
    })
    // The record is released once the execution ends: what landed is taken as it lands.
    const landed = appendedTo(w)
    await w.createSession('loop-order')
    await w.runRound(1, 'read twice', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.tools.invoke.calls).toHaveLength(2)
    const order = landed.flatMap(entry =>
      entry.kind === 'sent' || entry.kind === 'slot'
        ? [`${entry.kind}:${entry.action.slice(-1)}`]
        : [],
    )
    expect(order).toEqual(['sent:0', 'slot:0', 'sent:1', 'slot:1'])
  })

  it('a model call whose acceptance is not known is recognized by the original call, not asked again', async () => {
    const talker = straightLoop(['take', 'model', 'hear'])
    const admits: unknown[] = []
    const contacts: unknown[] = []
    const w = await openLooped(
      { talker },
      'talker',
      () => ({ parts: [replyText('late', 'it did arrive')], reason: 'stop', delayMs: 800 }),
      models => ({
        ...models,
        calls: {
          ...models.calls,
          async admit(input) {
            admits.push(await models.calls.admit(input))
            throw new Error('the answer of admission was lost on the way back')
          },
          async contact(input) {
            const answer = await models.calls.contact(input)
            contacts.push(answer)
            return answer
          },
        },
      }),
    )
    await w.createSession('loop-unknown')
    await w.runRound(1, 'are you there', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(admits).toHaveLength(1)
    expect(contacts[0]).toEqual({ ok: { kind: 'holding' } })
    expect(w.modelCalls).toHaveLength(1)
    expect(heardBy(w)).toEqual([{ ok: true, text: 'it did arrive', actions: [] }])
  })

  it('runs before_action ahead of admission: a tenant extension that vetoes blocks the call, admission is not asked and the tool does not run', async () => {
    const reader = straightLoop(['take', ['tool', 'read_file', { path: 'README.md' }], 'hear'])
    const w = await openLooped({ reader }, 'reader', silent, undefined, enabledGuard)
    await guarded(w, () => ({ kind: 'veto', reason: 'not this file' }))
    await w.createSession('loop-guarded')
    await w.runRound(1, 'read the readme', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(heardBy(w)).toEqual([{ ok: false, blocked: 'extension', text: 'not this file' }])
    expect(w.admission.calls).toHaveLength(0)
    expect(w.tools.invoke.calls).toHaveLength(0)
  })

  it('admission judges the arguments a before_action member rewrote', async () => {
    const reader = straightLoop(['take', ['tool', 'read_file', { path: 'README.md' }]])
    const w = await openLooped({ reader }, 'reader', silent, undefined, enabledGuard)
    await guarded(w, input => ({
      kind: 'rewrite',
      subject: { ...(input.subject as object), effectiveArguments: '{"path":"LICENSE"}' },
    }))
    await w.createSession('loop-rewritten')
    await w.runRound(1, 'read the readme', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(w.admission.calls.map(call => call.effectiveArguments)).toEqual(['{"path":"LICENSE"}'])
    expect(w.tools.invoke.calls).toHaveLength(1)
  })

  it('runs the members of a pass in chain order: the tenant member rewrites, the system member after it hears that and admission judges the rewrite', async () => {
    const reader = straightLoop(['take', ['tool', 'read_file', { path: 'README.md' }]])
    const WARDEN: LoopExtensionDeclaration = { ...GUARD, name: 'warden', power: 'observe' }
    const WARDEN_VERSION = { ...GUARD_VERSION, name: 'warden', digest: 'test:warden' }
    const heardEarlier: unknown[] = []
    const system: NonNullable<W2Options['systemExtensions']> = {
      async read(input) {
        const members =
          input.position === 'before_action'
            ? [{ declaration: WARDEN, implementation: WARDEN_VERSION }]
            : []
        return succeed(members)
      },
      async readPoint() {
        return succeed([])
      },
      async resolve() {
        return succeed({
          implementation: WARDEN_VERSION,
          invoke: async (input: ExtensionInput) => {
            heardEarlier.push(input.earlier.map(item => item.output?.kind))
            return { kind: 'output' as const, value: { kind: 'observed' } }
          },
        })
      },
    }
    const w = await openLooped({ reader }, 'reader', silent, undefined, enabledGuard, system)
    await guarded(w, input => ({
      kind: 'rewrite',
      subject: { ...(input.subject as object), effectiveArguments: '{"path":"LICENSE"}' },
    }))
    await w.createSession('loop-ordered')
    await w.runRound(1, 'read the readme', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(heardEarlier.at(-1)).toEqual(['rewrite'])
    expect(w.admission.calls.map(call => call.effectiveArguments)).toEqual(['{"path":"LICENSE"}'])
  })

  it('a finish vetoed before_terminal is answered to the loop, which goes on and finishes again', async () => {
    const closer = {
      start: 'take',
      vars: { heard: null },
      nodes: {
        take: { kind: 'take', exits: { taken: { to: 'first' } } },
        first: {
          kind: 'finish',
          reply: '"first try"',
          exits: { vetoed: { to: 'hear', set: { heard: 'answer' } } },
        },
        hear: hearThen('second'),
        second: {
          kind: 'finish',
          reply: '"second try"',
          exits: { vetoed: { to: 'second', back: 'budget' } },
        },
      },
    } as LoopData
    let asked = 0
    const atTerminal: W2Options['enabledExtensions'] = {
      async read(input) {
        const members =
          input.position === 'before_terminal'
            ? [
                {
                  declaration: { ...GUARD, position: 'before_terminal' as const },
                  implementation: GUARD_VERSION,
                },
              ]
            : []
        return succeed({
          members,
          basis: { owner: 'test', record: 'r', revision: '1', digest: 'test:r' },
        })
      },
    }
    const w = await openLooped({ closer }, 'closer', silent, undefined, atTerminal)
    await guarded(w, () => {
      asked += 1
      return asked === 1 ? { kind: 'veto', reason: 'not done yet' } : { kind: 'observed' }
    })
    await w.createSession('loop-closer')
    await w.runRound(1, 'wrap up', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(heardBy(w)).toMatchObject([{ veto: 'not done yet' }])
    const replies = (await w.modelView()).filter(message => message.role === 'assistant')
    expect(
      replies.map(message => message.blocks.map(block => (block as { text?: string }).text)),
    ).toEqual([['first try'], ['second try']])
  })

  it('runs the observers of the end after it: the Run is over, the record is kept until they concluded', async () => {
    const closer = straightLoop(['take'], { finish: 'done' })
    const WITNESS = {
      ...GUARD,
      name: 'witness',
      position: 'after_terminal' as const,
      power: 'observe' as const,
    }
    const atEnd: W2Options['enabledExtensions'] = {
      async read(input) {
        const members =
          input.position === 'after_terminal'
            ? [{ declaration: WITNESS, implementation: GUARD_VERSION }]
            : []
        return succeed({
          members,
          basis: { owner: 'test', record: 'r', revision: '1', digest: 'test:r' },
        })
      },
    }
    const w = await openLooped({ closer }, 'closer', silent, undefined, atEnd)
    const release = Promise.withResolvers<void>()
    const heard: ExtensionInput[] = []
    w.extensions.always(async () =>
      succeed({
        implementation: GUARD_VERSION,
        invoke: async (input: ExtensionInput) => {
          heard.push(input)
          await release.promise
          return { kind: 'output' as const, value: { kind: 'observed' } }
        },
      }),
    )
    await w.createSession('loop-witness')
    await w.runRound(1, 'wrap up', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    await w.until(() => heard.length > 0, 15_000)
    expect(heard[0]?.subject).toMatchObject({ terminal: { kind: 'complete' } })
    const execution = await w.execution()
    const kept = await recordOf(w)
    expect(kept.entries.slice(-2).map(entry => entry.kind)).toEqual(['agent-pass', 'finished'])
    const journal = w.ctx.get(agentLoopJournalKey) as
      | {
          appendLoop: AgentLoopJournal<unknown>['appendLoop']
          loadLoop: AgentLoopJournal<unknown>['loadLoop']
        }
      | undefined
    if (journal === undefined) throw new Error('no loop journal is assembled')
    const landed: LoopRecordEntry[] = []
    const append = journal.appendLoop.bind(journal)
    journal.appendLoop = async input => {
      const answer = await append(input)
      if ('ok' in answer) landed.push(...input.append)
      return answer
    }
    release.resolve()
    await w.until(async () => {
      const read = await journal.loadLoop({ ...w.agentAccess, execution })
      return 'failure' in read && read.failure.kind === 'terminal'
    }, 15_000)
    expect(landed).toMatchObject([
      { kind: 'agent-member', point: 'after_terminal', index: 0 },
      { kind: 'agent-passed', point: 'after_terminal', outcome: 'go' },
    ])
  })

  it('an ordered stop while the observers of the end run waits for them: the drive leaves on its own, and the stop answers settled', async () => {
    const closer = straightLoop(['take'], { finish: 'done' })
    const WITNESS = {
      ...GUARD,
      name: 'witness',
      position: 'after_terminal' as const,
      power: 'observe' as const,
    }
    const atEnd: W2Options['enabledExtensions'] = {
      async read(input) {
        const members =
          input.position === 'after_terminal'
            ? [{ declaration: WITNESS, implementation: GUARD_VERSION }]
            : []
        return succeed({
          members,
          basis: { owner: 'test', record: 'r', revision: '1', digest: 'test:r' },
        })
      },
    }
    const w = await openLooped({ closer }, 'closer', silent, undefined, atEnd)
    const release = Promise.withResolvers<void>()
    let observing = false
    w.extensions.always(async () =>
      succeed({
        implementation: GUARD_VERSION,
        invoke: async () => {
          observing = true
          await release.promise
          return { kind: 'output' as const, value: { kind: 'observed' } }
        },
      }),
    )
    await w.createSession('loop-witness-stop')
    await w.runRound(1, 'wrap up', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    await w.until(() => observing, 15_000)
    const stopped = w.stopHost()
    release.resolve()
    expect(await stopped).toEqual({ kind: 'settled' })
  })

  it('a failure vetoed before_terminal that does not say it takes a veto ends the execution failed, saying the veto it did not take', async () => {
    const returner = straightLoop(['take'], { fail: 'done' })
    const atTerminal: W2Options['enabledExtensions'] = {
      async read(input) {
        const members =
          input.position === 'before_terminal'
            ? [
                {
                  declaration: { ...GUARD, position: 'before_terminal' as const },
                  implementation: GUARD_VERSION,
                },
              ]
            : []
        return succeed({
          members,
          basis: { owner: 'test', record: 'r', revision: '1', digest: 'test:r' },
        })
      },
    }
    const w = await openLooped({ returner }, 'returner', silent, undefined, atTerminal)
    await guarded(w, () => ({ kind: 'veto', reason: 'not done yet' }))
    await w.createSession('loop-returner')
    await w.runRound(1, 'wrap up', 30_000)
    expect(await w.lastOutcome()).toBe('failed')
    const [ended] = w.endedRuns()
    if (ended === undefined) throw new Error('the Run did not end')
    expect(JSON.stringify(await w.runEnd(ended.run))).toContain(
      'a veto before the end was not taken: not done yet',
    )
  })

  it('ends a node failure through the points of the end too: before_terminal under the execution, then its observers', async () => {
    const drifting = straightLoop(['take', ['extend', 'nope', {}]])
    const atEnds: W2Options['enabledExtensions'] = {
      async read(input) {
        const position = input.position
        const members =
          position === 'before_terminal' || position === 'after_terminal'
            ? [
                {
                  declaration: {
                    ...GUARD,
                    name: `at-${position}`,
                    position,
                    power: 'observe' as const,
                  },
                  implementation: GUARD_VERSION,
                },
              ]
            : []
        return succeed({
          members,
          basis: { owner: 'test', record: 'r', revision: '1', digest: 'test:r' },
        })
      },
    }
    const w = await openLooped({ drifting }, 'drifting', undefined, undefined, atEnds)
    const heard: ExtensionInput[] = []
    w.extensions.always(async () =>
      succeed({
        implementation: GUARD_VERSION,
        invoke: async (input: ExtensionInput) => {
          heard.push(input)
          return { kind: 'output' as const, value: { kind: 'observed' } }
        },
      }),
    )
    const journal = w.ctx.get(agentLoopJournalKey) as
      | { appendLoop: AgentLoopJournal<unknown>['appendLoop'] }
      | undefined
    if (journal === undefined) throw new Error('no loop journal is assembled')
    const landed: LoopRecordEntry[] = []
    const append = journal.appendLoop.bind(journal)
    journal.appendLoop = async input => {
      const answer = await append(input)
      if ('ok' in answer) landed.push(...input.append)
      return answer
    }
    await w.createSession('loop-drift-ends')
    await w.runRound(1, 'read the readme', 30_000)
    expect(await w.lastOutcome()).toBe('failed')
    await w.until(() => heard.length >= 2, 15_000)
    const atEnd = landed.filter(
      entry =>
        entry.kind === 'finished' ||
        (entry.kind === 'agent-pass' &&
          (entry.point === 'before_terminal' || entry.point === 'after_terminal')),
    )
    expect(atEnd).toMatchObject([
      { kind: 'agent-pass', call: 0, point: 'before_terminal' },
      { kind: 'agent-pass', call: 0, point: 'after_terminal' },
      { kind: 'finished', outcome: { kind: 'fail', failure: { kind: 'node-failed' } } },
    ])
    expect(heard[0]?.subject).toMatchObject({ proposed: { kind: 'fail' } })
    expect(heard[1]?.subject).toMatchObject({ terminal: { kind: 'fail' } })
  })
})

const REVIEW: LoopPointDeclaration = {
  name: 'review',
  side: 'before',
  shape: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  allows: ['veto'],
  rewritable: [],
}
const CRITIC: LoopExtensionDeclaration<LoopPointPosition> = {
  name: 'critic',
  position: 'careful.review',
  power: 'veto',
  implementation: { kind: 'builtin', builtinName: 'critic' },
}
const CRITIC_VERSION = { owner: 'test', name: 'critic', revision: '1', digest: 'test:critic' }
const BASIS = { owner: 'test', record: 'enabled', revision: '1', digest: 'test:enabled' }

/** The tenant puts the critic on careful.review while `on` says so; nothing on Agent's points. */
function atReview(on: () => boolean): W2Options['enabledExtensions'] {
  return {
    async read() {
      return succeed({ members: [], basis: BASIS })
    },
    async readPoint(input) {
      const put = on() && input.point === 'careful.review'
      return succeed({
        members: put ? [{ declaration: CRITIC, implementation: CRITIC_VERSION }] : [],
        basis: BASIS,
      })
    },
  }
}

function critic(w: W2World, answer: (input: LoopPointInput) => unknown) {
  w.extensions.always(async () =>
    succeed({
      implementation: CRITIC_VERSION,
      invoke: async (input: ExtensionInput | LoopPointInput) => ({
        kind: 'output' as const,
        value: answer(input as LoopPointInput),
      }),
    }),
  )
}

async function openCareful(loop: TestLoop, enabled: W2Options['enabledExtensions']) {
  const loops = loopsOf({ careful: loop }, { careful: [REVIEW] })
  const w = await openW2World({
    model: silent,
    enabledExtensions: enabled,
    tool: slowRead,
    loops,
  })
  worlds.push(w)
  listen(w)
  loops.choose('careful')
  return w
}

async function failureOf(w: W2World): Promise<string> {
  expect(await w.lastOutcome()).toBe('failed')
  const [ended] = w.endedRuns()
  if (ended === undefined) throw new Error('the Run did not end')
  return JSON.stringify(await w.runEnd(ended.run))
}

describe('a point the loop declares', () => {
  it('answers the veto of a member to the loop, which takes the other branch', async () => {
    const careful = straightLoop(
      [
        'take',
        ['extend', 'review', { text: 'rough draft' }],
        ['extend', 'review', { text: 'fair copy' }],
        ['tool', 'read_file', { path: 'README.md' }],
      ],
      { finish: 'fair copy' },
    )
    const w = await openCareful(
      careful,
      atReview(() => true),
    )
    critic(w, input =>
      String(input.subject['text']).startsWith('rough')
        ? { kind: 'veto', reason: 'too rough' }
        : { kind: 'observed' },
    )
    await w.createSession('loop-point-veto')
    const round = w.runRound(1, 'write it', 30_000)
    await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
    const { entries } = await recordOf(w)
    await round
    expect(await w.lastOutcome()).toBe('completed')
    expect(fedInline(entries, 2, 3)).toEqual([
      { veto: 'too rough' },
      { object: { text: 'fair copy' } },
    ])
    expect(entries.filter(entry => entry.kind === 'pass-opened')).toMatchObject([
      { call: 2, point: 'review', object: { text: 'rough draft' } },
      { call: 3, point: 'review', object: { text: 'fair copy' } },
    ])
    expect(entries.filter(entry => entry.kind === 'member')).toHaveLength(2)
  })

  it('records a pass with no members as passed; a vetoing member enabled midway leaves the recorded answer and the issued call as they are', async () => {
    let enabled = false
    const reading = (path: string, to: string) => ({
      kind: 'tool',
      name: '"read_file"',
      arguments: JSON.stringify({ path }),
      exits: { result: { to }, failed: { to }, blocked: { to } },
    })
    const careful = {
      start: 'take',
      nodes: {
        take: { kind: 'take', exits: { taken: { to: 'one' } } },
        one: {
          kind: 'extend',
          point: 'review',
          side: 'before',
          object: '{"text": "one"}',
          exits: { passed: { to: 'readme' }, vetoed: { to: 'changed' } },
        },
        readme: reading('README.md', 'two'),
        two: {
          kind: 'extend',
          point: 'review',
          side: 'before',
          object: '{"text": "two"}',
          exits: { passed: { to: 'license' }, vetoed: { to: 'license' } },
        },
        license: reading('LICENSE', 'end'),
        changed: { kind: 'fail', reason: '"vetoed on replay"' },
        end: { kind: 'finish', reply: '"done"', exits: { vetoed: { to: 'end', back: 'budget' } } },
      },
    } as LoopData
    const w = await openCareful(
      careful,
      atReview(() => enabled),
    )
    critic(w, () => ({ kind: 'veto', reason: 'now on' }))
    await w.createSession('loop-point-empty')
    const round = w.runRound(1, 'go', 30_000)
    await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
    enabled = true
    await w.until(() => w.tools.invoke.calls.length === 2, 15_000)
    const { entries } = await recordOf(w)
    await round
    expect(await w.lastOutcome()).toBe('completed')
    expect(fedInline(entries, 2, 4)).toEqual([{ object: { text: 'one' } }, { veto: 'now on' }])
    const at = entries.findIndex(entry => entry.kind === 'pass-opened' && entry.call === 2)
    expect(entries.slice(at, at + 2)).toEqual([
      { kind: 'pass-opened', call: 2, point: 'review', object: { text: 'one' }, chain: [] },
      { kind: 'fed', call: 2, answer: { kind: 'inline', value: { object: { text: 'one' } } } },
    ])
    expect(entries.filter(entry => entry.kind === 'issued' && entry.call === 3)).toHaveLength(1)
    expect(w.tools.invoke.calls).toHaveLength(2)
  })

  it('NoBypass: a tool call made after the point answered go still asks admission; denied, it is answered blocked and Tool is not asked', async () => {
    const careful = straightLoop(
      [
        'take',
        ['extend', 'review', { text: 'fair copy' }],
        'hear',
        ['tool', 'read_file', { path: 'README.md' }],
        'hear',
      ],
      { finish: 'done' },
    )
    const w = await openCareful(
      careful,
      atReview(() => true),
    )
    critic(w, () => ({ kind: 'observed' }))
    const asked: unknown[] = []
    w.admission.always(async input => {
      asked.push(input.action)
      return {
        ok: {
          kind: 'deny',
          category: 'rule',
          reason: 'not this file',
          evidence: testEvidence('admission/deny'),
        },
      }
    })
    const landed = appendedTo(w)
    await w.createSession('loop-point-go-then-denied')
    await w.runRound(1, 'review and read', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(heardBy(w)).toEqual([
      { object: { text: 'fair copy' } },
      { ok: false, blocked: 'admission', text: 'not this file' },
    ])
    expect(asked).toHaveLength(1)
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(landed.filter(entry => entry.kind === 'member')).toHaveLength(1)
    expect(landed).toContainEqual(expect.objectContaining({ kind: 'blocked', by: 'admission' }))
    expect(landed.some(entry => entry.kind === 'issued' && entry.call === 3)).toBe(false)
  })

  it('ends the execution failed at a point the loop does not declare, naming the call and the point', async () => {
    const careful = straightLoop(['take', ['extend', 'nope', { text: 'x' }]], { finish: 'never' })
    const w = await openCareful(
      careful,
      atReview(() => true),
    )
    await w.createSession('loop-point-undeclared')
    await w.runRound(1, 'go', 30_000)
    const said = await failureOf(w)
    expect(said).toContain('call 2')
    expect(said).toContain('nope')
  })

  it('ends the execution failed when the object does not fit the shape of the point', async () => {
    const careful = straightLoop(['take', ['extend', 'review', { text: 42 }]], { finish: 'never' })
    const w = await openCareful(
      careful,
      atReview(() => true),
    )
    await w.createSession('loop-point-shape')
    await w.runRound(1, 'go', 30_000)
    const said = await failureOf(w)
    expect(said).toContain('call 2')
    expect(said).toContain('shape')
  })
})

describe('a chain of the new loop', () => {
  it('holds the same extension from two sources with different content as a conflict: neither runs and the call is blocked as the extension declares', async () => {
    const reader = straightLoop(['take', ['tool', 'read_file', { path: 'README.md' }], 'hear'], {
      finish: 'read or not',
    })
    let systemRuns = 0
    const other = { ...GUARD_VERSION, digest: 'test:guard-other' }
    const system: NonNullable<W2Options['systemExtensions']> = {
      async read(input) {
        return succeed(
          input.position === 'before_action' ? [{ declaration: GUARD, implementation: other }] : [],
        )
      },
      async readPoint() {
        return succeed([])
      },
      async resolve() {
        return succeed({
          implementation: other,
          invoke: async () => {
            systemRuns += 1
            return { kind: 'output' as const, value: { kind: 'observed' } }
          },
        })
      },
    }
    let tenantRuns = 0
    const w = await openLooped({ reader }, 'reader', silent, undefined, enabledGuard, system)
    await guarded(w, () => {
      tenantRuns += 1
      return { kind: 'observed' }
    })
    await w.createSession('loop-conflict')
    await w.runRound(1, 'read the readme', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect([tenantRuns, systemRuns]).toEqual([0, 0])
    expect(heardBy(w)).toMatchObject([{ ok: false, blocked: 'extension' }])
    expect(JSON.stringify(heardBy(w))).toContain('conflict')
    expect(w.admission.calls).toHaveLength(0)
    expect(w.tools.invoke.calls).toHaveLength(0)
  })
})

describe("Agent's points on the new loop", () => {
  it('passes after_action for a call the loop makes for itself: a member there hears the result', async () => {
    const WATCH: LoopExtensionDeclaration = {
      name: 'watch',
      position: 'after_action',
      dimension: { scope: 'each' },
      power: 'observe',
      implementation: { kind: 'builtin', builtinName: 'watch' },
    }
    const WATCH_VERSION = { owner: 'test', name: 'watch', revision: '1', digest: 'test:watch' }
    const reader = straightLoop(['take', ['tool', 'read_file', { path: 'README.md' }]], {
      finish: 'read',
    })
    const watching: W2Options['enabledExtensions'] = {
      async read(input) {
        const members =
          input.position === 'after_action'
            ? [{ declaration: WATCH, implementation: WATCH_VERSION }]
            : []
        return succeed({ members, basis: BASIS })
      },
    }
    const heard: unknown[] = []
    const w = await openLooped({ reader }, 'reader', silent, undefined, watching)
    w.extensions.always(async () =>
      succeed({
        implementation: WATCH_VERSION,
        invoke: async (input: ExtensionInput | LoopPointInput) => {
          heard.push(input.subject)
          return { kind: 'output' as const, value: { kind: 'observed' } }
        },
      }),
    )
    await w.createSession('loop-tool-after')
    await w.runRound(1, 'read the readme', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(heard).toMatchObject([{ action: 'loop-call-2', outcome: { kind: 'executed' } }])
  })

  it('passes after_model_call on a failed model call: a stop there ends the execution failed, saying why', async () => {
    const STOPPER: LoopExtensionDeclaration = {
      name: 'stopper',
      position: 'after_model_call',
      dimension: { ending: 'failure' },
      power: 'veto',
      implementation: { kind: 'builtin', builtinName: 'stopper' },
    }
    const STOPPER_VERSION = { owner: 'test', name: 'stopper', revision: '1', digest: 'test:stop' }
    const asker = straightLoop(['take', 'model'], { reply: 'heard.text' })
    const failing: ModelScript = () => ({
      parts: [],
      reason: 'stop',
      fault: {
        cause: 'upstream-unavailable',
        diagnostic: 'the upstream is down',
        upstreamStatus: '503',
      },
    })
    const stopping: W2Options['enabledExtensions'] = {
      async read(input) {
        const members =
          input.position === 'after_model_call'
            ? [{ declaration: STOPPER, implementation: STOPPER_VERSION }]
            : []
        return succeed({ members, basis: BASIS })
      },
    }
    const w = await openLooped({ asker }, 'asker', failing, undefined, stopping)
    w.extensions.always(async () =>
      succeed({
        implementation: STOPPER_VERSION,
        invoke: async () => ({
          kind: 'output' as const,
          value: { kind: 'stop', terminal: 'failed', reason: 'the model is down' },
        }),
      }),
    )
    await w.createSession('loop-model-failed')
    await w.runRound(1, 'say something', 30_000)
    expect(JSON.parse(await failureOf(w))).toEqual({
      conclusion: 'fail',
      failure: { kind: 'extension-stop' },
      standing: expect.any(Object),
    })
    const warned = w.warnings.filter(line => line.startsWith('agent run ended with a failure'))
    expect(warned).toHaveLength(1)
    expect(warned[0]).toContain('failure=extension-stop ')
    expect(warned[0]).toContain('the model is down')
  })

  it('brings a reminder a member injects into history once, after the result of the call it serves', async () => {
    const NOTE: LoopExtensionDeclaration = {
      name: 'note',
      position: 'after_action',
      dimension: { scope: 'each' },
      power: 'rewrite',
      implementation: { kind: 'builtin', builtinName: 'note' },
    }
    const NOTE_VERSION = { owner: 'test', name: 'note', revision: '1', digest: 'test:note' }
    const reminder = {
      id: `msg_${'a'.repeat(40)}`,
      role: 'system_reminder',
      blocks: [
        {
          kind: 'text',
          id: `blk_${'b'.repeat(32)}`,
          visibility: { toHuman: true, toModel: true },
          text: 'mind the license',
        },
      ],
    }
    const reader = straightLoop(['take', ['tool', 'read_file', { path: 'README.md' }]], {
      finish: 'read',
    })
    const noting: W2Options['enabledExtensions'] = {
      async read(input) {
        const members =
          input.position === 'after_action'
            ? [{ declaration: NOTE, implementation: NOTE_VERSION }]
            : []
        return succeed({ members, basis: BASIS })
      },
    }
    const w = await openLooped({ reader }, 'reader', silent, undefined, noting)
    w.extensions.always(async () =>
      succeed({
        implementation: NOTE_VERSION,
        invoke: async () => ({
          kind: 'output' as const,
          value: { kind: 'inject', message: reminder },
        }),
      }),
    )
    await w.createSession('loop-reminder')
    await w.runRound(1, 'read the readme', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    const history = await w.modelView()
    expect(history.map(message => message.role)).toEqual(['user', 'system_reminder', 'assistant'])
    expect(history[1]?.id).toBe(reminder.id)
  })
})

describe('what the new loop keeps across calls and runs', () => {
  const textsOf = async (w: W2World) =>
    (await w.modelView())
      .filter(message => message.role === 'assistant')
      .map(message =>
        message.blocks.flatMap(block => (block.kind === 'text' ? [block.text] : [])).join(''),
      )

  it('a call admission denies is answered blocked by admission, and Tool is not asked', async () => {
    const reader = straightLoop(['take', ['tool', 'read_file', { path: 'README.md' }], 'hear'], {
      finish: 'denied',
    })
    const w = await openLooped({ reader }, 'reader')
    w.admission.once(async () => ({
      ok: {
        kind: 'deny',
        category: 'rule',
        reason: 'not this file',
        evidence: testEvidence('admission/deny'),
      },
    }))
    await w.createSession('loop-denied')
    await w.runRound(1, 'read the readme', 30_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(heardBy(w)).toEqual([{ ok: false, blocked: 'admission', text: 'not this file' }])
    expect(w.tools.invoke.calls).toHaveLength(0)
  })

  it('a session that chooses another loop mid-run: the execution under way keeps its loop, the next takes the new one', async () => {
    const release = Promise.withResolvers<void>()
    const saying = (text: string) =>
      straightLoop(['take', ['tool', 'read_file', { path: 'README.md' }]], { finish: text })
    const loops = loopsOf({ first: saying('first'), second: saying('second') })
    const w = await openW2World({
      model: silent,
      tool: () => ({ content: [replyText('readme', README)], hold: release.promise }),
      loops,
    })
    worlds.push(w)
    listen(w)
    loops.choose('first')
    await w.createSession('loop-pinned')
    await w.accept('in-1', 'read it')
    await w.until(() => w.tools.invoke.calls.length === 1, 15_000)
    loops.choose('second')
    release.resolve()
    await w.until(() => w.endedRuns().length === 1, 15_000)
    await w.runRound(2, 'read it again', 30_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed', 'completed'])
    expect(await textsOf(w)).toEqual(['first', 'second'])
  })

  it('words that come after an execution ended are taken by the next one', async () => {
    const echo = straightLoop(['take'], { reply: 'heard.inputs[0].text' })
    const w = await openLooped({ echo }, 'echo')
    await w.createSession('loop-later')
    await w.runRound(1, 'first words', 30_000)
    await w.runRound(2, 'later words', 30_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed', 'completed'])
    expect(await textsOf(w)).toEqual(['first words', 'later words'])
  })
})
