import { describe, expect, it } from 'vitest'
import type { AcceptedInput, AgentJournalEntry } from '@omne-harness/agent-contract'
import { decodeAgentExecutionId, decodeInputId } from '@omne-harness/agent-contract'
import { inputSourceName, type WorkSnapshot } from '@omne-harness/session-contract'
import { provenanceOf, reachOf } from '../src/journal/session-reads.ts'
import { ok } from './fixtures/common-journal.ts'

const input = (id: string): AcceptedInput => ({
  id: ok(decodeInputId(id)),
  content: {} as AcceptedInput['content'],
  source: null,
  priority: 'ordinary',
})
const BACKGROUND = inputSourceName('session.background-outcome')
const call = { kind: 'tool', call: 'call-1' } as const
const calls = [
  { consumption: 'c-1', producer: call, input: 'input-2', ended: 'failed' },
] as unknown as NonNullable<WorkSnapshot['backgroundCalls']>

describe('the sources of a batch, from what Session admitted (AG-61)', () => {
  it('names each source; an outcome of a background call also names the call and how it ended', () => {
    const sources = new Map([
      ['input-1', { source: 'test.person' }],
      ['input-2', { source: 'session.background-outcome' }],
    ])
    expect(
      ok(
        provenanceOf([input('input-1'), input('input-2')], sources, { backgroundCalls: calls }, []),
      ),
    ).toEqual([
      { source: 'test.person' },
      { source: 'session.background-outcome', background: { call: 'call-1', ended: 'failed' } },
    ])
  })

  it('says of an input of the compaction source that it asks only for a compaction, and of no other', () => {
    const sources = new Map([
      ['input-1', { source: 'session.compaction' }],
      ['input-2', { source: 'test.person' }],
    ])
    const batch = [input('input-1'), input('input-2')]
    expect(ok(provenanceOf(batch, sources, {}, [], 'session.compaction'))).toEqual([
      { source: 'session.compaction', asks: 'compaction' },
      { source: 'test.person' },
    ])
    expect(ok(provenanceOf(batch, sources, {}, []))).toEqual([
      { source: 'session.compaction' },
      { source: 'test.person' },
    ])
  })

  it('gives no source to an input that was taken back: no step takes it', () => {
    const takenBack = ['input-1'] as unknown as NonNullable<WorkSnapshot['takenBack']>
    const sources = new Map([
      ['input-1', { source: 'test.person' }],
      ['input-2', { source: 'test.person' }],
    ])
    expect(
      ok(provenanceOf([input('input-1'), input('input-2')], sources, { takenBack }, [])),
    ).toEqual([null, { source: 'test.person' }])
  })

  it('an input no admission names is not given a source: the batch is unavailable', () => {
    const answer = provenanceOf([input('input-1')], new Map(), {}, [])
    expect(answer).toEqual({
      failure: {
        kind: 'unavailable',
        owner: 'session-log',
        diagnostic: 'no admission names the source of input-1',
      },
    })
  })
})

describe('what a live call said, given with each of its inputs (C216)', () => {
  const LIVE = 'session.live-call'
  const said = {
    call: 'ref-1',
    seq: 2,
    at: '2026-12-04T00:00:00.000Z',
    event: { t: 'asleep', on: true },
  }

  it('gives an input of either live source what its call said as live, and another input its said as said', () => {
    const TRACE = 'session.live-trace'
    const admitted = new Map([
      ['input-1', { source: LIVE, said }],
      ['input-2', { source: 'test.person', said }],
      ['input-3', { source: LIVE }],
      ['input-4', { source: TRACE, said }],
    ])
    const inputs = [input('input-1'), input('input-2'), input('input-3'), input('input-4')]
    expect(ok(provenanceOf(inputs, admitted, {}, [LIVE, TRACE]))).toEqual([
      { source: LIVE, live: said },
      { source: 'test.person', said },
      { source: LIVE },
      { source: TRACE, live: said },
    ])
  })

  it('gives what a dispatch said of its message field by field, and nothing to an input that said nothing', () => {
    const message = { from: 'sess-a', agent: 'researcher', relation: 'child', text: 'found it' }
    const admitted = new Map([
      ['input-1', { source: 'dispatch.message', said: message }],
      ['input-2', { source: 'dispatch.message' }],
    ])
    const inputs = [input('input-1'), input('input-2')]
    expect(ok(provenanceOf(inputs, admitted, {}, [LIVE]))).toEqual([
      { source: 'dispatch.message', said: message },
      { source: 'dispatch.message' },
    ])
    const bad = new Map([['input-1', { source: 'dispatch.message', said: { n: Number.NaN } }]])
    expect(provenanceOf([input('input-1')], bad, {}, [LIVE])).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: 'what the producer said of input-1 is not data' },
    })
  })

  it('does not hand on what is not data: the batch is unavailable', () => {
    const admitted = new Map([['input-1', { source: LIVE, said: { seq: Number.NaN } }]])
    expect(provenanceOf([input('input-1')], admitted, {}, [LIVE])).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: 'what the call said of input-1 is not data' },
    })
  })
})

describe('whether named sources still reach, from the journal entries and the snapshot (SE-46)', () => {
  const at = ok(decodeAgentExecutionId('execution-1'))
  const snapshot = (position: string | null) =>
    ({
      pending: [],
      entriesProgress:
        position === null
          ? []
          : [{ execution: String(at), channel: 'tool-received', position, through: position }],
    }) as unknown as WorkSnapshot
  const tool = { kind: 'received', delivery: { producer: 'tool' } } as AgentJournalEntry
  const model = { kind: 'received', delivery: { producer: 'model' } } as AgentJournalEntry
  const after = (entries: readonly AgentJournalEntry[]) => (from: number) => entries.slice(from)
  const ask = (entries: readonly AgentJournalEntry[], held: WorkSnapshot | null) =>
    reachOf(
      held,
      { execution: at, sources: [BACKGROUND], entriesAfter: after(entries) },
      { background: BACKGROUND, live: [] },
    )

  it('cannot tell while an entry Tool delivered lies past what Session consumed; entries of Model do not count', () => {
    expect(ask([tool, model], snapshot(null))).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(ok(ask([tool, model], snapshot('1')))).toBe('unreachable')
    expect(ask([tool, model, tool], snapshot('1'))).toMatchObject({
      failure: {
        kind: 'unavailable',
        diagnostic: 'Session has not consumed every entry delivered to the execution',
      },
    })
  })

  it('counts the place of an entry from the start of the record, not from where it began to read', () => {
    expect(ask([tool, tool, tool], snapshot('2'))).toMatchObject({
      failure: { kind: 'unavailable' },
    })
    expect(ok(ask([tool, tool, tool], snapshot('3')))).toBe('unreachable')
  })

  it('asks the journal only for the entries past what Session consumed on the channel of the source', () => {
    const asked: number[] = []
    const question = {
      execution: at,
      sources: [BACKGROUND],
      entriesAfter: (from: number) => {
        asked.push(from)
        return [tool, model, model].slice(from)
      },
    }
    const registered = { background: BACKGROUND, live: [] }
    expect(ok(reachOf(snapshot('1'), question, registered))).toBe('unreachable')
    expect(asked).toEqual([1])
  })

  it('cannot tell when an entry past what Session consumed does not read', () => {
    const question = { execution: at, sources: [BACKGROUND], entriesAfter: () => null }
    expect(reachOf(snapshot('1'), question, { background: BACKGROUND, live: [] })).toMatchObject({
      failure: { kind: 'unavailable', owner: 'session-log' },
    })
  })

  it('waits for the live source while Model entries lie past what Session consumed of them', () => {
    const live = inputSourceName('session.live-call')
    const held = {
      ...snapshot('1'),
      consumptions: [],
      callRegistrations: [],
    } as unknown as WorkSnapshot
    const judged = (entries: readonly AgentJournalEntry[]) =>
      reachOf(
        held,
        { execution: at, sources: [live], entriesAfter: after(entries) },
        { background: BACKGROUND, live: [live] },
      )
    expect(ok(judged([]))).toBe('unreachable')
    expect(judged([model])).toMatchObject({ failure: { kind: 'unavailable' } })
  })

  it('a session with no work state cannot tell', () => {
    expect(ask([], null)).toMatchObject({
      failure: {
        kind: 'unavailable',
        owner: 'session-log',
        diagnostic: 'the session holds no work state',
      },
    })
  })
})
