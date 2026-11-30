// @module-tag slow
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  AgentExecutionId,
  AgentLoopJournal,
  ConsumptionId,
  DecisionCardDraft,
  DecisionCards,
  LoopRecordEntry,
} from '@omne-harness/agent-contract'
import { scriptedLoops, type LoopScript } from '@omne-harness/agent-contract/testing'
import {
  agentDecisionCardsKey,
  agentExecutionRecoveryKey,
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
  type W2World,
} from './w2-world.ts'
import {
  answered,
  askingAdmission,
  loopJournal,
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

type Reply = Readonly<{ actions: readonly Readonly<{ id: string }>[] }>
const worker: LoopScript = async call => {
  await call('take')
  let reply = (await call('model')) as Reply
  while (reply.actions.length > 0) {
    await call('act', { ids: reply.actions.map(action => action.id) })
    reply = (await call('model')) as Reply
  }
  await call('tool', { name: 'read_file', arguments: { path: 'README.md' } })
  return call('finish', 'read')
}

// The loop compacts when model() says the request needs it, then asks again.
const compactingWorker: LoopScript = async call => {
  await call('take')
  let reply = (await call('model')) as Partial<Reply> & Readonly<{ blocked?: string }>
  for (;;) {
    if (reply.blocked === 'needs-compaction') await call('compact')
    else if ((reply.actions ?? []).length > 0)
      await call('act', { ids: (reply.actions ?? []).map(action => action.id) })
    else break
    reply = (await call('model')) as typeof reply
  }
  return call('finish', 'read')
}

const README = 'the readme says hello'
/** The Model answers by how many calls it took in all processes: a call asked twice gets the wrong answer. */
function readingModel(
  asked: { count: number },
  calls: readonly string[],
  long = false,
): ModelScript {
  return () => {
    asked.count += 1
    const said = long ? [replyText('long', 'memo '.repeat(1_200))] : []
    return asked.count === 1
      ? { parts: [...said, ...calls.map(call => toolCallBlock(call))], reason: 'tool-suggestions' }
      : { parts: [replyText('said', README)], reason: 'stop' }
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
}>

const RELEASE: DecisionCardDraft = {
  explanation: 'let it read?',
  options: [{ id: 'allow-once', label: 'Allow once' }],
  about: { position: 'before_action' },
}

async function openProcess(process: Process) {
  const { root, asked, lostContact, person, calls = ['call-read'], compacting } = process
  const loops = scriptedLoops<unknown>({
    worker: compacting === undefined ? worker : compactingWorker,
  })
  const w = await openW2World({
    model: readingModel(asked, calls, compacting !== undefined),
    ...(compacting === undefined
      ? {}
      : {
          compaction: compacting.service,
          earlier: 'session' as const,
          measure: (input: unknown) => Math.ceil(JSON.stringify(input).length / 4),
        }),
    tool: () => ({ content: [replyText('readme', README)] }),
    loops,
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

async function instanceOf(w: W2World, execution: AgentExecutionId) {
  const recovery = w.ctx.get(agentExecutionRecoveryKey)
  if (recovery === undefined) throw new Error('no execution recovery is assembled')
  const status = await recovery.status({ ...w.agentAccess, execution })
  const attachment = 'ok' in status ? status.ok.executionAttachment : null
  if (attachment === null) throw new Error('the execution has no attachment')
  return attachment.instance
}

async function straightRun(person?: Person, calls?: readonly string[], compaction = false) {
  const asked = { count: 0 }
  const compacting = compaction ? scriptedCompaction(() => 'summary') : undefined
  const w = await openProcess({
    asked,
    ...(person === undefined ? {} : { person }),
    ...(calls === undefined ? {} : { calls }),
    ...(compacting === undefined ? {} : { compacting }),
  })
  const commits = landedOn(w)
  await w.createSession('loop-crash')
  await w.runRound(1, 'what does the readme say', 30_000, 'settled')
  return {
    outcome: await w.lastOutcome(),
    entries: commits.flatMap(commit => commit.entries),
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
) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'loop-crash-')))
  roots.push(root)
  const asked = { count: 0 }
  const compacting = compaction ? scriptedCompaction(() => 'summary') : undefined
  const seated = {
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
    entries: [...before, ...after].flatMap(commit => commit.entries),
    commits: before.length + after.length,
    models: asked.count,
    tools: firstTools + next.tools.invoke.calls.length,
    presents: firstPresents + next.cards.present.calls.length,
    compactions: compacting?.requests.length ?? 0,
    settled,
  }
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
      expect({ freezeAfter, ...(await lostAfter(freezeAfter)) }).toEqual({
        freezeAfter,
        ...same,
        settled: true,
      })
  }, 900_000)
})

describe('C3: a loop execution whose actions wait on cards loses its live drive after any commit', () => {
  it('presents each card once in all and goes on from its record the same: the batch action and the program call', async () => {
    const person = (): Person => ({ presented: new Map(), reply: answered('allow-once') })
    const straight = await straightRun(person())
    expect(straight).toMatchObject({ outcome: 'completed', models: 2, tools: 2, presents: 2 })
    const { processed: _once, ...same } = straight
    for (let freezeAfter = 1; freezeAfter < straight.commits; freezeAfter += 1)
      expect({ freezeAfter, ...(await lostAfter(freezeAfter, person())) }).toEqual({
        freezeAfter,
        ...same,
        settled: true,
      })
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
      expect({ freezeAfter, ...(await lostAfter(freezeAfter, person(), calls)) }).toEqual({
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
      const lost = await lostAfter(freezeAfter, undefined, undefined, true)
      expect({ freezeAfter, ...lost, entries: comparable(lost.entries) }).toEqual({
        freezeAfter,
        ...same,
        entries: comparable(entries),
        settled: true,
      })
    }
  }, 900_000)
})
