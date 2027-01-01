import assert from 'node:assert/strict'
import { describe, expect, it } from 'vitest'
import { workspaceVisitsNow } from '../src/index.ts'
import type { ConsumptionId, HistoryEntry, WorkSnapshot } from '../src/index.ts'
import { applyWorkspaceVisit } from '../src/workspace-visit.ts'
import AT_REVISION_1 from './fixtures/visits-at-revision-1.json' with { type: 'json' }
import { reduce } from '../src/reduce.ts'
import { encodeEntry, type SessionEntry } from '../src/entries.ts'
import type { SessionHistoryReads } from '../src/history-values.ts'
import {
  assistantMessage,
  creation,
  evidence,
  inputId,
  operationId,
  succeeded,
  testingWorkspace,
  TESTING_SOURCES,
} from '../src/testing.ts'
import { scene } from './scene.ts'

type Visit = NonNullable<WorkSnapshot['workspaceVisits']>[number]
type Call = Readonly<{ id: ConsumptionId; producer: { kind: 'tool'; call: string } }>
const A = 'wsp_c0nf0rmance000000000000000'
const B = 'wsp_00000000000000000000000002'
const visit = (batch: string | undefined, directory: string): Visit => ({
  workspace: A,
  instance: 'a',
  generation: '0',
  directories: [directory],
  ...(batch === undefined ? {} : { batch }),
})
const execution = (call: Call, ...directoryVisits: readonly Visit[]): SessionEntry => ({
  kind: 'call.execution-fact',
  delivered: call.id,
  fact: { kind: 'execution', producer: call.producer, source: evidence('visit'), directoryVisits },
})
const touching = (call: Call, instance: string, path: string): SessionEntry => ({
  kind: 'call.execution-fact',
  delivered: call.id,
  fact: {
    kind: 'execution',
    producer: call.producer,
    source: evidence('touch'),
    fileTouches: [
      {
        workspace: A,
        instance,
        files: [{ kind: 'seen', atMs: path.length, path, version: 'v1', stamp: null }],
      },
    ],
  },
})
const backgrounded = (call: Call, ordinal: number): SessionEntry => ({
  kind: 'call.backgrounded',
  consumption: call.id,
  producer: call.producer,
  ordinal,
  label: { intent: null, tool: 'Shell', command: 'execute', preview: 'background' },
  source: 'launched',
})
const reply = (): SessionEntry => ({
  kind: 'message.assistant',
  message: assistantMessage('reply'),
  source: evidence('reply'),
  admission: null,
  consumption: null,
  participation: null,
})

async function continuationScene(
  initial = creation({
    workspace: testingWorkspace(A),
    workspaceAttachment: { instance: 'a', basis: 'verified' },
  }),
) {
  const s = scene()
  await s.create(initial)
  await s.accept('first')
  await s.start()
  const started = await s.active()
  succeeded(
    await s.commit({
      kind: 'receive',
      input: {
        ...s.base,
        operation: operationId('handover-first'),
        fact: {
          kind: 'input-handover',
          execution: started.run.execution.execution,
          input: inputId('first'),
          result: { kind: 'accepted', receipt: evidence('accepted-first') },
        },
      },
    }),
    'handover',
  )
  async function bind(name: string): Promise<Call> {
    const producer = { kind: 'tool' as const, call: name }
    const receipt = succeeded(
      await s.commit({
        kind: 'bindExternalCall',
        input: {
          ...s.base,
          operation: operationId('bind-' + name),
          expected: (await s.read()).revision,
          binding: {
            producer,
            action: 'action',
            initiatingAttempt: null,
            request: evidence('request'),
            consumer: { owner: 'test', work: 'work', position: name, purpose: 'action' },
          },
          qualification: evidence('qualified'),
        },
      }),
      'bind',
    )
    return { id: receipt.consumption, producer }
  }
  const foreground = await bind('foreground')
  const background = await bind('background')
  let snapshot = await s.read()
  let rows = s.port.controls.entriesOf(s.access.tenant, s.access.session)
  let sequence = 0
  function replay(...entries: SessionEntry[]) {
    const revision = String(BigInt(snapshot.revision) + 1n) as WorkSnapshot['revision']
    const source = evidence('replay-' + sequence)
    let reads: SessionHistoryReads | undefined
    const taken = entries.find(entry => entry.kind === 'run.batch-taken')
    if (taken?.kind === 'run.batch-taken') {
      assert.ok(snapshot.run.kind === 'active')
      const original = s.history.read(snapshot, rows, {
        kind: 'selected',
        inputs: [inputId('first')],
      }).reads.admissions[0]?.records[0]
      assert.ok(original)
      s.history.admit(s.base, inputId('background-input'), {
        ...original,
        ordinal: '0',
        operation: 'background-handover',
        accepted: evidence('accepted'),
      })
      s.history.observe({
        ...s.base,
        run: snapshot.run.run,
        execution: snapshot.run.execution.execution,
        revision: '2',
        sequence: '1',
        source,
        consequences: [{ kind: 'input-taken', batch: taken.batch }],
      })
      const prepared = s.history.read(snapshot, rows, {
        kind: 'selected',
        inputs: [inputId('background-input')],
      })
      snapshot = { ...snapshot, historyIndex: prepared.index }
      reads = prepared.reads
    }
    const entriesToCommit = entries.map((entry, index) => ({
      ...encodeEntry(entry, { owner: 'session', via: 'direct', source }),
      revision,
      id: `continuation-${sequence}-${index}` as HistoryEntry['id'],
    }))
    const result = reduce(snapshot, { revision, entries: entriesToCommit }, reads)
    assert.equal(result.kind, 'reduced', JSON.stringify(result))
    snapshot = result.snapshot
    rows = [...rows, ...entriesToCommit]
    sequence++
  }
  function settleBackground(...visits: readonly Visit[]) {
    assert.ok(snapshot.run.kind === 'active')
    replay(
      backgrounded(background, 1),
      execution(
        background,
        ...(visits.length === 0 ? [visit(undefined, '/a/background')] : visits),
      ),
      {
        kind: 'call.background-settled',
        consumption: background.id,
        result: 'result',
        disposition: { kind: 'input', input: inputId('background-input') },
      },
      {
        kind: 'intake.routed',
        input: inputId('background-input'),
        destination: 'current-run',
        run: snapshot.run.run,
        origin: evidence('background-input'),
        source: {
          name: TESTING_SOURCES.outcome,
          label: 'Background outcome',
          role: 'system_reminder',
          wakes: false,
          entry: 'trusted',
          countsTowardCapacity: false,
        },
      },
    )
  }
  return { foreground, background, replay, settleBackground, read: () => snapshot }
}

it('keeps an unanswered background visit across a new foreground batch, then retires it after its reply', async () => {
  const s = await continuationScene()
  s.replay(execution(s.foreground, visit('first', '/a/docs')))
  s.settleBackground()
  s.replay(reply()) // The earlier request cannot answer an input that is still pending.
  s.replay(execution(s.foreground, visit('next', '/a/pay')))
  expect(s.read().workspaceVisits?.map(each => each.directories)).toEqual([['/a/pay']])
  expect(s.read().workspaceBackgroundVisits).toMatchObject([
    {
      consumption: s.background.id,
      input: 'background-input',
      visit: { directories: ['/a/background'] },
    },
  ])
  expect(s.read().pending).toContain('background-input')
  expect(s.read().quietInputs).toContain('background-input')
  const current = s.read().run
  assert.ok(current.kind === 'active')
  s.replay({
    kind: 'message.delivered',
    input: inputId('background-input'),
    message: {
      id: 'msg_abcdefghijklmnopqrstuv',
      role: 'system_reminder',
      blocks: [],
    } as unknown as import('@omne-harness/message').Message,
    source: evidence('step'),
    admission: evidence('step'),
    consumption: null,
    participation: {
      execution: current.execution.execution,
      operation: 'agent-step',
      joint: 'delivered',
      written: '1',
      handover: evidence('step'),
    },
  })
  s.replay({
    kind: 'run.batch-taken',
    run: current.run,
    batch: {
      id: 'background-batch' as import('../src/identity.ts').BatchId,
      watermark: evidence('watermark'),
      ordered: [inputId('background-input')],
    },
  })
  expect(s.read().unanswered).toContain('background-input')
  expect(s.read().workspaceBackgroundVisits).toHaveLength(1)
  s.replay(reply())
  expect(s.read().workspaceBackgroundVisits).toEqual([])
  expect(s.read().workspaceVisits?.map(each => each.directories)).toEqual([['/a/pay']])
})

it('keeps the original A fact but does not adopt a late A visit as a B target', async () => {
  const s = await continuationScene()
  s.settleBackground()
  s.replay({
    kind: 'session.workspace-changed',
    workspace: testingWorkspace(B),
    workspaceAttachment: { instance: 'b', basis: 'verified' },
    attached: [],
    attachedBefore: [],
    by: { who: 'person', session: 'this' },
    duringRun: false,
    basis: evidence('select-B'),
  })
  s.replay(
    execution(s.foreground, {
      workspace: B,
      instance: 'b',
      generation: '1',
      batch: 'B-batch',
      directories: ['/b/pay'],
    }),
  )
  s.replay(execution(s.background, visit(undefined, '/a/late')))
  expect(s.read().workspaceVisits).toMatchObject([{ workspace: B, directories: ['/b/pay'] }])
  // Original A input custody survives, but the rejected late directory is never adopted.
  expect(s.read().workspaceBackgroundVisits).toMatchObject([
    { visit: { workspace: A, generation: '0', directories: ['/a/background'] } },
  ])
  expect(JSON.stringify(s.read().workspaceBackgroundVisits)).not.toContain('/a/late')
})

it('checks each part of the current binding before adopting a visit', async () => {
  const s = await continuationScene()
  const kept = visit('kept', '/a/pay')
  s.replay(backgrounded(s.background, 1), execution(s.foreground, kept))
  for (const other of [{ instance: 'b' }, { workspace: B }, { generation: '1' }]) {
    const foreign = { ...visit('new', '/foreign'), ...other }
    s.replay(execution(s.foreground, foreign))
    s.replay(execution(s.background, { ...visit(undefined, '/foreign'), ...other }))
    expect(s.read().workspaceVisits).toEqual([kept])
    expect(s.read().workspaceBackgroundVisits ?? []).toEqual([])
  }
})

it('retains call evidence without adopting directories when no workspace is selected', async () => {
  const s = await continuationScene(creation())
  s.replay(execution(s.foreground, visit('batch', '/outside')))
  expect(s.read().consumptions.find(call => call.id === s.foreground.id)?.delivered).toEqual(
    evidence('visit'),
  )
  expect(s.read().workspaceVisits).toBeUndefined()
  expect(s.read().workspaceBackgroundVisits ?? []).toEqual([])
})

it('updates only the background visit belonging to the returning call', async () => {
  const s = await continuationScene()
  const first = visit(undefined, '/a/first')
  const second = visit(undefined, '/a/second')
  const revised = visit(undefined, '/a/revised')
  s.replay(
    backgrounded(s.foreground, 1),
    backgrounded(s.background, 2),
    execution(s.foreground, first),
    execution(s.background, second),
  )
  s.replay(execution(s.foreground, revised))
  expect(s.read().workspaceBackgroundVisits).toEqual([
    { consumption: s.foreground.id, visit: revised },
    { consumption: s.background.id, visit: second },
  ])
})

it('knows the files a call touched from the moment it settles, in whichever workspace and however late', async () => {
  const s = await continuationScene()
  expect(s.read()).not.toHaveProperty('touchedFiles')
  s.replay(touching(s.foreground, 'a', 'src/cart.ts'))
  s.replay({
    kind: 'session.workspace-changed',
    workspace: testingWorkspace(B),
    workspaceAttachment: { instance: 'b', basis: 'verified' },
    attached: [{ workspace: B, instance: 'b', name: 'b', writable: true }],
    by: { who: 'person', session: 'this' },
    duringRun: false,
    basis: evidence('select-B'),
  })
  s.replay(touching(s.background, 'a', 'docs/late.md'))
  const seen = { kind: 'seen', workspace: A, instance: 'a', version: 'v1', stamp: null }
  expect(s.read().touchedFiles).toEqual([
    { ...seen, path: 'src/cart.ts', atMs: 11 },
    { ...seen, path: 'docs/late.md', atMs: 12 },
  ])
})

describe('several workspaces attached', () => {
  const at = (workspace: string, instance: string, ...directories: readonly string[]): Visit => ({
    workspace,
    instance,
    generation: '0',
    directories,
  })
  const attached = (...names: readonly ('a' | 'b')[]) =>
    names.map(name => ({ workspace: name === 'a' ? A : B, instance: name, name, writable: true }))
  const drb = (id: string) => ({ drb: id, basis: 'in-use@1' })
  const inDrb = () => continuationScene(creation({ drb: drb('d1'), attached: attached('a', 'b') }))
  const changes = (...names: readonly ('a' | 'b')[]): SessionEntry => ({
    kind: 'session.workspace-changed',
    workspace: null,
    workspaceAttachment: null,
    drb: drb('d1'),
    attached: attached(...names),
    by: { who: 'person', session: 'this' },
    duringRun: false,
    basis: evidence('select'),
  })
  const now = (s: Awaited<ReturnType<typeof inDrb>>) =>
    workspaceVisitsNow(s.read()).map(each => `${each.instance}: ${each.directories.join(' ')}`)

  it('keeps the latest foreground batch of each by itself, and what one call in the background entered in each', async () => {
    const s = await inDrb()
    const batch = (name: string, visit: Visit) => ({ ...visit, batch: name })
    s.replay(
      execution(s.foreground, batch('1', at(A, 'a', '/a/x')), batch('1', at(B, 'b', '/b/x'))),
    )
    expect(now(s)).toEqual(['a: /a/x', 'b: /b/x'])
    s.replay(execution(s.foreground, batch('2', at(B, 'b', '/b/y'))))
    expect(now(s)).toEqual(['a: /a/x', 'b: /b/y'])
    s.settleBackground(at(A, 'a', '/a/late'), at(B, 'b', '/b/late'))
    expect(now(s)).toEqual(['a: /a/x', 'b: /b/y', 'a: /a/late', 'b: /b/late'])
    expect(s.read().workspaceBackgroundVisits?.map(each => each.input)).toEqual([
      'background-input',
      'background-input',
    ])
  })

  it('lets go of the visits to one that was taken away, also once it is back, and keeps those to the other', async () => {
    const s = await inDrb()
    const both = [at(A, 'a', '/a/x'), at(B, 'b', '/b/x')].map(each => ({ ...each, batch: '1' }))
    s.replay(execution(s.foreground, ...both))
    s.replay(changes('a'))
    expect(now(s)).toEqual(['a: /a/x'])
    s.replay(changes('a', 'b'))
    expect(now(s)).toEqual(['a: /a/x'])
    s.replay(execution(s.background, { ...at(B, 'b', '/b/late'), batch: '1' }))
    expect(now(s)).toEqual(['a: /a/x'])
    s.replay(execution(s.background, { ...at(B, 'b', '/b/new'), generation: '2', batch: '2' }))
    expect(now(s)).toEqual(['a: /a/x', 'b: /b/new'])
  })

  it('keeps the visits to a workspace that goes from being selected by itself into a DRB', async () => {
    const s = await continuationScene()
    s.replay(execution(s.foreground, visit('1', '/a/x')))
    s.replay(changes('b', 'a'))
    expect(now(s)).toEqual(['a: /a/x'])
  })

  it('counts a call that worked in a workspace the log says is attached only afterwards', async () => {
    const s = await continuationScene(creation({ drb: drb('d1'), attached: attached('a') }))
    s.replay(execution(s.foreground, { ...at(B, 'b', '/b/x'), batch: '1' }))
    expect(now(s)).toEqual(['b: /b/x'])
    s.replay(changes('a', 'b'))
    expect(now(s)).toEqual(['b: /b/x'])
  })
})

describe('what was kept while a session could have one workspace', () => {
  const { fact, snapshotVisit } = AT_REVISION_1
  const whose = creation({
    workspace: testingWorkspace(fact.workspace),
    workspaceAttachment: { instance: fact.instance, basis: 'verified' },
  })
  const kept = (call: Call): SessionEntry => ({
    kind: 'call.execution-fact',
    delivered: call.id,
    fact: {
      kind: 'execution',
      producer: call.producer,
      source: evidence('visit'),
      directoryVisit: fact,
    },
  })

  it('is read from the log and from a state, and the next visit takes its place', async () => {
    const s = await continuationScene(whose)
    s.replay(kept(s.foreground))
    expect(workspaceVisitsNow(s.read())).toEqual([fact])
    const state = { creation: whose, workspaceVisit: snapshotVisit }
    expect(workspaceVisitsNow(state)).toEqual([snapshotVisit])
    applyWorkspaceVisit(state, s.foreground.id, { ...fact, batch: snapshotVisit.batch })
    expect(state).toEqual({ creation: whose, workspaceVisits: [fact] })
  })
})
