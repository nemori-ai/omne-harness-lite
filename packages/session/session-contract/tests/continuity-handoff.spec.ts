import { describe, expect, it } from 'vitest'
import { decideCompactionEnd, deriveHandoffSessionId } from '../src/compaction-request.ts'
import { decideProducerFact } from '../src/decide-receive.ts'
import { decodeEntry, encodeEntry, type SessionEntry } from '../src/entries.ts'
import { judgeCompletion } from '../src/judgments.ts'
import { deriveSessionOperation } from '../src/operations.ts'
import { reduce } from '../src/reduce.ts'
import type { HandoffBaton, RoutedInput, WorkSnapshot } from '../src/values.ts'
import type { EntryId, InputId, RunId, SessionId, SessionRevision } from '../src/identity.ts'
import {
  evidence,
  ordinaryInput,
  operationId,
  succeeded,
} from '@omne-harness/session-contract/testing'
import { open, participation } from './scene.ts'

type Scene = Awaited<ReturnType<typeof open>>

const baton: HandoffBaton = {
  text: '[OMNE_CONTINUITY_BATON_V1]\n[OMNE_WZ_SPINE_V3]\nledger',
  archive: 'ses_origin',
  originChain: ['ses_root'],
  diagnostic: 'hot-state-saturation(D=0.244,k=14)',
}

const handoffEnded = (calledFor: 'budget' | 'requested' | 'before-rewrite' = 'budget') =>
  ({ ending: 'handoff-advised', calledFor, reason: 'sensor', baton }) as const

async function handOff(s: Scene, operation = 'handoff-1', ended = handoffEnded()) {
  const { run } = await s.active()
  return s.commit({
    kind: 'endCompaction',
    input: {
      ...s.base,
      operation: operationId(operation),
      participation: participation(run.execution.execution, 'processed'),
      ended,
      completion: evidence(`${operation}/completion`),
    },
  })
}

async function acceptInput(s: Scene, name: string, afterRun = false) {
  const value: RoutedInput = afterRun
    ? { ...ordinaryInput(name), afterRun: true }
    : ordinaryInput(name)
  return succeeded(
    await s.commit({
      kind: 'accept',
      input: { ...s.base, operation: operationId(`accept-${name}`), value },
    }),
    `accept ${name}`,
  )
}

const rows = (s: Scene) => s.port.controls.entriesOf(s.access.tenant, s.access.session)
const handedOffEntries = (s: Scene) =>
  rows(s).flatMap(row => {
    const decoded = decodeEntry(row)
    return 'ok' in decoded && decoded.ok.kind === 'session.handed-off' ? [decoded.ok] : []
  })
const handoffTasks = (snapshot: WorkSnapshot) =>
  snapshot.tasks.filter(task => task.kind === 'continuity-handoff')

describe('a compaction that advises a continuity handoff', () => {
  it('writes one handed-off entry and one task, naming the successor its operation derives', async () => {
    const s = await open()
    succeeded(await handOff(s), 'handoff')
    const [entry] = handedOffEntries(s)
    const successor = deriveHandoffSessionId(
      s.access.tenant,
      s.access.session,
      operationId('handoff-1'),
    )
    expect(successor).toMatch(/^[0-9a-f]{64}$/)
    const createOperation = deriveSessionOperation({
      kind: 'continuity-handoff',
      session: s.access.session,
      successor,
    })
    expect(entry).toEqual({
      kind: 'session.handed-off',
      successor,
      createOperation,
      baton,
      forwarded: [],
      carried: { title: 'input first' },
      calledFor: 'budget',
      reason: 'sensor',
    })
    const snapshot = await s.read()
    expect(handoffTasks(snapshot)).toEqual([
      expect.objectContaining({
        kind: 'continuity-handoff',
        successor,
        createOperation,
        baton,
        forwarded: [ordinaryInput('first').input],
        held: [ordinaryInput('first').input],
        carried: { title: 'input first' },
        state: 'pending',
      }),
    ])
    expect(snapshot.continuedBy).toBe(successor)
    expect(snapshot.handedOffRun).toBe(snapshot.run.kind === 'active' ? snapshot.run.run : null)
    expect(rows(s).map(row => row.kind)).not.toContain('session.compaction-ended')
  })

  it('captures the pending inputs nothing has taken, and leaves the ones held for after a run', async () => {
    const s = await open()
    await acceptInput(s, 'second')
    await acceptInput(s, 'later', true)
    await acceptInput(s, 'third')
    const before = await s.read()
    expect(before.pending).toEqual(
      expect.arrayContaining(['second', 'later', 'third'].map(name => ordinaryInput(name).input)),
    )
    succeeded(await handOff(s), 'handoff')
    const [entry] = handedOffEntries(s)
    expect(entry?.forwarded).toEqual([ordinaryInput('second').input, ordinaryInput('third').input])
    const after = await s.read()
    expect(after.pending).toEqual([ordinaryInput('first').input, ordinaryInput('later').input])
    const names = ['first', 'second', 'later', 'third']
    expect(handoffTasks(after)[0]).toMatchObject({
      forwarded: names.map(name => ordinaryInput(name).input),
      held: after.pending,
    })
  })

  it('lets the Run that handed off end complete although input came in after the handoff', async () => {
    const s = await open()
    const { run } = await s.active()
    await acceptInput(s, 'before-handoff')
    expect(judgeCompletion(await s.read(), run.execution.execution, 'complete')).toMatchObject({
      kind: 'blocked',
    })
    succeeded(await handOff(s), 'handoff')
    await acceptInput(s, 'after-handoff')
    const snapshot = await s.read()
    expect(snapshot.pending).toEqual([
      ordinaryInput('first').input,
      ordinaryInput('after-handoff').input,
    ])
    expect(judgeCompletion(snapshot, run.execution.execution, 'complete')).toEqual({
      kind: 'allowed',
    })
  })

  it('is recognised by the same operation, and keeps one task', async () => {
    const s = await open()
    const first = succeeded(await handOff(s), 'handoff')
    const again = succeeded(await handOff(s), 'handoff again')
    expect(again).toMatchObject({ operation: first.operation, revision: first.revision })
    expect(handedOffEntries(s)).toHaveLength(1)
    expect(handoffTasks(await s.read())).toHaveLength(1)
  })

  it('forwards only pending inputs that no run, handed or taken input already claims', async () => {
    const s = await open()
    const { run, snapshot } = await s.active()
    const command = {
      kind: 'endCompaction',
      input: {
        ...s.base,
        operation: operationId('handoff-claimed'),
        participation: participation(run.execution.execution, 'processed'),
        ended: handoffEnded(),
        completion: evidence('handoff-claimed/completion'),
      },
    } as const
    const handed = ordinaryInput('handed').input
    const taken = ordinaryInput('taken').input
    const free = ordinaryInput('free').input
    const decided = decideCompactionEnd(
      { ...snapshot, pending: [handed, taken, free], handed: [handed], taken: [taken] },
      command,
    )
    if (decided.kind !== 'entries') throw new Error('expected handed-off entries')
    const [first] = decided.entries
    if (first === undefined) throw new Error('expected one handed-off entry')
    const decoded = decodeEntry(first)
    if (!('ok' in decoded)) throw new Error('expected a readable handed-off entry')
    expect(decoded.ok).toMatchObject({ kind: 'session.handed-off', forwarded: [free] })
  })

  it('is refused in a child session or one that is not active', async () => {
    const s = await open()
    const { run, snapshot } = await s.active()
    const command = {
      kind: 'endCompaction',
      input: {
        ...s.base,
        operation: operationId('handoff-child'),
        participation: participation(run.execution.execution, 'processed'),
        ended: handoffEnded(),
        completion: evidence('handoff-child/completion'),
      },
    } as const
    const child = {
      ...snapshot,
      relation: { kind: 'child', parent: 'ses_parent' as SessionId, basis: evidence('b') },
    } as const
    expect(decideCompactionEnd(child, command)).toMatchObject({
      failure: {
        kind: 'invalid',
        field: 'ended',
        reason: 'this session does not hand its work on',
      },
    })
    const handoffRelation = {
      ...snapshot,
      relation: { kind: 'handoff', origin: 'ses_before' as SessionId, basis: evidence('b') },
    } as const
    expect(decideCompactionEnd(handoffRelation, command)).toMatchObject({ kind: 'entries' })
    expect(decideCompactionEnd({ ...snapshot, lifecycle: 'archived' }, command)).toMatchObject({
      failure: { kind: 'archived' },
    })
    const frozen = {
      ...snapshot,
      frozen: {
        cause: 'tool-shape-lost',
        capability: 'probe',
        evidence: evidence('f'),
        commit: evidence('c'),
      },
    } as const
    expect(decideCompactionEnd(frozen, command)).toMatchObject({
      failure: {
        kind: 'invalid',
        field: 'ended',
        reason: 'this session does not hand its work on',
      },
    })
    for (const lifecycle of ['dormant', 'initializing', 'frozen'] as const)
      expect(decideCompactionEnd({ ...snapshot, lifecycle }, command)).toMatchObject({
        failure: {
          kind: 'invalid',
          field: 'ended',
          reason: 'this session does not hand its work on',
        },
      })
  })

  it('settles its task by the fact of the same successor, and refuses any other', async () => {
    const s = await open()
    succeeded(await handOff(s), 'handoff')
    const { run, snapshot } = await s.active()
    const [task] = handoffTasks(snapshot)
    if (task?.kind !== 'continuity-handoff') throw new Error('expected a handoff task')
    succeeded(
      await s.commit({
        kind: 'finishRun',
        input: {
          ...s.base,
          operation: operationId('finish'),
          run: run.run,
          expected: run.revision,
          bounded: { kind: 'uninterpretable', evidence: evidence('uninterpretable') },
        },
      }),
      'finish',
    )
    const receive = (successor: SessionId, name: string) =>
      s.commit({
        kind: 'receive',
        input: {
          ...s.base,
          operation: operationId(name),
          fact: {
            kind: 'continuity-handoff',
            successor,
            createOperation: task.createOperation,
            source: evidence(`${name}/source`),
          },
        },
      })
    expect(await receive('ses_someone_else' as SessionId, 'wrong')).toMatchObject({
      failure: { kind: 'invalid', field: 'fact.successor', reason: 'no matching handoff task' },
    })
    succeeded(await receive(task.successor, 'settle'), 'settle')
    expect(handoffTasks(await s.read())).toEqual([])
  })
})

function applied(snapshot: WorkSnapshot, entry: SessionEntry): WorkSnapshot {
  const revision = String(BigInt(snapshot.revision) + 1n) as SessionRevision
  const origin = { owner: 'session', via: 'direct', source: evidence(`applied/${entry.kind}`) }
  const result = reduce(snapshot, {
    revision,
    entries: [{ ...encodeEntry(entry, origin), id: `applied-${revision}` as EntryId, revision }],
  })
  if (result.kind !== 'reduced') throw new Error(`not reduced: ${JSON.stringify(result)}`)
  return result.snapshot
}

const handedOver = (input: InputId, execution: string): SessionEntry => ({
  kind: 'intake.handed-over',
  input,
  execution,
  result: { kind: 'accepted', receipt: evidence(`handover/${input}`) },
})

const handedOffWith = (forwarded: readonly InputId[]): SessionEntry => ({
  kind: 'session.handed-off',
  successor: 'ses_next' as SessionId,
  createOperation: operationId('create-next'),
  baton,
  forwarded,
  calledFor: 'budget',
  reason: 'sensor',
})

const letGo = (input: InputId, execution: string): SessionEntry => ({
  kind: 'intake.handed-over',
  input,
  execution,
  result: {
    kind: 'rejected',
    reason: 'admission-rejected',
    rejection: evidence(`let-go/${input}`),
  },
})

const ended = (run: RunId): SessionEntry => ({
  kind: 'run.terminal',
  terminal: { run, outcome: 'completed', evidence: evidence('terminal/completed') },
  sequence: null,
  cause: null,
  disposition: null,
  bounded: null,
  end: null,
})

const settleCommand = (
  s: Scene,
  task: Extract<WorkSnapshot['tasks'][number], { kind: 'continuity-handoff' }>,
) =>
  ({
    kind: 'receive',
    input: {
      ...s.base,
      operation: operationId('settle-held'),
      fact: {
        kind: 'continuity-handoff',
        successor: task.successor,
        createOperation: task.createOperation,
        source: evidence('settle-held/source'),
      },
    },
  }) as const

/** A Run that holds inputs a person sent: a, b and c arrive in that order, and the Run was handed a and c. */
async function handedTwo() {
  const s = await open()
  for (const name of ['a', 'b', 'c']) await acceptInput(s, name)
  const [a, b, c] = ['a', 'b', 'c'].map(name => ordinaryInput(name).input) as [
    InputId,
    InputId,
    InputId,
  ]
  const { input: first } = ordinaryInput('first')
  const read = await s.read()
  if (read.run.kind !== 'active') throw new Error('expected an active Run')
  const { run, execution } = read.run
  const before: WorkSnapshot = { ...read, run: { ...read.run, advance: null } }
  const handed = applied(
    applied(before, handedOver(a, execution.execution)),
    handedOver(c, execution.execution),
  )
  return {
    s,
    run,
    execution,
    first,
    a,
    b,
    c,
    handed,
    handedOff: applied(handed, handedOffWith([b])),
  }
}

describe('the inputs handed to the Run that hands off', () => {
  it('stay with the Run until it ends, in the order they came, beside the ones forwarded now', async () => {
    const { first, a, b, c, handedOff } = await handedTwo()
    const [task] = handoffTasks(handedOff)
    expect(task).toMatchObject({ forwarded: [first, a, b, c], held: [first, a, c] })
    expect(handedOff.pending).toContain(a)
    expect(handedOff.pending).toContain(c)
    expect(handedOff.pending).not.toContain(b)
  })

  it('go with the handoff when the Run ends still holding them, and leave the origin', async () => {
    const { first, run, execution, a, b, c, handedOff } = await handedTwo()
    const after = applied(applied(handedOff, letGo(c, execution.execution)), ended(run))
    const [task] = handoffTasks(after)
    expect(task).toMatchObject({ forwarded: [first, a, b], held: [] })
    expect(after.pending).toEqual([])
    expect(after.quietInputs ?? []).not.toContain(a)
  })

  it('settle only after the Run that handed off has ended', async () => {
    const { s, run, handedOff } = await handedTwo()
    const [held] = handoffTasks(handedOff)
    if (held?.kind !== 'continuity-handoff') throw new Error('expected a handoff task')
    expect(decideProducerFact(handedOff, settleCommand(s, held))).toMatchObject({
      failure: {
        kind: 'invalid',
        field: 'fact.successor',
        reason: 'the Run that handed off has not ended',
      },
    })
    const after = applied(handedOff, ended(run))
    expect(decideProducerFact(after, settleCommand(s, held))).toMatchObject({ kind: 'entries' })
  })

  it('leave the lists of quiet and uncounted inputs with the origin they leave', async () => {
    const { run, a, b, c, handed, handedOff } = await handedTwo()
    const before = { ...handedOff, quietInputs: [a, c], uncountedInputs: [a, c] }
    const after = applied(before, ended(run))
    expect(after.quietInputs).toEqual([])
    expect(after.uncountedInputs).toEqual([])
    const marked = applied(
      { ...handed, quietInputs: [b], uncountedInputs: [b] },
      handedOffWith([b]),
    )
    expect(marked.quietInputs).toEqual([])
    expect(marked.uncountedInputs).toEqual([])
  })

  it('leave another task of the origin as it was when the Run ends', async () => {
    const { run, handedOff } = await handedTwo()
    const other = {
      kind: 'scope-release',
      archive: operationId('archive-1'),
      scope: 'scope-1',
      state: 'pending',
      last: [],
    } as const
    const after = applied({ ...handedOff, tasks: [...handedOff.tasks, other] }, ended(run))
    expect(after.tasks).toContainEqual(other)
  })

  it('refuse a handoff entry that forwards an input that is not pending', async () => {
    const { handed } = await handedTwo()
    const origin = { owner: 'session', via: 'direct', source: evidence('forged') }
    const revision = String(BigInt(handed.revision) + 1n) as SessionRevision
    const entry = handedOffWith([ordinaryInput('never-sent').input])
    const result = reduce(handed, {
      revision,
      entries: [{ ...encodeEntry(entry, origin), id: 'forged-1' as EntryId, revision }],
    })
    expect(result).toMatchObject({
      kind: 'quarantined',
      diagnostic: expect.stringContaining('a forwarded input is not pending'),
    })
  })

  it('settle only after the Run ended also when it held none of the pending inputs', async () => {
    const s = await open()
    const read = await s.read()
    if (read.run.kind !== 'active') throw new Error('expected an active Run')
    const { run } = read.run
    const taken = { ...read, run: { ...read.run, advance: null }, pending: [] } as WorkSnapshot
    const handedOff = applied(taken, handedOffWith([]))
    const [task] = handoffTasks(handedOff)
    if (task?.kind !== 'continuity-handoff') throw new Error('expected a handoff task')
    expect(task).toMatchObject({ forwarded: [], held: [] })
    expect(decideProducerFact(handedOff, settleCommand(s, task))).toHaveProperty('failure')
    expect(
      decideProducerFact(applied(handedOff, ended(run)), settleCommand(s, task)),
    ).toMatchObject({ kind: 'entries' })
  })

  it('refuse a second handoff of the same session', async () => {
    const { handedOff } = await handedTwo()
    const origin = { owner: 'session', via: 'direct', source: evidence('twice') }
    const revision = String(BigInt(handedOff.revision) + 1n) as SessionRevision
    const entry = encodeEntry(handedOffWith([]), origin)
    expect(
      reduce(handedOff, { revision, entries: [{ ...entry, id: 'twice-1' as EntryId, revision }] }),
    ).toMatchObject({
      kind: 'quarantined',
      diagnostic: expect.stringContaining('a second handoff'),
    })
  })
})

function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
}

describe('continuity handoff under random input sequences', () => {
  it('never drops a pending input, derives one successor per operation and never hands off a child', async () => {
    const seen = new Set<string>()
    for (let seed = 1; seen.size < 210; seed += 1) {
      const next = random(seed)
      const child = next() < 0.15
      const before = Array.from({ length: Math.floor(next() * 5) }, (_, at) => ({
        name: `in-${seed}-${at}`,
        after: next() < 0.3,
      }))
      const later = Math.floor(next() * 3)
      const replay = next() < 0.4
      const calledFor = (['budget', 'requested', 'before-rewrite'] as const)[Math.floor(next() * 3)]
      seen.add(
        JSON.stringify([child, before.map(item => item.after), later, replay, calledFor]) +
          `#${seed % 7}`,
      )
      const s = await open()
      for (const item of before) await acceptInput(s, item.name, item.after)
      const operation = `handoff-${seed}`
      if (child) {
        const { run, snapshot } = await s.active()
        const decided = decideCompactionEnd(
          {
            ...snapshot,
            relation: { kind: 'child', parent: 'ses_p' as SessionId, basis: evidence('b') },
          },
          {
            kind: 'endCompaction',
            input: {
              ...s.base,
              operation: operationId(operation),
              participation: participation(run.execution.execution, 'processed'),
              ended: handoffEnded(calledFor),
              completion: evidence(`${operation}/completion`),
            },
          },
        )
        expect(decided).toMatchObject({ failure: { kind: 'invalid', field: 'ended' } })
        continue
      }
      succeeded(await handOff(s, operation, handoffEnded(calledFor)), operation)
      if (replay) succeeded(await handOff(s, operation, handoffEnded(calledFor)), 'replay')
      for (let at = 0; at < later; at += 1) await acceptInput(s, `late-${seed}-${at}`)
      const entries = handedOffEntries(s)
      expect(entries).toHaveLength(1)
      const [entry] = entries
      const forwarded = before
        .filter(item => !item.after)
        .map(item => ordinaryInput(item.name).input)
      const held = before.filter(item => item.after).map(item => ordinaryInput(item.name).input)
      const lateInputs = Array.from(
        { length: later },
        (_, at) => ordinaryInput(`late-${seed}-${at}`).input,
      )
      expect(entry?.forwarded).toEqual(forwarded)
      const snapshot = await s.read()
      expect([...snapshot.pending].sort()).toEqual(
        [ordinaryInput('first').input, ...held, ...lateInputs].sort(),
      )
      const union = new Set([...(entry?.forwarded ?? []), ...snapshot.pending])
      for (const item of before) expect(union.has(ordinaryInput(item.name).input)).toBe(true)
      expect(entry?.successor).toBe(
        deriveHandoffSessionId(s.access.tenant, s.access.session, operationId(operation)),
      )
      expect(handoffTasks(snapshot)).toHaveLength(1)
    }
    console.info(`continuity handoff property: distinct=${seen.size}`)
    expect(seen.size).toBeGreaterThanOrEqual(200)
  }, 60_000)
})
