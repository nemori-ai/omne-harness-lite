import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import {
  decodeActionId,
  decodeCompactionOperationId,
  decodeCompactionOutcome,
  decodeExecutionRevision,
  type CompactionInput,
  type CompactionOutcome,
  type Failure,
  type LoopCompaction,
  type LoopRecordRead,
  type LoopRecordView,
} from '@omne-harness/agent-contract'
import { judgeMessage, type CompactionMessage } from '@omne-harness/message'
import { fail, succeed } from '@omne-harness/operation-result'
import { canonical } from '../src/canonical.ts'
import { CompactSteps } from '../src/engine/compact-steps.ts'
import type { Commit, LoopDrive } from '../src/engine/drive.ts'
import {
  compactionAdoption,
  compactionInput,
  compactionInputRef,
} from './fixtures/compaction-input.ts'
import { evidence, execution, ok, operation } from './journal-support.ts'
import { alice } from './loop-support.ts'

const sha = (text: string) => createHash('sha256').update(text).digest('hex')

function admitted(canHandoff: boolean): CompactionInput {
  const base = compactionInput()
  return { ...base, history: { ...base.history, canHandoff } }
}

const HANDOFF: CompactionOutcome = {
  kind: 'handoff-advised',
  baton: {
    text: 'baton text',
    archive: 'ses_origin',
    diagnostic: 'pressure',
  },
  diagnostic: 'pressure',
}
const FAILED: CompactionOutcome = { kind: 'failed', reason: 'invalid-output', diagnostic: 'bad' }
const FLOOR: CompactionOutcome = {
  kind: 'cannot-fit',
  reason: 'protected-floor',
  diagnostic: 'floor',
}
const CANCELLED: CompactionOutcome = {
  kind: 'cancelled',
  operation: ok(decodeCompactionOperationId('cancel-1')),
}

function completed(): CompactionOutcome {
  const base = compactionInput()
  const judged = judgeMessage({
    id: base.outputMessageId,
    role: 'compaction',
    blocks: [
      {
        kind: 'text',
        id: 'summary',
        visibility: { toHuman: true, toModel: true },
        text: 'summary',
      },
    ],
    covers: { from: base.history.origin, to: base.history.upper },
    retained: [],
    derivation: evidence('derivation'),
  })
  if ('rejected' in judged) throw new Error('invalid compaction message fixture')
  return { kind: 'completed', message: judged.ok as CompactionMessage }
}

function decoded(outcome: CompactionOutcome): CompactionOutcome {
  const parsed = decodeCompactionOutcome(JSON.stringify(outcome))
  if ('failure' in parsed) throw new Error('invalid compaction outcome fixture')
  return parsed.ok
}

type Options = Readonly<{
  outcome?: CompactionOutcome
  calledFor?: 'budget' | 'requested'
  canHandoff?: boolean
  query?: 'committed' | 'unknown' | { failure: Failure }
  inspect?: 'terminal' | 'pending' | 'away'
  readFails?: boolean
  assess?: unknown
  joins?: boolean
}>

type Mutation = Readonly<{
  state: Readonly<{ task: unknown; consumer: unknown; consumption: unknown }>
}>

function fixture(options: Options = {}) {
  const frozen = admitted(options.canHandoff ?? true)
  const calledFor = options.calledFor ?? 'requested'
  const preparation = {
    kind: 'needs-compaction' as const,
    calledFor,
    id: ok(decodeActionId('prepare-1')),
    purpose: 'main' as const,
    position: {
      owner: '@omne-harness/agent',
      work: `${execution()}/step-0`,
      position: 'I3',
      purpose: 'main',
    },
    source: evidence('preparation'),
    state: null,
    schema: compactionAdoption,
    original: { input: evidence('original'), alterations: [], beforeModelCall: null },
    input: compactionInputRef(frozen),
  }
  const compaction = {
    call: 1,
    preparation,
    compact: 2,
    task: null,
    transition: null,
  } as unknown as LoopCompaction
  const view = { compactions: [compaction] } as unknown as LoopRecordView
  const read = {} as LoopRecordRead
  const outcome = decoded(options.outcome ?? HANDOFF)
  const result = {
    version: '1',
    evidence: evidence('result'),
    digest: `sha256:${sha(canonical(outcome))}`,
  }
  const receipt = {
    operation: operation('compaction-op'),
    execution: execution(),
    revision: ok(decodeExecutionRevision('2')),
    evidence: evidence('receipt'),
    state: 'applied' as const,
  }
  const said: unknown[] = []
  const commits: { call: number; phase: string; change: Commit }[] = []
  const refused: Failure[] = []
  const calls: string[] = []
  let reads = 0
  let taken = false
  const told: (() => void)[] = []
  const wakes: Promise<void>[] = []
  let entry: unknown = null
  let material: unknown = null
  const readInputs: unknown[] = []
  const deps = {
    compactionInputs: {
      read: async (input: unknown) => {
        reads += 1
        readInputs.push(input)
        calls.push(`read-${reads}`)
        if (options.readFails === true)
          return fail({ kind: 'invalid', field: 'input', reason: 'gone' })
        return succeed(frozen)
      },
    },
    received: {
      commit: async (mutation: Mutation) => {
        calls.push('commit')
        taken = true
        return deps.received.query(mutation)
      },
      query: async (mutation: Mutation): Promise<unknown> => {
        calls.push('query')
        if (options.query === 'unknown' && !taken) return succeed({ kind: 'unknown' })
        if (typeof options.query === 'object') return fail(options.query.failure)
        const task = mutation.state.task
        entry = {
          kind: 'received',
          delivery: { producer: 'compaction', key: { kind: 'result', task, result } },
          consumer: mutation.state.consumer,
          consumption: mutation.state.consumption,
          material: evidence('material'),
        }
        material = {
          kind: 'compaction',
          result: {
            producer: { kind: 'compaction', task },
            version: result.version,
            delivery: null,
            source: result.evidence,
          },
          outcome,
        }
        return succeed({
          kind: 'committed',
          value: { receipt, saved: evidence('saved'), entry },
        })
      },
    },
    materials: {
      read: async () => {
        calls.push('material')
        return succeed(material)
      },
    },
    journal: {
      recordResult: async () => {
        calls.push('record')
        return succeed(receipt)
      },
      query: async () => succeed({ kind: 'committed', receipt }),
    },
    compaction: {
      settled: () => new Promise<void>(resolve => told.push(resolve)),
      inspect: async (call: { ref: unknown }) => {
        calls.push('inspect')
        if (options.inspect === 'away')
          return fail({ kind: 'unavailable', dependency: 'compaction', diagnostic: 'down' })
        if (options.inspect === 'pending')
          return succeed({
            kind: 'found',
            state: {
              ref: call.ref,
              revision: '2',
              physical: 'pending',
              phase: 'pending',
              knowledge: 'accepted',
            },
          })
        return succeed({
          kind: 'found',
          state: {
            ref: call.ref,
            revision: '2',
            physical: 'settled',
            phase: 'terminal',
            result,
            outcome,
            custody: 'provider',
          },
        })
      },
      admit: async () => {
        throw new Error('unexpected admit')
      },
      acknowledge: async (call: { ref: unknown; result: unknown }) => {
        calls.push('ack')
        return succeed({ ref: call.ref, result: call.result, receipt: evidence('ack') })
      },
      cancel: async (call: { ref: unknown }) => {
        calls.push('cancel')
        return succeed({ ref: call.ref, result, receipt: evidence('cancel') })
      },
    },
    requests: {
      assessCompaction: async () => {
        calls.push('assess')
        return (
          options.assess ?? fail({ kind: 'unavailable', owner: 'requests', diagnostic: 'down' })
        )
      },
    },
  }
  const host = {
    access: alice,
    authority: {},
    execution: execution(),
    compactionProvider: { authority: 'test-compaction', adoption: compactionAdoption },
    at: () => ({ ...alice, execution: execution() }),
    deps,
    writes: { joins: () => options.joins ?? false },
    wakesOn: (wake: Promise<void>) => void wakes.push(wake),
    messages: {
      say: async (_read: unknown, _at: unknown, message: unknown) => {
        calls.push('say')
        said.push(message)
        return 'progress' as const
      },
    },
    unless: (failure: Failure) => {
      refused.push(failure)
      return 'idle' as const
    },
    commit: async (_read: unknown, call: number, phase: string, change: Commit) => {
      commits.push({ call, phase, change })
      return 'progress' as const
    },
  }
  const steps = new CompactSteps(host as unknown as LoopDrive<string, never>)
  return {
    steps,
    view,
    read,
    commits,
    refused,
    calls,
    readInputs,
    told,
    wakes,
    said,
    reference: preparation.input,
    frozen,
  }
}

describe('a compaction call that settles', () => {
  it('ends the run handed off when the provider advises it and the frozen history admits it', async () => {
    const f = fixture({ outcome: HANDOFF, calledFor: 'requested' })
    expect(await f.steps.settle(f.read, f.view, 2)).toBe('progress')
    expect(f.commits).toHaveLength(1)
    expect(f.commits[0]?.phase).toBe('handed-off')
    expect(f.commits[0]?.change.caller).toMatchObject({
      kind: 'processed',
      compaction: {
        ending: 'handoff-advised',
        calledFor: 'requested',
        reason: 'pressure',
        baton: HANDOFF.kind === 'handoff-advised' ? HANDOFF.baton : null,
      },
    })
    expect(f.commits[0]?.change.append).toEqual([
      {
        kind: 'fed',
        call: 2,
        answer: {
          kind: 'handed-off',
          consumption: expect.any(String),
          diagnostic: 'pressure',
        },
      },
    ])
    // Only a handoff looks at the history again; the task itself is named without it.
    expect(f.readInputs).toEqual([
      expect.objectContaining({
        principal: alice.principal,
        tenant: alice.tenant,
        reference: f.reference,
      }),
    ])
  })

  it('fails the compaction when the frozen history does not admit the handoff it advised', async () => {
    const f = fixture({ outcome: HANDOFF, canHandoff: false, calledFor: 'budget' })
    expect(await f.steps.settle(f.read, f.view, 2)).toBe('progress')
    expect(f.commits).toHaveLength(1)
    expect(f.commits[0]?.phase).toBe('failed')
    expect(f.commits[0]?.change.caller).toMatchObject({
      kind: 'processed',
      compaction: {
        ending: 'failed',
        calledFor: 'budget',
        reason: 'the compaction advised a handoff its frozen input does not admit',
      },
    })
    expect(f.commits[0]?.change.append).toEqual([
      expect.objectContaining({
        kind: 'fed',
        answer: expect.objectContaining({
          kind: 'failed',
          cause: { kind: 'compaction-failed', reason: 'invalid-output' },
        }),
      }),
    ])
  })

  it('refuses the compaction when its frozen input cannot be read again for the handoff', async () => {
    const f = fixture({ outcome: HANDOFF, readFails: true })
    expect(await f.steps.settle(f.read, f.view, 2)).toBe('idle')
    expect(f.refused).toEqual([{ kind: 'invalid', field: 'input', reason: 'gone' }])
    expect(f.commits).toHaveLength(0)
  })

  it('stays idle while the compaction task is still pending', async () => {
    const f = fixture({ query: 'unknown', inspect: 'pending' })
    expect(await f.steps.settle(f.read, f.view, 2)).toBe('idle')
    expect(f.commits).toHaveLength(0)
    expect(f.calls).toContain('inspect')
  })

  it('asks once to be told when a pending task ends, and again only after it was told', async () => {
    const f = fixture({ query: 'unknown', inspect: 'pending' })
    await f.steps.settle(f.read, f.view, 2)
    await f.steps.settle(f.read, f.view, 2)
    expect(f.told).toHaveLength(1)
    f.told[0]!()
    await Promise.all(f.wakes)
    await f.steps.settle(f.read, f.view, 2)
    expect(f.told).toHaveLength(2)
  })

  it('tells a quiet wait whether the service still works on the task it waits for', async () => {
    const pending = fixture({ query: 'unknown', inspect: 'pending' })
    expect(await pending.steps.holds()).toBeNull()
    await pending.steps.settle(pending.read, pending.view, 2)
    expect(await pending.steps.holds()).toBe(true)
    const done = fixture({ query: 'unknown' })
    await done.steps.settle(done.read, done.view, 2)
    expect(await done.steps.holds()).toBeNull()
  })

  it('goes on from the record as it stands once it has taken a result over, before it judges it', async () => {
    const f = fixture({ outcome: completed(), query: 'unknown' })
    expect(await f.steps.settle(f.read, f.view, 2)).toBe('progress')
    expect(f.calls).toContain('commit')
    expect(f.calls).not.toContain('assess')
    expect(await f.steps.settle(f.read, f.view, 2)).toBe('idle')
    expect(f.calls.filter(call => call === 'assess')).toHaveLength(1)
  })

  it('keeps retrying when a budget compaction provider is away', async () => {
    const f = fixture({ query: 'unknown', inspect: 'away', calledFor: 'budget' })
    expect(await f.steps.settle(f.read, f.view, 2)).toBe('idle')
    expect(f.refused).toEqual([{ kind: 'unavailable', owner: 'compaction', diagnostic: 'down' }])
  })

  it('cancels the task and goes on when a requested compaction provider is away', async () => {
    const f = fixture({ query: 'unknown', inspect: 'away', calledFor: 'requested' })
    expect(await f.steps.settle(f.read, f.view, 2)).toBe('idle')
    expect(f.calls).toContain('cancel')
    expect(f.refused).toEqual([])
  })

  it('goes on writing a transition that was judged before, without the service and without judging it again', async () => {
    const f = fixture({ outcome: completed(), joins: true })
    const { task } = f.steps['state'](f.view.compactions[0]!)
    const outcome = completed()
    const message = outcome.kind === 'completed' ? outcome.message : null
    const source = {
      kind: 'context-transition',
      transition: { task, message, result: {}, consumption: 'c' },
    }
    const read = { handoff: { source } } as unknown as LoopRecordRead
    expect(await f.steps.settle(read, f.view, 2)).toBe('progress')
    expect(f.calls).toEqual(['say'])
    expect(f.said).toEqual([message])
  })

  it('hands a failure to check received custody to the drive', async () => {
    const f = fixture({ query: { failure: { kind: 'denied', action: 'read' } } })
    expect(await f.steps.settle(f.read, f.view, 2)).toBe('idle')
    expect(f.refused).toEqual([{ kind: 'denied', action: 'read' }])
  })

  it('notes a failed compaction that was requested and keeps the request going', async () => {
    const f = fixture({ outcome: FAILED, calledFor: 'requested' })
    expect(await f.steps.settle(f.read, f.view, 2)).toBe('progress')
    expect(f.commits).toHaveLength(1)
    expect(f.commits[0]?.phase).toBe('not-compacted')
    expect(f.commits[0]?.change.append).toEqual([
      {
        kind: 'fed',
        call: 2,
        answer: {
          kind: 'inline',
          value: {
            ok: false,
            ended: 'failed',
            calledFor: 'requested',
            text: 'the compaction failed: invalid-output: bad',
          },
        },
      },
    ])
  })

  it('fails the run when a budget compaction cannot fit its protected floor', async () => {
    const f = fixture({ outcome: FLOOR, calledFor: 'budget' })
    expect(await f.steps.settle(f.read, f.view, 2)).toBe('progress')
    expect(f.commits).toHaveLength(1)
    expect(f.commits[0]?.phase).toBe('failed')
    expect(f.commits[0]?.change.append).toEqual([
      expect.objectContaining({
        kind: 'fed',
        answer: expect.objectContaining({
          kind: 'failed',
          cause: { kind: 'cannot-fit', reason: 'protected-floor' },
        }),
      }),
    ])
  })

  it('fails the run for the spent handoffs where the budget needs the room, and goes on where it was only asked', async () => {
    const SPENT = { kind: 'cannot-fit', reason: 'handoffs-spent', diagnostic: 'spent' } as const
    const needed = fixture({ outcome: SPENT, calledFor: 'budget' })
    await needed.steps.settle(needed.read, needed.view, 2)
    expect(needed.commits[0]).toMatchObject({
      phase: 'failed',
      change: { append: [{ answer: { cause: { kind: 'cannot-fit', reason: 'handoffs-spent' } } }] },
    })
    const asked = fixture({ outcome: SPENT, calledFor: 'requested' })
    await asked.steps.settle(asked.read, asked.view, 2)
    expect(asked.commits[0]?.phase).toBe('not-compacted')
  })

  it('notes a cancelled requested compaction and goes on', async () => {
    const f = fixture({ outcome: CANCELLED, calledFor: 'requested' })
    expect(await f.steps.settle(f.read, f.view, 2)).toBe('progress')
    expect(f.commits[0]?.phase).toBe('not-compacted')
    expect(f.commits[0]?.change.caller).toMatchObject({
      kind: 'processed',
      compaction: { ending: 'failed', calledFor: 'requested' },
    })
    expect(f.commits[0]?.change.append).toEqual([
      expect.objectContaining({
        kind: 'fed',
        answer: expect.objectContaining({
          kind: 'inline',
          value: expect.objectContaining({ ok: false, ended: 'unavailable' }),
        }),
      }),
    ])
  })

  it('fails the run when the compacted message cannot fit after compaction', async () => {
    const f = fixture({
      outcome: completed(),
      calledFor: 'requested',
      assess: succeed({ kind: 'cannot-fit', diagnostic: 'over' }),
    })
    expect(await f.steps.settle(f.read, f.view, 2)).toBe('progress')
    expect(f.commits[0]?.phase).toBe('failed')
    expect(f.commits[0]?.change.caller).toMatchObject({
      kind: 'processed',
      compaction: { ending: 'cannot-fit', calledFor: 'requested' },
    })
  })

  it('hands an assessment failure to the drive', async () => {
    const f = fixture({
      outcome: completed(),
      assess: fail({ kind: 'unavailable', owner: 'requests', diagnostic: 'down' }),
    })
    expect(await f.steps.settle(f.read, f.view, 2)).toBe('idle')
    expect(f.refused).toEqual([{ kind: 'unavailable', owner: 'requests', diagnostic: 'down' }])
  })

  it('refuses adoption when the journal cannot join the context transition', async () => {
    const f = fixture({
      outcome: completed(),
      assess: succeed({ kind: 'accepted', value: {} as never }),
      joins: false,
    })
    expect(await f.steps.settle(f.read, f.view, 2)).toBe('idle')
    expect(f.refused).toEqual([
      {
        kind: 'invalid',
        field: 'compaction',
        reason: 'atomic context adoption is unavailable',
      },
    ])
  })
})

describe('a compaction whose hint never comes', () => {
  it('is quiet only while its task is under way, and is seen to have ended without the hint', async () => {
    const options: Parameters<typeof fixture>[0] = { query: 'unknown', inspect: 'pending' }
    const f = fixture(options)
    expect(await f.steps.holds()).toBeNull()
    expect(await f.steps.settle(f.read, f.view, 2)).toBe('idle')
    expect(await f.steps.holds()).toBe(true)
    Object.assign(options, { inspect: 'away' })
    expect(await f.steps.holds()).toBe(false)
    Object.assign(options, { inspect: undefined })
    expect(await f.steps.holds()).toBe(false)
    expect(f.told).toHaveLength(1)
  })
})
