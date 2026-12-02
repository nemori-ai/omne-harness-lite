// @module-tag slow
// The properties of `agent/verification/position-pass` on the engine: one test each, named after the property.
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  AgentLoopJournal,
  ExtensionInput,
  LoopExtensionDeclaration,
  LoopRecordEntry,
} from '@omne-harness/agent-contract'
import type { LoopScript } from '@omne-harness/agent-contract/testing'
import { agentExecutionRecoveryKey } from '@omne-harness/agent-cordis-contract/cordis'
import { succeed } from '@omne-harness/operation-result'
import { TENANT } from './world.ts'
import { appendedTo, cancelRun, loopJournal, openLoop, silent } from './loop-world.ts'
import { evidenceOf, replyText, type W2Options, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
const roots: string[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const reader: LoopScript = async call => {
  await call('take')
  await call('tool', { name: 'read_file', arguments: { path: 'README.md' } })
  return call('finish', 'read')
}

const declaration = (name: string): LoopExtensionDeclaration => ({
  name,
  position: 'before_action',
  power: 'veto',
  implementation: { kind: 'builtin', builtinName: name },
})
const version = (name: string) => ({ owner: 'test', name, revision: '1', digest: `test:${name}` })
const BASIS = { owner: 'test', record: 'enabled', revision: '1', digest: 'test:enabled' }

/** The tenant's view: the members `names` gives now, or a read that fails while `readable` says no. */
function view(
  names: () => readonly string[],
  readable = () => true,
  reads = { count: 0 },
): W2Options['enabledExtensions'] {
  return {
    async read(input) {
      reads.count += 1
      if (!readable())
        return { failure: { kind: 'unavailable', owner: 'test-view', diagnostic: 'not readable' } }
      const members =
        input.position === 'before_action'
          ? names().map(name => ({ declaration: declaration(name), implementation: version(name) }))
          : []
      return succeed({ members, basis: BASIS })
    },
  }
}

type Invoked = Readonly<{ name: string; mode: string }>

/** Each member answers as `answer` says; every call is kept with the mode it was made in. */
function members(w: W2World, answer: (name: string) => unknown | Promise<unknown>) {
  const invoked: Invoked[] = []
  w.extensions.always(async ({ passage }) => {
    const { name } = passage.declaration
    return succeed({
      implementation: version(name),
      invoke: async (_input: ExtensionInput, _signal: AbortSignal, mode?: { kind: string }) => {
        invoked.push({ name, mode: mode?.kind ?? 'fresh' })
        return { kind: 'output' as const, value: await answer(name) }
      },
    })
  })
  return invoked
}

const OBSERVED = { kind: 'observed' }
const membersConcluded = (landed: readonly LoopRecordEntry[]) =>
  landed.flatMap(entry =>
    entry.kind === 'agent-member' && entry.point === 'before_action' ? [entry.index] : [],
  )
const chainsOpened = (landed: readonly LoopRecordEntry[]) =>
  landed.flatMap(entry =>
    entry.kind === 'agent-pass' && entry.point === 'before_action' ? [entry.chain] : [],
  )

async function heldAtA(names: () => readonly string[]) {
  const gate = Promise.withResolvers<void>()
  const w = await openLoop(worlds, reader, {
    model: silent,
    tool: () => ({ content: [replyText('read', 'read')] }),
    enabledExtensions: view(names),
  })
  const invoked = members(w, async name => {
    if (name === 'a') await gate.promise
    return OBSERVED
  })
  const landed = appendedTo(w)
  await w.createSession('position-pass')
  await w.accept('in-1', 'read it')
  await w.until(() => invoked.length === 1, 15_000)
  return { w, invoked, landed, release: () => gate.resolve() }
}

/** What the writer answers a conclusion of the open pass's first member, offered just before the cancel end lands. */
function offeredAtCancelEnd(w: W2World, landed: readonly LoopRecordEntry[]) {
  const answers: unknown[] = []
  const journal = loopJournal(w) as { appendLoop: AgentLoopJournal<unknown>['appendLoop'] }
  const append = journal.appendLoop.bind(journal)
  journal.appendLoop = async input => {
    const pass = landed.findLast(entry => entry.kind === 'agent-pass')
    const ends = input.append.some(
      entry => entry.kind === 'finished' && entry.outcome.kind === 'cancelled',
    )
    if (ends && answers.length === 0 && pass?.kind === 'agent-pass') {
      const { call, point, action } = pass
      const member: LoopRecordEntry = {
        kind: 'agent-member',
        call,
        point,
        action,
        index: 0,
        conclusion: { output: OBSERVED },
      }
      const operation = `${input.operation}/offered` as typeof input.operation
      answers.push(await append({ ...input, operation, events: [], effects: [], append: [member] }))
    }
    return append(input)
  }
  return answers
}

describe('PositionPass on the engine', () => {
  it('SnapStable: a view that changes while the pass is open leaves the chain it opened with', async () => {
    let names: readonly string[] = ['a', 'b']
    const { w, invoked, landed, release } = await heldAtA(() => names)
    names = ['a', 'c']
    release()
    await w.until(() => w.endedRuns().length === 1, 15_000)
    const [chain] = chainsOpened(landed)
    expect(chain?.map(member => JSON.parse(member).declaration.name)).toEqual(['a', 'b'])
    expect(invoked.map(call => call.name)).toEqual(['a', 'b'])
  })

  it('OnlySnapRuns: a member enabled in the middle of the pass does not run in it', async () => {
    let names: readonly string[] = ['a']
    const { w, invoked, release } = await heldAtA(() => names)
    names = ['a', 'c']
    release()
    await w.until(() => w.endedRuns().length === 1, 15_000)
    expect(invoked.map(call => call.name)).toEqual(['a'])
  })

  it('NeverLeftUnread after the terminal: a chain that cannot be read is recorded as not observed, and the end is written', async () => {
    const w = await openLoop(worlds, reader, {
      model: silent,
      tool: () => ({ content: [replyText('read', 'read')] }),
      enabledExtensions: {
        async read(input) {
          if (input.position === 'after_terminal')
            return {
              failure: { kind: 'unavailable', owner: 'test-view', diagnostic: 'not readable' },
            }
          return succeed({ members: [], basis: BASIS })
        },
      },
    })
    const landed = appendedTo(w)
    await w.createSession('position-pass-unread-end')
    await w.accept('in-1', 'read it')
    const observedAt = () =>
      landed.findIndex(entry => entry.kind === 'agent-passed' && entry.point === 'after_terminal')
    await w.until(() => observedAt() >= 0, 15_000)
    expect(landed.findIndex(entry => entry.kind === 'finished')).toBeLessThan(observedAt())
    expect(landed[observedAt()]).toMatchObject({
      outcome: 'go',
      effect: { unread: expect.anything() },
    })
  })

  it('InOrder: the members run in chain order, and after a veto no later member is requested', async () => {
    const w = await openLoop(worlds, reader, {
      model: silent,
      tool: () => ({ content: [replyText('read', 'read')] }),
      enabledExtensions: view(() => ['a', 'b']),
    })
    const invoked = members(w, name =>
      name === 'a' ? { kind: 'veto', reason: 'not this' } : OBSERVED,
    )
    const landed = appendedTo(w)
    await w.createSession('position-pass-veto')
    await w.accept('in-1', 'read it')
    await w.until(() =>
      landed.some(entry => entry.kind === 'agent-passed' && entry.point === 'before_action'),
    )
    expect(invoked.map(call => call.name)).toEqual(['a'])
    expect(membersConcluded(landed)).toEqual([0])
    expect(landed).toContainEqual(
      expect.objectContaining({ kind: 'agent-passed', point: 'before_action', outcome: 'veto' }),
    )
    expect(w.tools.invoke.calls).toHaveLength(0)
  })

  it('NeverLeftUnread: while the enabled extensions cannot be read the position waits; it does not pass as empty', async () => {
    let readable = false
    const reads = { count: 0 }
    const w = await openLoop(worlds, reader, {
      model: silent,
      tool: () => ({ content: [replyText('read', 'read')] }),
      enabledExtensions: view(
        () => ['a'],
        () => readable,
        reads,
      ),
    })
    const invoked = members(w, () => OBSERVED)
    const landed = appendedTo(w)
    await w.createSession('position-pass-unread')
    await w.accept('in-1', 'read it')
    // Each check reads the view again: two reads mean the position has waited through one.
    await w.until(() => reads.count >= 2, 15_000)
    expect(chainsOpened(landed)).toEqual([])
    expect(w.tools.invoke.calls).toHaveLength(0)
    expect(w.endedRuns()).toEqual([])
    readable = true
    await w.until(() => w.endedRuns().length === 1, 15_000)
    expect(invoked.map(call => call.name)).toEqual(['a'])
  })

  it('NoStartAfterCancel: once the cancel stands no member begins, and the return of the one in flight is not adopted', async () => {
    const { w, invoked, landed, release } = await heldAtA(() => ['a', 'b'])
    const offered = offeredAtCancelEnd(w, landed)
    await cancelRun(w, 'cancel-1')
    await w.until(async () => (await w.lastOutcome()) === 'cancelled', 15_000)
    release()
    await w.until(() => landed.some(entry => entry.kind === 'finished'), 15_000)
    expect(invoked.map(call => call.name)).toEqual(['a'])
    expect(membersConcluded(landed)).toEqual([])
    expect(offered).toEqual([{ failure: { kind: 'stale-advance' } }])
  })
})

// A drive lost with its process while member b is in flight; the next process takes the execution back.
async function lostAtB() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'position-pass-')))
  roots.push(root)
  const never = Promise.withResolvers<void>()
  const first = await openLoop([], reader, {
    model: silent,
    tool: () => ({ content: [replyText('read', 'read')] }),
    enabledExtensions: view(() => ['a', 'b']),
    root,
  })
  const before = members(first, async name => {
    if (name === 'b') await never.promise
    return OBSERVED
  })
  const landed = appendedTo(first)
  await first.createSession('position-pass-lost')
  await first.accept('in-1', 'read it')
  await first.until(() => before.some(call => call.name === 'b'), 15_000)
  const recovery = first.ctx.get(agentExecutionRecoveryKey)
  const execution = await first.execution()
  const status = await recovery?.status({ ...first.agentAccess, execution })
  const lost = status !== undefined && 'ok' in status ? status.ok.executionAttachment : null
  if (lost === null) throw new Error('the execution has no attachment')
  await first.close()
  const w = await openLoop(worlds, reader, {
    model: silent,
    tool: () => ({ content: [replyText('read', 'read')] }),
    enabledExtensions: view(() => ['a', 'b']),
    root,
    lostContact: instance => (instance === lost.instance ? evidenceOf('w2/process-gone') : null),
    deployedTenants: [TENANT],
  })
  const after = members(w, () => OBSERVED)
  const resumed = appendedTo(w)
  await w.until(() => w.endedRuns().length === 1, 60_000)
  return { before, after, landed, resumed }
}

describe('PositionPass on the engine across a lost drive', () => {
  it('NoRecall: a member whose conclusion is on the record is not invoked again after the takeover', async () => {
    const { before, after } = await lostAtB()
    expect(before.map(call => call.name)).toEqual(['a', 'b'])
    expect(after.map(call => call.name)).toEqual(['b'])
  }, 150_000)

  it('FreshOnce: the call in flight when the drive was lost is made again in replay, never fresh', async () => {
    const { after } = await lostAtB()
    expect(after).toEqual([{ name: 'b', mode: 'replay' }])
  }, 150_000)

  it('UnavailableNeverRan: the lost result forms no conclusion of its own; the replay concludes the member', async () => {
    const { landed, resumed } = await lostAtB()
    expect(membersConcluded(landed)).toEqual([0])
    const concluded = resumed.filter(
      entry => entry.kind === 'agent-member' && entry.point === 'before_action',
    )
    expect(concluded).toEqual([
      expect.objectContaining({
        index: 1,
        conclusion: expect.objectContaining({ output: OBSERVED }),
      }),
    ])
  }, 150_000)
})

// What the extension runtime gives a member to act outside with: an act is written down before it is done, and the
// same passage asked again in replay is answered from what was written.
function capability() {
  const written = new Map<string, string>()
  const outside: string[] = []
  return {
    outside,
    act(passage: string, mode: { kind: string } | undefined, what: string): string {
      const recorded = written.get(passage)
      if (mode?.kind === 'replay' && recorded !== undefined) return recorded
      written.set(passage, what)
      outside.push(what)
      return what
    },
  }
}

describe('LoopExec on the engine across a lost drive', () => {
  it('NoDup: a member that acted outside through its capability before the drive was lost is replayed, and the act is not done again', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'loop-exec-nodup-')))
    roots.push(root)
    const never = Promise.withResolvers<void>()
    const outside = capability()
    const passages: Readonly<{ mode: string; passage: string }>[] = []
    const install = (w: W2World, hold: boolean) =>
      w.extensions.always(async ({ passage }) =>
        succeed({
          implementation: version(passage.declaration.name),
          invoke: async (input: ExtensionInput, _signal: AbortSignal, mode?: { kind: string }) => {
            passages.push({ mode: mode?.kind ?? 'fresh', passage: String(input.passage) })
            outside.act(String(input.passage), mode, 'a note written outside')
            if (hold) await never.promise
            return { kind: 'output' as const, value: OBSERVED }
          },
        }),
      )
    const first = await openLoop([], reader, {
      model: silent,
      tool: () => ({ content: [replyText('read', 'read')] }),
      enabledExtensions: view(() => ['a']),
      root,
    })
    install(first, true)
    await first.createSession('loop-exec-nodup')
    await first.accept('in-1', 'read it')
    await first.until(() => passages.length === 1, 15_000)
    const execution = await first.execution()
    const status = await first.ctx
      .get(agentExecutionRecoveryKey)
      ?.status({ ...first.agentAccess, execution })
    const lost = status !== undefined && 'ok' in status ? status.ok.executionAttachment : null
    if (lost === null) throw new Error('the execution has no attachment')
    await first.close()
    const w = await openLoop(worlds, reader, {
      model: silent,
      tool: () => ({ content: [replyText('read', 'read')] }),
      enabledExtensions: view(() => ['a']),
      root,
      lostContact: instance => (instance === lost.instance ? evidenceOf('w2/process-gone') : null),
      deployedTenants: [TENANT],
    })
    install(w, false)
    await w.until(() => w.endedRuns().length === 1, 60_000)
    expect(w.endedRuns().map(run => run.outcome)).toEqual(['completed'])
    expect(outside.outside).toEqual(['a note written outside'])
    const [made, again] = passages
    expect(passages).toHaveLength(2)
    expect([made?.mode, again?.mode]).toEqual(['fresh', 'replay'])
    expect(again?.passage).toBe(made?.passage)
  }, 150_000)
})
