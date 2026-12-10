import { describe, expect, it } from 'vitest'
import {
  compactionAfterTerminal,
  judgeCompactionRequest,
  type CompactionRequestQuestion,
} from '../src/compaction-request.ts'
import { decodeEntry } from '../src/entries.ts'
import type { CompactionEnded } from '../src/values.ts'
import { evidence, operationId, succeeded } from '@omne-harness/session-contract/testing'
import { open, participation } from './scene.ts'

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
  const ended = (ending: CompactionEnded['ending'], calledFor: CompactionEnded['calledFor']) => ({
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
    for (const calledFor of ['budget', 'requested', 'before-prefix-change'] as const) {
      const s = await open()
      succeeded(await request(s, 'ask-1'), 'ask-1')
      succeeded(await end(s, 'end-1', ended('failed', calledFor)), 'end-1')
      expect(kinds(s).at(-1)).toBe('session.compaction-ended')
      expect((await s.read()).compactionRequest).toBeUndefined()
      succeeded(await request(s, 'ask-2'), 'ask-2')
      expect((await s.read()).compactionRequest).toBe(operationId('ask-2'))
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
    ).toMatchObject({ failure: { kind: 'invalid', field: 'participation' } })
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
      ).toMatchObject({ failure: { kind: 'invalid', field: 'ended' } })
    expect(kinds(s)).not.toContain('session.compaction-ended')
  })
})
