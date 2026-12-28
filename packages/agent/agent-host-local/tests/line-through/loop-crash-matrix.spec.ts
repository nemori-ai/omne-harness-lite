// @module-tag slow
import { loopsOf } from './test-loops.ts'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { succeed } from '@omne-harness/operation-result'
import { awaitsOutcome } from '@omne-harness/agent-contract'
import type {
  AgentExecutionId,
  AgentLoopJournal,
  ConsumptionId,
  DecisionCardDraft,
  DecisionCards,
  EnabledExtension,
  ExtensionInput,
  LoopExtensionDeclaration,
  LoopRecordEntry,
  MemberActed,
  SystemExtensions,
} from '@omne-harness/agent-contract'
import { reactLoop } from '@omne-harness/agent-contract/testing'
import {
  agentDecisionCardsKey,
  agentJournalEntriesKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import type { ContentBlock } from '@omne-harness/content-block'
import type { ModelRuntime } from '@omne-harness/model-contract'
import { modelRuntimeKey } from '@omne-harness/model-cordis-contract/cordis'
import type { ToolRuntime } from '@omne-harness/tool-contract'
import { toolRuntimeKey } from '@omne-harness/tool-cordis-contract/cordis'
import { TENANT } from './world.ts'
import { scriptedCompaction } from './compaction-world.ts'
import {
  evidenceOf,
  openW2World,
  replyText,
  toolCallBlock,
  type ModelScript,
  type W2Options,
  type W2World,
} from './w2-world.ts'
import {
  answered,
  askingAdmission,
  boundRun,
  cancelRun,
  instanceOf,
  loopJournal,
  nextAfter,
  recordUntilSettled,
  seatPerson,
  type Person,
} from './loop-world.ts'

const worlds: W2World[] = []
const roots: string[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const worker = reactLoop({ after: [['tool', 'read_file', { path: 'README.md' }]], finish: 'read' })

// The loop compacts when model() says the request needs it, then asks again.
const compactingWorker = reactLoop({
  compaction: true,
  after: [['tool', 'read_file', { path: 'README.md' }]],
  finish: 'read',
})

const README = 'the readme says hello'
/** The Model answers by how many calls it took in all processes: a call asked twice gets the wrong answer. */
function readingModel(
  asked: { count: number },
  calls: readonly string[],
  long = false,
  cut = false,
): ModelScript {
  return () => {
    asked.count += 1
    const said = long ? [replyText('long', 'memo '.repeat(1_200))] : []
    const parts = [...said, ...calls.map(call => toolCallBlock(call))]
    if (asked.count > 1) return { parts: [replyText('said', README)], reason: 'stop' }
    return cut
      ? { parts, reason: 'limit', cutCall: { tool: 'Files', value: '{"path":' } }
      : { parts, reason: 'tool-suggestions' }
  }
}

type Compacting = ReturnType<typeof scriptedCompaction>

type Process = Readonly<{
  root?: string
  asked: { count: number }
  lostContact?: (instance: string) => boolean
  person?: Person
  calls?: readonly string[]
  /** The compaction provider, kept across processes as its store would be; the loop compacts with it. */
  compacting?: Compacting
  /** Tool answers the call the loop makes for itself with a background placeholder first, its result after. */
  background?: boolean
  /** The first reply stops at a limit: its sealed call is whole, a second call arrived only in part. */
  cut?: boolean
  /** A trusted member of the end has a check done for it once, and tells here what it heard of it. */
  checks?: MemberActed[]
}>

const CHECKER = {
  declaration: { name: 'checks', power: 'veto', position: 'before_terminal' },
  implementation: { owner: 'test', record: 'checks', revision: '1', digest: 'test:checks' },
} as unknown as EnabledExtension
const checksAtEnd = (heard: MemberActed[]) =>
  ({
    read: async ({ position }: { position: string }) =>
      succeed(position === 'before_terminal' ? [CHECKER] : []),
    resolve: async () =>
      succeed({
        implementation: CHECKER.implementation,
        invoke: async ({ acted = [] }: ExtensionInput) => {
          const act = {
            use: 'run',
            key: 'check',
            tool: 'read_file',
            arguments: { path: 'CHECK.md' },
          }
          if (acted.length === 0) return { kind: 'act', act }
          heard.splice(0, heard.length, ...acted)
          return { kind: 'output', value: { kind: 'observed' } }
        },
      }),
  }) as unknown as SystemExtensions<unknown>

const RELEASE: DecisionCardDraft = {
  explanation: 'let it read?',
  options: [{ id: 'allow-once', label: 'Allow once' }],
  about: { position: 'before_action' },
}

async function openProcess(process: Process) {
  const { root, asked, lostContact, person, calls = ['call-read'], compacting } = process
  const placed = process.background === true ? { background: true as const } : {}
  const loops = loopsOf({
    worker: compacting === undefined ? worker : compactingWorker,
  })
  const w = await openW2World({
    model: readingModel(asked, calls, compacting !== undefined, process.cut === true),
    ...(compacting === undefined
      ? {}
      : {
          compaction: compacting.service,
          earlier: 'session' as const,
          measure: (input: unknown) => Math.ceil(JSON.stringify(input).length / 4),
        }),
    tool: (_index, { consumer }) => ({
      content: [replyText('readme', README)],
      ...(awaitsOutcome(consumer.position) ? placed : {}),
    }),
    loops,
    ...(process.checks === undefined ? {} : { systemExtensions: checksAtEnd(process.checks) }),
    ...(root === undefined ? {} : { root }),
    ...(lostContact === undefined
      ? {}
      : {
          lostContact: instance => (lostContact(instance) ? evidenceOf('w2/process-gone') : null),
          deployedTenants: [TENANT],
          toolProcess: 'next',
        }),
  })
  worlds.push(w)
  loops.choose('worker')
  if (person !== undefined) {
    seatPerson(w, person)
    askingAdmission(w, RELEASE)
  }
  return w
}

type Commit = Readonly<{
  entries: readonly LoopRecordEntry[]
  consumptions: readonly ConsumptionId[]
  processes: boolean
}>

const never = () => new Promise<never>(() => {})

/** After the given commit the process is gone: its drive asks nothing more of the Model, Tool, a person or its record. */
function goneAfter(w: W2World, commits: readonly Commit[], freezeAfter: number): void {
  const gone = () => commits.length >= freezeAfter
  const calls = (w.ctx.get(modelRuntimeKey) as ModelRuntime<unknown>).calls
  const admit = calls.admit.bind(calls)
  calls.admit = input => (gone() ? never() : admit(input))
  const tools = w.ctx.get(toolRuntimeKey) as ToolRuntime<unknown, ContentBlock>
  const invoke = tools.invoke.bind(tools)
  tools.invoke = input => (gone() ? never() : invoke(input))
  const cards = w.ctx.get(agentDecisionCardsKey) as DecisionCards<unknown>
  const present = cards.present.bind(cards)
  cards.present = input => (gone() ? never() : present(input))
}

/** Every commit that landed on the record, in order; after the given one the drive writes nothing more. */
function landedOn(w: W2World, freezeAfter = Infinity): Commit[] {
  const commits: Commit[] = []
  const journal = loopJournal(w) as { appendLoop: AgentLoopJournal<unknown>['appendLoop'] }
  const append = journal.appendLoop.bind(journal)
  if (freezeAfter !== Infinity) goneAfter(w, commits, freezeAfter)
  journal.appendLoop = async input => {
    if (commits.length >= freezeAfter) return never()
    const answer = await append(input)
    if ('ok' in answer)
      commits.push({
        entries: [...input.append],
        consumptions: input.effects.map(effect => effect.pending.consumption),
        processes: input.caller.kind === 'processed',
      })
    return answer
  }
  return commits
}

/** Every call this process dispatched has its result received: nothing it started is still under way. */
async function quiet(w: W2World, execution: AgentExecutionId, commits: readonly Commit[]) {
  const entries = w.ctx.get(agentJournalEntriesKey)
  if (entries === undefined) throw new Error('no journal entries are assembled')
  await w.until(async () => {
    let received = 0
    for (const consumption of new Set(commits.flatMap(commit => commit.consumptions))) {
      const read = await entries.receivedOf({ ...w.agentAccess, execution, consumption })
      if ('ok' in read && read.ok.some(item => item.delivery.key.kind === 'result')) received += 1
    }
    return received >= w.modelCalls.length + w.tools.invoke.calls.length
  }, 15_000)
}

// A draft kept ahead of its entry is one per pass, named by the revision that pass read and by what it holds (Agent
// SPEC, the identity of a draft). A drive that comes back reads a later revision, so the records are compared without it, and without when a member concluded.
function passless<E>(entries: readonly E[]): E[] {
  const named = /\/\d+\/([0-9a-f]{32}\/(?:request|allowed))/g
  const text = JSON.stringify(entries).replace(named, '/$1')
  return JSON.parse(text, (key, value) =>
    key === 'conclusion' ? { ...value, at: null } : value,
  ) as E[]
}

async function straightRun(
  person?: Person,
  calls?: readonly string[],
  compaction = false,
  background = false,
  cut = false,
  checks?: MemberActed[],
) {
  const asked = { count: 0 }
  const compacting = compaction ? scriptedCompaction(() => 'summary') : undefined
  const w = await openProcess({
    asked,
    background,
    cut,
    ...(checks === undefined ? {} : { checks }),
    ...(person === undefined ? {} : { person }),
    ...(calls === undefined ? {} : { calls }),
    ...(compacting === undefined ? {} : { compacting }),
  })
  const commits = landedOn(w)
  await w.createSession('loop-crash')
  await w.runRound(1, 'what does the readme say', 30_000, 'settled')
  return {
    outcome: await w.lastOutcome(),
    entries: passless(commits.flatMap(commit => commit.entries)),
    commits: commits.length,
    models: asked.count,
    tools: w.tools.invoke.calls.length,
    presents: w.cards.present.calls.length,
    compactions: compacting?.requests.length ?? 0,
    processed: commits.filter(commit => commit.processes).length,
  }
}

async function lostAfter(
  freezeAfter: number,
  person?: Person,
  calls?: readonly string[],
  compaction = false,
  background = false,
  cut = false,
  checks?: MemberActed[],
) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'loop-crash-')))
  roots.push(root)
  const asked = { count: 0 }
  const compacting = compaction ? scriptedCompaction(() => 'summary') : undefined
  const seated = {
    background,
    cut,
    ...(checks === undefined ? {} : { checks }),
    ...(person === undefined ? {} : { person }),
    ...(calls === undefined ? {} : { calls }),
    ...(compacting === undefined ? {} : { compacting }),
  }
  const first = await openProcess({ root, asked, ...seated })
  const before = landedOn(first, freezeAfter)
  await first.createSession('loop-crash')
  await first.accept('in-1', 'what does the readme say')
  await first.until(() => before.length === freezeAfter, 15_000)
  const execution = await first.execution()
  await quiet(first, execution, before)
  const gone = await instanceOf(first, execution)
  const firstTools = first.tools.invoke.calls.length
  const firstPresents = first.cards.present.calls.length
  worlds.splice(worlds.indexOf(first), 1)
  await first.close()

  const next = await openProcess({
    root,
    asked,
    lostContact: instance => instance === gone,
    ...seated,
  })
  const after = landedOn(next)
  await next.until(() => next.endedRuns().length === 1, 30_000)
  const { settled } = await recordUntilSettled(next, execution, 15_000)
  return {
    outcome: next.endedRuns()[0]?.outcome,
    entries: passless([...before, ...after].flatMap(commit => commit.entries)),
    commits: before.length + after.length,
    models: asked.count,
    tools: firstTools + next.tools.invoke.calls.length,
    presents: firstPresents + next.cards.present.calls.length,
    compactions: compacting?.requests.length ?? 0,
    settled,
  }
}

type Voided = Extract<LoopRecordEntry, { kind: 'voided' }>

// A crash between a model call's intent and its admission leaves its result unknown: the next drive asks the Model,
// which never took it, so the intent is voided and sent again under its next attempt (Agent SPEC 229). Past that, the
// record is the straight one as of the first attempt: taking out each such void and the sending it voided costs two
// commits apiece, and the call's action, reply consumption and the attempt its actions name go back to the first.
function unvoided<R extends Readonly<{ entries: readonly LoopRecordEntry[]; commits: number }>>(
  run: R,
): R {
  const resent = new Map<string, Voided>()
  for (const entry of run.entries)
    if (entry.kind === 'voided' && entry.again !== null) resent.set(entry.again, entry)
  const firstOf = (voided: Voided): Voided => {
    const earlier = resent.get(voided.action)
    return earlier === undefined ? voided : firstOf(earlier)
  }
  const gone = new Set([...resent.values()].map(entry => entry.action))
  const calls = new Set([...resent.values()].map(entry => entry.call))
  const entries = run.entries.flatMap((entry): LoopRecordEntry[] => {
    if (entry.kind === 'voided' && entry.again !== null) return []
    const replied =
      entry.kind === 'fed' &&
      (entry.answer.kind === 'received' || entry.answer.kind === 'truncated')
    if (replied && calls.has(entry.call)) {
      const consumption = entry.answer.consumption.replace(/\/main-a\d+\//, '/main/')
      return [{ ...entry, answer: { ...entry.answer, consumption: consumption as ConsumptionId } }]
    }
    const asked = entry.kind === 'asked' ? (entry.request as { model?: number } | null) : null
    if (entry.kind === 'asked' && asked?.model !== undefined && calls.has(asked.model))
      return [{ ...entry, request: { ...asked, attempt: 0 } }]
    if (entry.kind !== 'issued' || entry.target.kind !== 'model') return [entry]
    if (gone.has(entry.target.action)) return []
    const voided = resent.get(entry.target.action)
    if (voided === undefined) return [entry]
    return [{ ...entry, target: { ...entry.target, action: firstOf(voided).action } }]
  })
  return { ...run, entries, commits: run.commits - 2 * resent.size }
}

describe('C7: a loop execution loses its live drive after any commit', () => {
  it('goes on from its record each time: the same record, each call asked once, the execution settles', async () => {
    const straight = await straightRun()
    // Every result is processed once fed: two model replies, the acted tool's result, the program's own tool call.
    expect(straight).toMatchObject({
      outcome: 'completed',
      models: 2,
      tools: 2,
      presents: 0,
      processed: 4,
    })
    expect(straight.commits).toBeGreaterThan(8)
    const { processed: _once, ...same } = straight
    for (let freezeAfter = 1; freezeAfter < straight.commits; freezeAfter += 1)
      expect({ freezeAfter, ...unvoided(await lostAfter(freezeAfter)) }).toEqual({
        freezeAfter,
        ...same,
        settled: true,
      })
  }, 900_000)
})

describe('AG-68: a loop execution whose reply was cut at a limit loses its live drive after any commit', () => {
  it('writes the truncation reminder once in all, after the result of the sealed call, and goes on from its record the same', async () => {
    const straight = await straightRun(undefined, undefined, false, false, true)
    expect(straight).toMatchObject({ outcome: 'completed', models: 2, tools: 2, presents: 0 })
    const reminded = (entries: readonly LoopRecordEntry[]) =>
      entries.filter(entry => entry.kind === 'truncation-reminded')
    expect(reminded(straight.entries)).toHaveLength(1)
    const { processed: _once, ...same } = straight
    for (let freezeAfter = 1; freezeAfter < straight.commits; freezeAfter += 1)
      expect({
        freezeAfter,
        ...unvoided(await lostAfter(freezeAfter, undefined, undefined, false, false, true)),
      }).toEqual({ freezeAfter, ...same, settled: true })
  }, 900_000)
})

describe('C206: a loop call its node waits for, answered with a background placeholder first, loses its live drive after any commit', () => {
  it('goes on from its record each time: the placeholder feeds nothing, the real outcome is fed once, and the record is the one of a call that never left the foreground', async () => {
    const foreground = await straightRun()
    const straight = await straightRun(undefined, undefined, false, true)
    expect(straight).toEqual(foreground)
    const { processed: _once, ...same } = straight
    for (let freezeAfter = 1; freezeAfter < straight.commits; freezeAfter += 1)
      expect({
        freezeAfter,
        ...unvoided(await lostAfter(freezeAfter, undefined, undefined, false, true)),
      }).toEqual({ freezeAfter, ...same, settled: true })
  }, 900_000)
})

describe('C3: a loop execution whose actions wait on cards loses its live drive after any commit', () => {
  it('presents each card once in all and goes on from its record the same: the batch action and the program call', async () => {
    const person = (): Person => ({ presented: new Map(), reply: answered('allow-once') })
    const straight = await straightRun(person())
    expect(straight).toMatchObject({ outcome: 'completed', models: 2, tools: 2, presents: 2 })
    const { processed: _once, ...same } = straight
    for (let freezeAfter = 1; freezeAfter < straight.commits; freezeAfter += 1)
      expect({ freezeAfter, ...unvoided(await lostAfter(freezeAfter, person())) }).toEqual({
        freezeAfter,
        ...same,
        settled: true,
      })
  }, 900_000)
})

describe('what a member of the end has done for it, after a card, loses its live drive after any commit', () => {
  it('is judged, asked about and sent once in all, and the member hears the same of it', async () => {
    const person = (): Person => ({ presented: new Map(), reply: answered('allow-once') })
    const heard: MemberActed[] = []
    const straight = await straightRun(person(), undefined, false, false, false, heard)
    expect(straight).toMatchObject({ outcome: 'completed', models: 2, tools: 3, presents: 3 })
    expect(heard).toMatchObject([{ act: { key: 'check' }, end: { kind: 'ran', ok: true } }])
    const { processed: _once, ...same } = straight
    for (let freezeAfter = 1; freezeAfter < straight.commits; freezeAfter += 1) {
      const again: MemberActed[] = []
      const lost = await lostAfter(freezeAfter, person(), undefined, false, false, false, again)
      expect({ freezeAfter, ...unvoided(lost) }).toEqual({ freezeAfter, ...same, settled: true })
      expect({ freezeAfter, again }).toEqual({ freezeAfter, again: heard })
    }
  }, 900_000)
})

describe('C2: a batch of two actions, each waiting on a person, loses its live drive after any commit', () => {
  it('judges, asks and sends each once in all and goes on from its record the same', async () => {
    const person = (): Person => ({ presented: new Map(), reply: answered('allow-once') })
    const calls = ['call-read', 'call-again']
    const straight = await straightRun(person(), calls)
    expect(straight).toMatchObject({ outcome: 'completed', models: 2, tools: 3, presents: 3 })
    const { processed: _once, ...same } = straight
    for (let freezeAfter = 1; freezeAfter < straight.commits; freezeAfter += 1)
      expect({ freezeAfter, ...unvoided(await lostAfter(freezeAfter, person(), calls)) }).toEqual({
        freezeAfter,
        ...same,
        settled: true,
      })
  }, 900_000)
})

// What a compaction entry holds that does not depend on which process prepared it: evidence minted under an
// attachment differs between processes, the preparation, task and consumption it names do not.
function comparable(entries: readonly LoopRecordEntry[]): readonly unknown[] {
  return entries.map(entry => {
    switch (entry.kind) {
      case 'compaction-needed':
        return { kind: entry.kind, call: entry.call, preparation: entry.preparation.id }
      case 'compacting':
        return {
          ...entry,
          task: { task: entry.task.task.task, consumption: entry.task.consumption },
        }
      case 'compacted':
        return { kind: entry.kind, call: entry.call }
      default:
        return entry
    }
  })
}

describe('C4: a loop execution that compacts loses its live drive after any commit', () => {
  it('compacts once in all, asks the model once more after it, and goes on from its record the same', async () => {
    const straight = await straightRun(undefined, undefined, true)
    expect(straight).toMatchObject({ outcome: 'completed', models: 2, compactions: 1 })
    const { processed: _once, entries, ...same } = straight
    for (let freezeAfter = 1; freezeAfter < straight.commits; freezeAfter += 1) {
      const lost = unvoided(await lostAfter(freezeAfter, undefined, undefined, true))
      expect({ freezeAfter, ...lost, entries: comparable(lost.entries) }).toEqual({
        freezeAfter,
        ...same,
        entries: comparable(entries),
        settled: true,
      })
    }
  }, 900_000)
})

/** The process that drove the execution is gone; the next one opens on the same root and counts the attachments it makes. */
describe('AG-55: a Run already has its terminal, its execution record is still open, and the live drive is lost', () => {
  it('a cancel taken before the drive was lost, after any commit, is closed out by the next process: no attachment is made and the Run stays cancelled', async () => {
    const { commits } = await straightRun()
    const closed: unknown[] = []
    for (let freezeAfter = 1; freezeAfter < commits; freezeAfter += 1) {
      const root = await realpath(await mkdtemp(join(tmpdir(), 'loop-terminal-')))
      roots.push(root)
      const asked = { count: 0 }
      const first = await openProcess({ root, asked })
      const before = landedOn(first, freezeAfter)
      await first.createSession('loop-terminal')
      await first.accept('in-1', 'what does the readme say')
      await first.until(() => before.length === freezeAfter, 15_000)
      await cancelRun(first, 'cancel-lost')
      expect(await first.lastOutcome()).toBe('cancelled')
      const record = { ...first.agentAccess, execution: await first.execution() }
      await first.until(async () => {
        const read = await loopJournal(first).loadLoop(record)
        return 'ok' in read && read.ok.controls.some(control => control.command.kind === 'cancel')
      }, 15_000)

      const { next, execution, attached } = await nextAfter(worlds, first, gone =>
        openProcess({ root, asked, lostContact: instance => instance === gone }),
      )
      // Closed out is what the drive owes. A call the record names as sent and Tool never got stays with the coordinator.
      const closing = async () => {
        const read = await loopJournal(next).loadLoop({ ...next.agentAccess, execution })
        if ('failure' in read) return read.failure.kind === 'terminal'
        return read.ok.entries.some(entry => entry.kind === 'finished')
      }
      const finished = await next.until(closing, 15_000).then(
        () => true,
        () => false,
      )
      const outcome = await next.lastOutcome()
      closed.push({ freezeAfter, finished, attached: attached.count, outcome })
    }
    const all = { finished: true, attached: 0, outcome: 'cancelled' }
    expect(closed).toEqual(closed.map((_, at) => ({ freezeAfter: at + 1, ...all })))
  }, 600_000)

  it('a Run bounded because its resume was refused leaves its record open, and the next process abandons the record: it settles, no attachment is made and the Run stays failed', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'loop-terminal-')))
    roots.push(root)
    const asked = { count: 0 }
    const first = await openProcess({ root, asked })
    const before = landedOn(first, 3)
    await first.createSession('loop-terminal')
    await first.accept('in-1', 'what does the readme say')
    await first.until(() => before.length === 3, 15_000)
    await boundRun(first, 'bound-lost')
    expect(await first.lastOutcome()).toBe('failed')
    const open = await loopJournal(first).loadLoop({
      ...first.agentAccess,
      execution: await first.execution(),
    })
    expect('ok' in open && open.ok.controls).toEqual([])

    const { next, execution, attached } = await nextAfter(worlds, first, gone =>
      openProcess({ root, asked, lostContact: instance => instance === gone }),
    )
    const { settled } = await recordUntilSettled(next, execution, 15_000)
    expect(settled).toBe(true)
    expect(attached.count).toBe(0)
    expect(await next.lastOutcome()).toBe('failed')
  }, 90_000)

  const WITNESS: LoopExtensionDeclaration = {
    name: 'witness',
    position: 'after_terminal',
    power: 'observe',
    implementation: { kind: 'builtin', builtinName: 'witness' },
  }
  const WITNESS_VERSION = { owner: 'test', name: 'witness', revision: '1', digest: 'test:witness' }
  const atEnd: W2Options['enabledExtensions'] = {
    async read(input) {
      const seated = input.position === 'after_terminal'
      return succeed({
        members: seated ? [{ declaration: WITNESS, implementation: WITNESS_VERSION }] : [],
        basis: { owner: 'test', record: 'r', revision: '1', digest: 'test:r' },
      })
    },
  }
  /** A process whose loop has an observer of the end; it concludes when `observed` settles. */
  async function witnessed(root: string, observed: Promise<void>, gone?: string) {
    const loops = loopsOf({ worker })
    const w = await openW2World({
      model: readingModel({ count: 1 }, []),
      tool: () => ({ content: [replyText('readme', README)] }),
      loops,
      root,
      enabledExtensions: atEnd,
      ...(gone === undefined
        ? {}
        : {
            lostContact: instance => (instance === gone ? evidenceOf('w2/process-gone') : null),
            deployedTenants: [TENANT],
            toolProcess: 'next' as const,
          }),
    })
    worlds.push(w)
    loops.choose('worker')
    const heard = { count: 0 }
    w.extensions.always(async () =>
      succeed({
        implementation: WITNESS_VERSION,
        invoke: async () => {
          heard.count += 1
          await observed
          return { kind: 'output' as const, value: { kind: 'observed' } }
        },
      }),
    )
    return { w, heard }
  }

  it('an end written before the drive was lost is observed by the next process: no attachment is made and the Run stays completed', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'loop-terminal-')))
    roots.push(root)
    const first = await witnessed(root, never())
    await first.w.createSession('loop-terminal')
    await first.w.accept('in-1', 'what does the readme say')
    await first.w.until(() => first.w.endedRuns().length === 1 && first.heard.count === 1, 30_000)
    expect(await first.w.lastOutcome()).toBe('completed')
    // Ended and not settled: a read of the record answers it, with the end, and not that it is over.
    const owed = { ...first.w.agentAccess, execution: await first.w.execution() }
    const kept = await loopJournal(first.w).loadLoop(owed)
    expect('ok' in kept ? kept.ok.state.kind : kept.failure.kind).toBe('ended')

    const second = { heard: { count: 0 } }
    const { next, execution, attached } = await nextAfter(worlds, first.w, async gone => {
      const opened = await witnessed(root, Promise.resolve(), gone)
      second.heard = opened.heard
      return opened.w
    })
    const { settled } = await recordUntilSettled(next, execution, 15_000)
    expect(settled).toBe(true)
    expect(second.heard.count).toBe(1)
    expect(attached.count).toBe(0)
    expect(await next.lastOutcome()).toBe('completed')
  }, 90_000)
})
