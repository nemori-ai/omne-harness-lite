// @module-tag slow
import { loopsOf, type TestLoop } from './test-loops.ts'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  AgentExecutionId,
  AgentOperationId,
  LoopData,
  LoopExtensionDeclaration,
} from '@omne-harness/agent-contract'
import { straightLoop } from '@omne-harness/agent-contract/testing'
import {
  agentExecutionRecoveryKey,
  agentJournalKey,
  agentRequestsKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import { decodeToolDeliveryId, decodeToolResultVersion } from '@omne-harness/tool-contract/provider'
import { creation } from '@omne-harness/session-contract/testing'
import { TENANT, ok } from './world.ts'
import { evidenceOf, openW2World, replyText, type W2World } from './w2-world.ts'
import { succeed } from '@omne-harness/operation-result'
import { appendedTo, cancelRun, loopJournal, openLoop, silent } from './loop-world.ts'

const worlds: W2World[] = []
const roots: string[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const reader = straightLoop(['take', ['tool', 'read_file', { path: 'README.md' }]], {
  finish: 'read',
})

const never = () => Promise.withResolvers<void>().promise

function recoveryOf(w: W2World) {
  const recovery = w.ctx.get(agentExecutionRecoveryKey)
  if (recovery === undefined) throw new Error('no execution recovery is assembled')
  return recovery
}

async function attachmentOf(w: W2World, execution: AgentExecutionId) {
  const status = ok(await recoveryOf(w).status({ ...w.agentAccess, execution }))
  return status.executionAttachment
}

const reload = (w: W2World, execution: AgentExecutionId, authority: unknown) =>
  recoveryOf(w).handOver({
    ...w.agentAccess,
    execution,
    operation: 'hand-over-reload' as AgentOperationId,
    authority: authority as never,
    reason: evidenceOf('w2/reload'),
  })

// A world whose loop definitions hold the loop at the version `held` answers; `asked` keeps the versions asked for.
async function atVersion(
  loop: TestLoop,
  options: Parameters<typeof openLoop>[2],
  held: () => string,
) {
  const loops = loopsOf({ tested: loop })
  const asked: (string | undefined)[] = []
  const w = await openW2World({
    ...options,
    loops: {
      ...loops,
      definitions: {
        resolve: async input => {
          asked.push(input.version)
          const found = await loops.definitions.resolve(input)
          return 'ok' in found ? succeed({ ...found.ok, version: held() }) : found
        },
        facts: loops.definitions.facts,
      },
    },
  })
  worlds.push(w)
  loops.choose('tested')
  return { w, asked }
}

// The next process: Session finds the execution handed back and takes it up; Tool, asked about the call the last
// process started, settles it.
async function nextProcess(root: string, loop: TestLoop = reader) {
  const w = await openLoop(worlds, loop, {
    model: silent,
    tool: () => ({ content: [replyText('again', 'asked again')] }),
    root,
    deployedTenants: [TENANT],
  })
  const landed = appendedTo(w)
  const execution = await w.execution()
  const loaded = await loopJournal(w).loadLoop({ ...w.agentAccess, execution })
  const pending = 'ok' in loaded ? loaded.ok.effects[0]?.pending : undefined
  if (pending?.kind !== 'tool' || pending.association !== 'associated')
    throw new Error('the record keeps no tool call Tool took')
  w.tools.queries.contact.always(async () => {
    void w.toolReceiver.push({
      access: w.agentAccess,
      delivery: {
        kind: 'result',
        key: {
          kind: 'result',
          producer: 'tool',
          reference: pending.reference,
          result: ok(decodeToolResultVersion('result-before-handover')),
        },
        consumer: pending.position,
        delivery: ok(decodeToolDeliveryId('delivery-before-handover')),
        relation: 'original',
        terminal: { kind: 'completed' },
        actualTerminal: null,
        effect: { kind: 'not-occurred', evidence: evidenceOf('w2/tool/effect/handover') },
        source: evidenceOf('w2/tool/result/handover'),
        value: {
          content: [replyText('read', 'read')],
          data: { kind: 'none' },
          original: { kind: 'none' },
          attachments: [],
        },
        account: null,
      },
      signal: new AbortController().signal,
    })
    return { ok: { kind: 'settled' as const } }
  })
  await w.until(() => w.endedRuns().length === 1, 60_000)
  return { w, landed }
}

describe('a loop execution handed over while its tool call is out', () => {
  for (const how of ['the ordered stop', 'a reload'] as const)
    it(`is handed over by ${how} and goes on from its record in the next attempt: nothing is sent again`, async () => {
      const root = await realpath(await mkdtemp(join(tmpdir(), 'loop-handover-')))
      roots.push(root)
      const first = await openLoop([], reader, {
        model: silent,
        tool: () => ({ content: [replyText('read', 'read')], hold: never() }),
        root,
      })
      await first.createSession('loop-handover')
      await first.accept('in-1', 'read it')
      await first.until(() => first.tools.invoke.calls.length === 1)
      const execution = await first.execution()
      const held = await attachmentOf(first, execution)
      if (held === null) throw new Error('the execution has no attachment')
      if (how === 'the ordered stop') expect(await first.stopHost()).toEqual({ kind: 'settled' })
      else expect(await reload(first, execution, held)).toMatchObject({ ok: expect.anything() })
      expect(await attachmentOf(first, execution)).toBeNull()
      if (how === 'a reload') {
        // The drive stops with the handover: nothing here goes on with the execution.
        const contact = () =>
          recoveryOf(first).contact({ ...first.agentAccess, execution, authority: held })
        await first.until(async () => {
          const known = await contact()
          return 'ok' in known && known.ok.kind === 'lost'
        })
      }
      await first.close()

      const { w, landed } = await nextProcess(root)
      expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
      expect(w.tools.invoke.calls).toHaveLength(0)
      expect(landed.filter(entry => entry.kind === 'issued')).toEqual([
        { kind: 'issued', call: 3, target: { kind: 'finish', outcome: { kind: 'complete' } } },
      ])
    }, 150_000)
})

describe('a loop execution nobody attends, handed over while its tool call is out', () => {
  it('goes on in the next process by the graph derived for nobody: its record pinned the attendance (C6)', async () => {
    const on = { to: 'wait' }
    const again = (to: string) => ({ vetoed: { to, back: 'budget' } })
    // After the read it waits for a person; where nobody attends, that wait is passed by its exit for nobody.
    const lonely = {
      start: 'take',
      nodes: {
        take: { kind: 'take', exits: { taken: { to: 'read' } } },
        read: {
          kind: 'tool',
          name: '"read_file"',
          arguments: '{"path": "README.md"}',
          exits: { result: on, failed: on, blocked: on },
        },
        wait: {
          kind: 'take',
          wait: true,
          exits: { taken: { to: 'met' }, nobody: { to: 'alone' } },
        },
        met: { kind: 'finish', reply: '"met"', exits: again('met') },
        alone: { kind: 'finish', reply: '"alone"', exits: again('alone') },
      },
    } as LoopData
    const root = await realpath(await mkdtemp(join(tmpdir(), 'loop-unattended-')))
    roots.push(root)
    const first = await openLoop([], lonely, {
      model: silent,
      tool: () => ({ content: [replyText('read', 'read')], hold: never() }),
      root,
    })
    await first.createSession('loop-unattended-handover', { attendance: 'unattended' })
    await first.accept('in-1', 'read it')
    await first.until(() => first.tools.invoke.calls.length === 1)
    expect(await first.stopHost()).toEqual({ kind: 'settled' })
    await first.close()

    const { w, landed } = await nextProcess(root, lonely)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(landed.filter(entry => entry.kind === 'taken')).toEqual([])
    expect(landed.filter(entry => entry.kind === 'issued')).toEqual([
      { kind: 'issued', call: 3, target: { kind: 'finish', outcome: { kind: 'complete' } } },
    ])
  }, 150_000)
})

describe('a loop execution taken up when the loop it adopted is held at another version', () => {
  it('is not taken up while the version it pinned cannot be fetched, and goes on from its record in a process that can (D4)', async () => {
    const waiter = {
      start: 'take',
      nodes: {
        take: { kind: 'take', exits: { taken: { to: 'wait' } } },
        wait: { kind: 'take', wait: true, exits: { taken: { to: 'end' }, nobody: { to: 'end' } } },
        end: { kind: 'finish', reply: '"done"', exits: { vetoed: { to: 'end', back: 'budget' } } },
      },
    } as LoopData
    const root = await realpath(await mkdtemp(join(tmpdir(), 'loop-version-')))
    roots.push(root)
    const first = await openLoop([], waiter, { model: silent, tool: () => ({ content: [] }), root })
    await first.createSession('loop-version')
    await first.accept('in-1', 'wait for more')
    // The first input is taken; the loop asks for more and sleeps on that wait, where the stop hands it over.
    await first.until(async () => {
      const execution = await first.execution().catch(() => null)
      if (execution === null) return false
      const read = await loopJournal(first).loadLoop({ ...first.agentAccess, execution })
      return 'ok' in read && read.ok.entries.some(entry => entry.kind === 'taken')
    })
    expect(await first.stopHost()).toEqual({ kind: 'settled' })
    await first.close()

    const options = {
      model: silent,
      tool: () => ({ content: [] }),
      root,
      deployedTenants: [TENANT],
    }
    // The take-up asks for the pinned version and is answered another: nothing is attached, the run is not ended.
    const away = await atVersion(waiter, options, () => '2')
    await away.w.until(() => away.asked.length === 1, 60_000)
    expect(await away.w.stopHost()).toEqual({ kind: 'settled' })
    expect(away.asked).toEqual(['1'])
    expect(away.w.endedRuns()).toEqual([])
    worlds.splice(worlds.indexOf(away.w), 1)
    await away.w.close()

    const { w, asked } = await atVersion(waiter, options, () => '1')
    await w.until(() => asked.length === 1, 60_000)
    await w.accept('in-2', 'go on')
    await w.until(() => w.endedRuns().length === 1, 60_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
  }, 150_000)
})

describe('a loop execution taken up when the same name and version answer another graph', () => {
  it('stops at the call where the new drive asks otherwise than the record holds', async () => {
    const reading = (name: string) => ({
      start: 'take',
      nodes: {
        take: { kind: 'take', exits: { taken: { to: 'read' } } },
        read: {
          kind: 'tool',
          name: JSON.stringify(name),
          arguments: '{"path": "README.md"}',
          exits: { result: { to: 'wait' }, failed: { to: 'wait' }, blocked: { to: 'wait' } },
        },
        wait: { kind: 'take', wait: true, exits: { taken: { to: 'end' }, nobody: { to: 'end' } } },
        end: { kind: 'finish', exits: { vetoed: { to: 'end', back: 'budget' } } },
      },
    })
    const root = await realpath(await mkdtemp(join(tmpdir(), 'loop-drift-')))
    roots.push(root)
    const tool = () => ({ content: [] })
    const first = await openLoop([], reading('read_file') as LoopData, {
      model: silent,
      tool,
      root,
    })
    await first.createSession('loop-drift')
    await first.accept('in-1', 'read the readme')
    await first.until(async () => {
      const execution = await first.execution().catch(() => null)
      if (execution === null) return false
      const read = await loopJournal(first).loadLoop({ ...first.agentAccess, execution })
      return 'ok' in read && read.ok.entries.some(entry => entry.kind === 'fed' && entry.call === 2)
    })
    expect(await first.stopHost()).toEqual({ kind: 'settled' })
    await first.close()

    const w = await openLoop(worlds, reading('list_files') as LoopData, {
      model: silent,
      tool,
      root,
      deployedTenants: [TENANT],
    })
    await w.until(() => w.endedRuns().length === 1, 60_000)
    const [ended] = w.endedRuns()
    if (ended === undefined) throw new Error('the Run did not end')
    expect(await w.runEnd(ended.run)).toMatchObject({
      conclusion: 'fail',
      failure: { kind: 'node-failed', node: 'read', category: 'invariant' },
    })
    expect(JSON.stringify(await w.runEnd(ended.run))).toContain(
      'call 2: the record has tool read_file, not tool list_files',
    )
    expect(w.tools.invoke.calls).toHaveLength(0)
  }, 150_000)
})

describe('a loop execution that is ending', () => {
  it('refuses the handover, and the ordered stop names it as not handed over', async () => {
    const talker = straightLoop(['take', 'model'], { finish: 'never reached' })
    const w = await openLoop(worlds, talker, {
      model: () => ({ parts: [replyText('r', 'too late')], reason: 'stop', hold: never() }),
      tool: () => ({ content: [] }),
      // Whether the Model took the call cannot be known: the cancelled execution cannot end.
      wrapModels: models => ({
        ...models,
        calls: {
          ...models.calls,
          async admit(input) {
            await models.calls.admit(input)
            throw new Error('the answer of admission was lost on the way back')
          },
          async contact() {
            throw new Error('the Model cannot say')
          },
        },
      }),
    })
    await w.createSession('loop-handover-ending')
    await w.accept('in-1', 'say something')
    await w.until(() => w.modelCalls.length === 1)
    const execution = await w.execution()
    await cancelRun(w, 'cancel-1')
    await w.until(async () => (await w.lastOutcome()) === 'cancelled')
    await w.until(async () => {
      const read = await loopJournal(w).loadLoop({ ...w.agentAccess, execution })
      return 'ok' in read && read.ok.controls.some(control => control.command.kind === 'cancel')
    })
    const held = await attachmentOf(w, execution)
    expect(await reload(w, execution, held)).toEqual({ failure: { kind: 'terminal' } })
    const stopped = await w.stopHost()
    expect(stopped.kind).toBe('incomplete')
    expect(stopped.kind === 'incomplete' && stopped.detail).toContain(String(execution))
    expect(await attachmentOf(w, execution)).toEqual(held)
  })

  it('refuses the reload while its finish is asked, and the ordered stop hands it over (Agent SPEC 170, 171)', async () => {
    const talker = straightLoop(['take', 'model'], { finish: 'done' })
    const declaration: LoopExtensionDeclaration = {
      name: 'hold',
      position: 'before_terminal',
      power: 'veto',
      implementation: { kind: 'builtin', builtinName: 'hold' },
    }
    const implementation = { owner: 'test', name: 'hold', revision: '1', digest: 'test:hold' }
    const basis = { owner: 'test', record: 'r', revision: '1', digest: 'test:r' }
    const w = await openLoop(worlds, talker, {
      model: () => ({ parts: [replyText('r', 'done')], reason: 'stop' }),
      tool: () => ({ content: [] }),
      enabledExtensions: {
        read: async input =>
          succeed({
            members: input.position === 'before_terminal' ? [{ declaration, implementation }] : [],
            basis,
          }),
      },
    })
    const gate = Promise.withResolvers<void>()
    let asked = 0
    w.extensions.always(async () =>
      succeed({
        implementation,
        invoke: async () => {
          asked += 1
          await gate.promise
          return { kind: 'output' as const, value: { kind: 'observed' } }
        },
      }),
    )
    await w.createSession('loop-handover-finishing')
    await w.accept('in-1', 'say something')
    await w.until(() => asked === 1)
    const execution = await w.execution()
    const held = await attachmentOf(w, execution)
    const reloaded = reload(w, execution, held)
    const stopped = w.stopHost()
    gate.resolve()
    expect(await reloaded).toEqual({ failure: { kind: 'terminal' } })
    expect(await stopped).toEqual({ kind: 'settled' })
    expect(await attachmentOf(w, execution)).toBeNull()
  })
})

describe('a loop drive that throws', () => {
  it('still answers the handover waiting on it: the reload is not left waiting (Agent SPEC 172)', async () => {
    const w = await openLoop(worlds, reader, {
      model: silent,
      tool: () => ({ content: [replyText('read', 'read')], hold: never() }),
    })
    await w.createSession('loop-handover-throws')
    await w.accept('in-1', 'read it')
    await w.until(() => w.tools.invoke.calls.length === 1)
    const execution = await w.execution()
    const held = await attachmentOf(w, execution)
    // Every read of the record from here on is the drive's, and throws.
    const journal = loopJournal(w) as { loadLoop: (input: never) => Promise<unknown> }
    journal.loadLoop = () => {
      throw new Error('the record cannot be read')
    }
    let answer: unknown = 'unanswered'
    void reload(w, execution, held).then(answered => (answer = answered))
    await w.until(() => answer !== 'unanswered')
    expect(answer).toMatchObject({ failure: { kind: 'unavailable', owner: 'loop-engine' } })
  })
})

describe('a loop execution asked to hand over by a reload and by the ordered stop at once', () => {
  it('is handed over once: the reload has its proof and the stop is settled, not unresolved (Agent SPEC 170, 173)', async () => {
    const w = await openLoop(worlds, reader, {
      model: silent,
      tool: () => ({ content: [replyText('read', 'read')], hold: never() }),
    })
    await w.createSession('loop-handover-both')
    await w.accept('in-1', 'read it')
    await w.until(() => w.tools.invoke.calls.length === 1)
    const execution = await w.execution()
    const held = await attachmentOf(w, execution)
    const journal = loopJournal(w) as { loadLoop: (input: never) => Promise<unknown> }
    const load = journal.loadLoop.bind(journal)
    const gate = Promise.withResolvers<void>()
    let reads = 0
    journal.loadLoop = async input => {
      reads += 1
      await gate.promise
      return load(input)
    }
    const reloaded = reload(w, execution, held)
    await w.until(() => reads > 0)
    const stopped = w.stopHost()
    await Promise.race([stopped, new Promise(resolve => setTimeout(resolve, 500))])
    gate.resolve()
    expect(await reloaded).toMatchObject({ ok: expect.anything() })
    expect(await stopped).toEqual({ kind: 'settled' })
    expect(await attachmentOf(w, execution)).toBeNull()
  })
})

describe('a loop execution driven by a runtime', () => {
  it('prepares its requests with the definition the runtime is bound to: the record keeps none (Agent SPEC 171)', async () => {
    const talker = straightLoop(['take', 'model'], { finish: 'done' })
    const w = await openLoop(worlds, talker, {
      model: () => ({ parts: [replyText('said', 'said')], reason: 'stop' }),
      tool: () => ({ content: [] }),
    })
    const prepared: unknown[] = []
    const requests = w.ctx.get(agentRequestsKey) as { prepare: (input: never) => unknown }
    const prepare = requests.prepare.bind(requests)
    requests.prepare = input => {
      prepared.push((input as { definition: unknown }).definition)
      return prepare(input)
    }
    await w.createSession('loop-handover-definition')
    await w.accept('in-1', 'say something')
    await w.until(() => w.endedRuns().length === 1)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    const bound = creation().definition.candidate
    expect(prepared).not.toEqual([])
    expect(prepared).toEqual(prepared.map(() => bound))
  })
})

describe('a loop execution whose handover the Journal does not take', () => {
  it('leaves its runtime at the ordered stop where nothing it writes is taken any more and no cancel is owed: there is nothing to hand over (Agent SPEC 173)', async () => {
    const w = await openLoop(worlds, reader, {
      model: silent,
      tool: () => ({ content: [replyText('read', 'read')], hold: never() }),
    })
    await w.createSession('loop-handover-outpaced')
    await w.accept('in-1', 'read it')
    await w.until(() => w.tools.invoke.calls.length === 1)
    const journal = w.ctx.get(agentJournalKey) as { detach: (input: never) => Promise<unknown> }
    journal.detach = () => Promise.resolve({ failure: { kind: 'stale-advance' } })
    expect(await w.stopHost()).toEqual({ kind: 'settled' })
  })

  const DOWN = { failure: { kind: 'unavailable', owner: 'journal', diagnostic: 'not now' } }
  it.each([
    ['the handover is answered unavailable', 'agentJournal', 'detach', () => DOWN],
    [
      'the answer of a handover that was saved is lost',
      'agentJournal',
      'detach',
      async (input: { operation: string }, real: (input: never) => Promise<unknown>) => {
        await real(input as never)
        return { failure: { kind: 'commit-unknown', operation: input.operation } }
      },
    ],
    ['the record cannot be read', 'agentLoopJournal', 'loadLoop', () => DOWN],
  ] as const)(
    'is handed over by the ordered stop, which asks again, where once %s',
    async (_name, key, method, once) => {
      const w = await openLoop(worlds, reader, {
        model: silent,
        tool: () => ({ content: [replyText('read', 'read')], hold: never() }),
      })
      await w.createSession('loop-handover-again')
      await w.accept('in-1', 'read it')
      await w.until(() => w.tools.invoke.calls.length === 1)
      const execution = await w.execution()
      const journal = w.ctx.get(key) as unknown as Record<string, (input: never) => unknown>
      const real = journal[method]!.bind(journal) as (input: never) => Promise<unknown>
      let failed = 0
      let stopping = false
      journal[method] = input => {
        if (!stopping || failed > 0) return real(input)
        failed += 1
        return Promise.resolve((once as (...given: unknown[]) => unknown)(input, real))
      }
      stopping = true
      const stopped = await w.stopHost()
      expect(failed).toBe(1)
      expect(stopped).toEqual({ kind: 'settled' })
      expect(await attachmentOf(w, execution)).toBeNull()
      expect(w.tools.invoke.calls).toHaveLength(1)
    },
  )

  it('answers the reload the failure and keeps waiting: the attachment stays and the run goes on (Agent SPEC 173)', async () => {
    const gate = Promise.withResolvers<void>()
    const w = await openLoop(worlds, reader, {
      model: silent,
      tool: () => ({ content: [replyText('read', 'read')], hold: gate.promise }),
    })
    await w.createSession('loop-handover-refused')
    await w.accept('in-1', 'read it')
    await w.until(() => w.tools.invoke.calls.length === 1)
    const execution = await w.execution()
    const held = await attachmentOf(w, execution)
    if (held === null) throw new Error('the execution has no attachment')
    const journal = w.ctx.get(agentJournalKey) as { detach: (input: never) => Promise<unknown> }
    const detach = journal.detach.bind(journal)
    let refused = 0
    journal.detach = input => {
      if (refused > 0) return detach(input)
      refused += 1
      return Promise.resolve({
        failure: { kind: 'unavailable', owner: 'journal', diagnostic: 'not now' },
      })
    }
    expect(await reload(w, execution, held)).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(refused).toBe(1)
    expect(await attachmentOf(w, execution)).toEqual(held)
    gate.resolve()
    await w.until(() => w.endedRuns().length === 1)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(w.tools.invoke.calls).toHaveLength(1)
  })
})
