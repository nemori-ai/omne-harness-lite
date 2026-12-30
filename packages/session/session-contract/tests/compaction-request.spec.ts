import { describe, expect, it } from 'vitest'
import {
  compactionAfterTerminal,
  compactionRequestInput,
  judgeCompactionRequest,
  type CompactionRequestQuestion,
} from '../src/compaction-request.ts'
import { decodeEntry } from '../src/entries.ts'
import { compactionInputId } from '../src/compaction-input.ts'
import { judgeRunStart } from '../src/judgments.ts'
import type { CompactionEnded } from '../src/values.ts'
import { evidence, operationId, succeeded } from '@omne-harness/session-contract/testing'
import { expectedRevision } from '../src/judgments.ts'
import { open, participation, scene } from './scene.ts'

type Scene = Awaited<ReturnType<typeof open>>

const asked = (over: Partial<CompactionRequestQuestion> = {}): CompactionRequestQuestion => ({
  eligible: true,
  replayed: false,
  standing: 'open',
  pending: false,
  run: 'none',
  ...over,
})
const accepted = (starts: string) => ({ kind: 'accepted', starts })

// Table C-1 of the design: what `/compact` is answered, by what the session is doing.
describe('a compaction request, where the session takes it in', () => {
  it('row 1: with no run and no request held it is accepted, and a run that only compacts is started', () => {
    expect(judgeCompactionRequest(asked())).toEqual(accepted('compact-only-run'))
  })

  it('row 2: while a run goes on it is accepted and kept, to compact before the next model request', () => {
    expect(judgeCompactionRequest(asked({ run: 'running' }))).toEqual(
      accepted('before-next-request'),
    )
  })

  it('row 3: a run that ended without another model request leaves the request held, and owes it a run that only compacts', () => {
    expect(compactionAfterTerminal({ pending: true, standing: 'open' })).toBe('compact-only-run')
    expect(compactionAfterTerminal({ pending: false, standing: 'open' })).toBe('nothing')
    for (const standing of ['archived', 'frozen'] as const)
      expect(compactionAfterTerminal({ pending: true, standing })).toBe('nothing')
  })

  it('row 4: while a run is being cancelled or wound up it is accepted and kept until that run ends', () => {
    expect(judgeCompactionRequest(asked({ run: 'ending' }))).toEqual(accepted('after-this-run'))
  })

  it('row 5: with a request held or a compaction under way it recognises that one and keeps no second', () => {
    for (const run of ['none', 'running', 'ending'] as const)
      expect(judgeCompactionRequest(asked({ pending: true, run }))).toEqual({ kind: 'already' })
  })

  it('row 6: the same request replayed is answered by its first receipt, whatever the session does now', () => {
    const now: Partial<CompactionRequestQuestion>[] = [
      {},
      { pending: true },
      { run: 'running' },
      { standing: 'archived' },
    ]
    for (const each of now)
      expect(judgeCompactionRequest(asked({ replayed: true, ...each }))).toEqual({
        kind: 'recalled',
      })
  })

  it('row 7: an archived or frozen session refuses it as it refuses a reload in that standing', () => {
    for (const standing of ['archived', 'frozen'] as const)
      for (const pending of [false, true])
        expect(judgeCompactionRequest(asked({ standing, pending }))).toEqual({
          kind: 'refused',
          as: 'reload-in-this-standing',
        })
  })

  it('row 8: one who may not continue the session is answered as if it were not there, before anything else is told', () => {
    const anything: Partial<CompactionRequestQuestion>[] = [
      {},
      { replayed: true },
      { standing: 'archived' },
      { pending: true },
      { run: 'running' },
    ]
    for (const each of anything)
      expect(judgeCompactionRequest(asked({ eligible: false, ...each }))).toEqual({
        kind: 'refused',
        as: 'absent',
      })
  })

  it('row 9: an agent that asks in its run asks as its session, and is answered as the second row', () => {
    expect(judgeCompactionRequest(asked({ run: 'running', eligible: true }))).toEqual(
      accepted('before-next-request'),
    )
  })

  it('answers no request as a command it does not know', () => {
    const everything = [true, false].flatMap(eligible =>
      [true, false].flatMap(replayed =>
        (['open', 'archived', 'frozen'] as const).flatMap(standing =>
          [true, false].flatMap(pending =>
            (['none', 'running', 'ending'] as const).map(run =>
              judgeCompactionRequest({ eligible, replayed, standing, pending, run }),
            ),
          ),
        ),
      ),
    )
    expect(everything).toHaveLength(72)
    expect(everything.filter(answer => JSON.stringify(answer).includes('no-such-command'))).toEqual(
      [],
    )
  })
})

describe('the compaction request a session holds', () => {
  const request = (s: Scene, operation: string) =>
    s.commit({
      kind: 'requestCompaction',
      input: { ...s.base, operation: operationId(operation) },
    })
  const ended = (
    ending: Exclude<CompactionEnded['ending'], 'handoff-advised'>,
    calledFor: CompactionEnded['calledFor'],
  ): CompactionEnded => ({
    ending,
    calledFor,
    reason: 'the summarizer broke',
  })
  const end = async (s: Scene, operation: string, how: CompactionEnded) => {
    const { run } = await s.active()
    return s.commit({
      kind: 'endCompaction',
      input: {
        ...s.base,
        operation: operationId(operation),
        participation: participation(run.execution.execution, 'processed'),
        ended: how,
        completion: evidence(`${operation}/completion`),
      },
    })
  }
  const kinds = (s: Scene) =>
    s.port.controls.entriesOf(s.access.tenant, s.access.session).map(row => row.kind)

  it('is one entry and one fact of the snapshot, by the operation that asked', async () => {
    const s = await open()
    expect((await s.read()).compactionRequest).toBeUndefined()
    succeeded(await request(s, 'ask-1'), 'ask-1')
    expect(kinds(s).at(-1)).toBe('session.compaction-requested')
    expect((await s.read()).compactionRequest).toBe(operationId('ask-1'))
  })

  it('is refused in an archived session and in a frozen one, and nothing is kept', async () => {
    const archived = await open()
    const archive = {
      ...archived.base,
      operation: operationId('archive'),
      intent: { kind: 'archive' as const },
    }
    succeeded(await archived.commit({ kind: 'control', input: archive }), 'archive')
    expect(await request(archived, 'ask-1')).toMatchObject({ failure: { kind: 'archived' } })
    expect((await archived.read()).compactionRequest).toBeUndefined()
    const frozen = await open()
    const verdict = {
      cause: 'tool-shape-lost' as const,
      capability: 'probe',
      evidence: evidence('lost'),
    }
    const freeze = { ...frozen.base, operation: operationId('freeze'), verdict }
    succeeded(await frozen.commit({ kind: 'freeze', input: freeze }), 'freeze')
    expect(await request(frozen, 'ask-1')).toMatchObject({ failure: { kind: 'frozen', verdict } })
    expect((await frozen.read()).compactionRequest).toBeUndefined()
  })

  it('is refused as changed while one is held: no second is kept', async () => {
    const s = await open()
    succeeded(await request(s, 'ask-1'), 'ask-1')
    const before = kinds(s).length
    expect(await request(s, 'ask-2')).toMatchObject({ failure: { kind: 'changed' } })
    expect(kinds(s)).toHaveLength(before)
    expect((await s.read()).compactionRequest).toBe(operationId('ask-1'))
  })

  it('is consumed by a compaction that ends without being adopted, whatever it was called for', async () => {
    for (const calledFor of ['budget', 'requested', 'before-rewrite'] as const) {
      const s = await open()
      succeeded(await request(s, 'ask-1'), 'ask-1')
      succeeded(await end(s, 'end-1', ended('failed', calledFor)), 'end-1')
      expect(kinds(s).at(-1)).toBe('session.compaction-ended')
      expect((await s.read()).compactionRequest).toBeUndefined()
      succeeded(await request(s, 'ask-2'), 'ask-2')
      expect((await s.read()).compactionRequest).toBe(operationId('ask-2'))
    }
  })

  it('takes each way a compaction can end unadopted, and none whose completion is not whole evidence', async () => {
    const endings = [
      'nothing-to-compact',
      'handoffs-spent',
      'failed',
      'cancelled',
      'adoption-refused',
      'cannot-fit',
    ]
    for (const [at, ending] of endings.entries()) {
      const s = await open()
      succeeded(await end(s, `end-${at}`, ended(ending as never, 'requested')), ending)
      expect(kinds(s).at(-1)).toBe('session.compaction-ended')
    }
    const s = await open()
    const { run } = await s.active()
    const input = {
      ...s.base,
      operation: operationId('end-x'),
      participation: participation(run.execution.execution, 'processed'),
      ended: ended('failed', 'requested'),
      completion: { ...evidence('end-x/completion'), digest: '' },
    }
    expect(await s.commit({ kind: 'endCompaction', input })).toMatchObject({
      failure: { kind: 'invalid', field: 'completion' },
    })
  })

  it('knows from then on that the work came to its end for having been handed on often enough, and from no other end', async () => {
    for (const ending of ['handoffs-spent', 'failed', 'cannot-fit'] as const) {
      const s = await open()
      succeeded(await end(s, 'end-1', ended(ending as never, 'budget')), ending)
      const { outOfHandoffs } = await s.read()
      expect([ending, outOfHandoffs]).toEqual([
        ending,
        ending === 'handoffs-spent' ? true : undefined,
      ])
    }
  })

  it('keeps how a compaction ended for the person, also when no request was held', async () => {
    const s = await open()
    succeeded(await end(s, 'end-1', ended('nothing-to-compact', 'budget')), 'end-1')
    const row = s.port.controls.entriesOf(s.access.tenant, s.access.session).at(-1)
    if (row === undefined) throw new Error('no entry was written')
    expect(decodeEntry(row)).toEqual({
      ok: { kind: 'session.compaction-ended', ended: ended('nothing-to-compact', 'budget') },
    })
  })

  const start = (s: Scene, operation: string, asked: string) =>
    s.commit({
      kind: 'startCompaction',
      input: { ...s.base, operation: operationId(operation), request: operationId(asked) },
    })

  const idle = async (extra: Parameters<typeof scene>[0] = {}) => {
    const s = scene(extra)
    await s.create()
    return s
  }

  it('is opened by one input the session derives: a reminder for the person only, that wakes a run', async () => {
    const s = await idle()
    succeeded(await request(s, 'ask-1'), 'ask-1')
    const before = kinds(s).length
    succeeded(await start(s, 'start-1', 'ask-1'), 'start-1')
    expect(kinds(s).slice(before)).toEqual(['message.system_reminder', 'intake.routed'])
    const rows = s.port.controls.entriesOf(s.access.tenant, s.access.session).slice(before)
    const [reminder, routed] = rows.map(row => decodeEntry(row))
    if (reminder === undefined || !('ok' in reminder)) throw new Error('no reminder')
    if (reminder.ok.kind !== 'message.system_reminder') throw new Error('not a reminder')
    expect(reminder.ok.message.blocks.map(block => block.visibility)).toEqual([
      { toHuman: true, toModel: false },
    ])
    // Nobody's words: the system's trusted entry, outside the budget of ordinary inputs.
    const source = {
      wakes: true,
      entry: 'trusted',
      role: 'system_reminder',
      countsTowardCapacity: false,
    }
    expect(routed).toMatchObject({ ok: { kind: 'intake.routed', destination: 'next-run', source } })
    expect(routed !== undefined && 'ok' in routed && routed.ok).not.toHaveProperty('verdict')
    // One request is one input, of the session's own making, kept for the run to take.
    const input = compactionInputId(s.base.session, operationId('ask-1'))
    expect(input).toMatch(/^cr_[0-9a-f]{64}$/u)
    expect(compactionInputId(s.base.session, operationId('ask-2'))).not.toBe(input)
    const origin = {
      owner: 'session-compaction-request',
      record: operationId('ask-1'),
      revision: '1',
    }
    expect(routed).toMatchObject({ ok: { input, origin } })
    expect(reminder.ok.message).toMatchObject({
      id: expect.stringMatching(/^msg_[0-9a-f]{32}$/u),
      role: 'system_reminder',
      blocks: [
        {
          kind: 'text',
          id: expect.stringMatching(/^blk_[0-9a-f]{32}$/u),
          text: 'A compaction of this conversation was asked for.',
        },
      ],
    })
    const kept = await s.port.readInput({ ...s.access, input })
    expect(JSON.stringify(kept)).toContain('A compaction of this conversation was asked for.')
    const work = await s.read()
    expect(work.compactionRequest).toBe(operationId('ask-1'))
    expect(judgeRunStart(work, 'interactive')).toMatchObject({ kind: 'eligible' })
    // The same request is the same input: sent again, the first receipt answers and nothing is written.
    const again = kinds(s).length
    succeeded(await start(s, 'start-1', 'ask-1'), 'start-1 again')
    expect(kinds(s)).toHaveLength(again)
  })

  const finish = async (s: Scene, operation: string) => {
    const { run } = await s.active()
    const expected = expectedRevision(await s.read(), 'finishRun')
    const bounded = { kind: 'uninterpretable' as const, evidence: evidence(`${operation}/bounded`) }
    const input = { ...s.base, operation: operationId(operation), run: run.run, expected, bounded }
    succeeded(await s.commit({ kind: 'finishRun', input }), operation)
  }

  it('is consumed where the run it opened ends without a compaction: that run only compacts', async () => {
    const s = await idle()
    succeeded(await request(s, 'ask-1'), 'ask-1')
    succeeded(await start(s, 'start-1', 'ask-1'), 'start-1')
    await s.start()
    expect((await s.read()).compactionRequest).toBe(operationId('ask-1'))
    await finish(s, 'end-1')
    expect((await s.read()).compactionRequest).toBeUndefined()
  })

  it('stays held where a run of other inputs ends without a compaction', async () => {
    const mixed = await idle()
    await mixed.accept('words')
    succeeded(await request(mixed, 'ask-1'), 'ask-1')
    succeeded(await start(mixed, 'start-1', 'ask-1'), 'start-1')
    await mixed.start()
    await finish(mixed, 'end-1')
    expect((await mixed.read()).compactionRequest).toBe(operationId('ask-1'))
    const words = await open()
    succeeded(await request(words, 'ask-1'), 'ask-1')
    await finish(words, 'end-1')
    expect((await words.read()).compactionRequest).toBe(operationId('ask-1'))
  })

  const cancel = async (s: Scene, operation: string) => {
    const { run } = await s.active()
    const input = { ...s.base, operation: operationId(operation), run: run.run }
    succeeded(
      await s.commit({ kind: 'cancelRun', input: { ...input, urgency: 'graceful' } }),
      operation,
    )
  }
  const outcomeOf = async (s: Scene) => {
    const { run } = await s.read()
    return run.kind === 'terminal' ? run.terminal.outcome : run.kind
  }

  it('held when its run is cancelled counts as consumed with that run', async () => {
    const s = await open()
    succeeded(await request(s, 'ask-1'), 'ask-1')
    await cancel(s, 'cancel-1')
    // A cancel ends the run in the log at once; what the Agent still winds up is not the session's state.
    expect(await outcomeOf(s)).toBe('cancelled')
    expect((await s.read()).compactionRequest).toBeUndefined()
  })

  it('is not opened for a request not held, while a run goes on, in an archived session, or without its source', async () => {
    const none = await idle()
    const written = (s: Scene) => kinds(s).filter(kind => kind === 'intake.routed').length
    expect(await start(none, 'start-1', 'ask-1')).toMatchObject({ failure: { kind: 'changed' } })
    succeeded(await request(none, 'ask-1'), 'ask-1')
    expect(await start(none, 'start-2', 'ask-2')).toMatchObject({ failure: { kind: 'changed' } })
    const running = await open()
    const inputs = written(running)
    succeeded(await request(running, 'ask-1'), 'ask-1')
    expect(await start(running, 'start-1', 'ask-1')).toMatchObject({
      failure: { kind: 'run-active' },
    })
    const bare = await idle({ derived: null })
    succeeded(await request(bare, 'ask-1'), 'ask-1')
    const unsourced = await start(bare, 'start-1', 'ask-1')
    expect(unsourced).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(JSON.stringify(unsourced)).toContain('a compaction request')
    expect([none, running, bare].map(written)).toEqual([0, inputs, 0])
    const archived = await idle()
    succeeded(await request(archived, 'ask-1'), 'ask-1')
    await archived.control('archive')
    expect(await start(archived, 'start-1', 'ask-1')).toMatchObject({
      failure: { kind: 'archived' },
    })
    const frozen = await idle()
    succeeded(await request(frozen, 'ask-1'), 'ask-1')
    const verdict = {
      cause: 'tool-shape-lost' as const,
      capability: 'probe',
      evidence: evidence('lost'),
    }
    const freeze = { ...frozen.base, operation: operationId('freeze'), verdict }
    succeeded(await frozen.commit({ kind: 'freeze', input: freeze }), 'freeze')
    expect(await start(frozen, 'start-1', 'ask-1')).toMatchObject({ failure: { kind: 'frozen' } })
    expect([archived, frozen].map(written)).toEqual([0, 0])
  })

  it('refuses an ending that is not of the execution advancing the run, or names an ending or a source it does not know', async () => {
    const s = await open()
    const { run } = await s.active()
    const base = {
      ...s.base,
      operation: operationId('end-x'),
      ended: ended('failed', 'requested'),
      completion: evidence('end-x/completion'),
    }
    const other = participation('another-execution', 'processed')
    expect(
      await s.commit({ kind: 'endCompaction', input: { ...base, participation: other } }),
    ).toHaveProperty('failure')
    const wrong = participation(run.execution.execution, 'message')
    expect(
      await s.commit({ kind: 'endCompaction', input: { ...base, participation: wrong } }),
    ).toMatchObject({
      failure: { kind: 'invalid', field: 'participation', reason: 'not a processed handover' },
    })
    const mine = participation(run.execution.execution, 'processed')
    for (const bad of [
      { ...base.ended, ending: 'whim' },
      { ...base.ended, calledFor: 'whim' },
    ])
      expect(
        await s.commit({
          kind: 'endCompaction',
          input: { ...base, participation: mine, ended: bad as never },
        }),
      ).toMatchObject({
        failure: {
          kind: 'invalid',
          field: 'ended',
          reason: 'not an ending or a source this session knows',
        },
      })
    const partial = { ...base, participation: mine, completion: { ...base.completion, digest: '' } }
    expect(await s.commit({ kind: 'endCompaction', input: partial })).toMatchObject({
      failure: { kind: 'invalid', field: 'completion', reason: 'incomplete evidence' },
    })
    expect(kinds(s)).not.toContain('session.compaction-ended')
  })

  it('derives one ordinary input for a request, another for another request or another session, and names what it is of', () => {
    const source = 'session.compaction' as never
    const of = (session: string, request: string) =>
      compactionRequestInput(session as never, operationId(request), source)
    const one = of('session-a', 'ask-1')
    expect(one).toEqual({
      kind: 'ordinary',
      input: compactionInputId('session-a' as never, operationId('ask-1')),
      source,
      message: {
        id: expect.stringMatching(/^msg_[0-9a-f]{32}$/u),
        role: 'system_reminder',
        blocks: [
          {
            kind: 'text',
            id: `blk_${one.message.id.slice(4)}`,
            visibility: { toHuman: true, toModel: false },
            text: 'A compaction of this conversation was asked for.',
          },
        ],
      },
      origin: {
        owner: 'session-compaction-request',
        record: operationId('ask-1'),
        revision: '1',
        digest: expect.stringMatching(/^sha256:[0-9a-f]{64}$/u),
      },
    })
    expect(of('session-a', 'ask-1')).toEqual(one)
    const others = [of('session-a', 'ask-2'), of('session-b', 'ask-1')]
    for (const other of others) {
      expect(other.message.id).not.toBe(one.message.id)
      expect(other.input).not.toBe(one.input)
      expect(other.origin.digest).not.toBe(one.origin.digest)
    }
  })
})
