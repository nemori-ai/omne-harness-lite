import { describe, expect, it } from 'vitest'
import type { AcceptedInput } from '@omne-harness/agent-contract'
import { decodeAgentExecutionId, decodeInputId } from '@omne-harness/agent-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import type { WorkSnapshot } from '@omne-harness/session-contract'
import { TESTING_SOURCES, testingDerivedInputs } from '@omne-harness/session-contract/testing'
import { sqlSessionReads, storageOperation } from '../src/cordis/journal-read.ts'
import { ok } from './fixtures/common-journal.ts'

const book = { tenantText: 't-1', session: 's-1' }
const DOMAIN = { domain: 'session', key: 's-1' } as never
const EMPTY = { pending: [], consumptions: [], entriesProgress: [] } as unknown as WorkSnapshot
const LIVE = TESTING_SOURCES.live
const OUTCOME = TESTING_SOURCES.outcome
const input = (id: string): AcceptedInput => ({
  id: ok(decodeInputId(id)),
  content: {} as AcceptedInput['content'],
  source: null,
  priority: 'ordinary',
})
const DOWN = { kind: 'unavailable', owner: 'session-log', diagnostic: 'down' } as const

function storeAnswering(answer: unknown) {
  const asked: unknown[] = []
  const storage = {
    read: async (request: unknown) => {
      asked.push(request)
      if (answer instanceof Error) throw answer
      return answer
    },
  }
  return { asked, storage: storage as never }
}

function reads(
  storage: never,
  over: Partial<Parameters<typeof sqlSessionReads>[2]> = {},
  derived = testingDerivedInputs(),
) {
  return sqlSessionReads({ storage, derived }, book, {
    domainOf: async () => succeed(DOMAIN),
    snapshotOf: async () => succeed(EMPTY),
    ...over,
  })
}

describe('the sources of a batch, read from the store (AG-61)', () => {
  it('asks the admissions of exactly these inputs, and gives each its source and what a live call said', async () => {
    const said = { call: 'ref-1', seq: 1, at: 't1', event: { t: 'asleep', on: true } }
    const { asked, storage } = storeAnswering({
      kind: 'read',
      output: {
        kind: 'sources',
        sources: { 'input-1': 'test.person', 'input-2': LIVE },
        said: { 'input-2': said },
      },
    })
    const answer = await reads(storage).provenance([input('input-1'), input('input-2')])
    expect(ok(answer)).toEqual([{ source: 'test.person' }, { source: LIVE, live: said }])
    expect(asked).toMatchObject([
      {
        domain: DOMAIN,
        handler: 'session.input-sources',
        input: { tenant: 't-1', session: 's-1', inputs: ['input-1', 'input-2'] },
      },
    ])
  })

  it('cannot tell when the store gives no mapping of sources, cannot read, or throws', async () => {
    const unreadable = fail({
      kind: 'unavailable',
      owner: 'session-log',
      diagnostic: 'the admissions of the session are not readable',
    })
    for (const answer of [
      { kind: 'read', output: { kind: 'other', sources: {} } },
      { kind: 'read', output: { kind: 'sources', sources: ['input-1'] } },
      { kind: 'read', output: { kind: 'sources', sources: null } },
      { kind: 'read', output: null },
      { kind: 'unavailable', reason: 'busy' },
      new Error('down'),
    ]) {
      const { storage } = storeAnswering(answer)
      expect(await reads(storage).provenance([input('input-1')])).toEqual(unreadable)
    }
  })

  it('reads the sources without a live source while the derived sources are away, and without work state', async () => {
    const { storage } = storeAnswering({
      kind: 'read',
      output: { kind: 'sources', sources: { 'input-1': 'test.person' } },
    })
    const bare = sqlSessionReads({ storage }, book, {
      domainOf: async () => succeed(DOMAIN),
      snapshotOf: async () => succeed(null),
    })
    expect(ok(await bare.provenance([input('input-1')]))).toEqual([{ source: 'test.person' }])
  })

  it('reads a live input as any other while the live source is withdrawn', async () => {
    const { storage } = storeAnswering({
      kind: 'read',
      output: { kind: 'sources', sources: { 'input-2': LIVE }, said: { 'input-2': { seq: 1 } } },
    })
    const all = testingDerivedInputs()
    const withdrawn = {
      admission: (kind: 'background-outcome' | 'background-stop' | 'live-call' | 'live-trace') =>
        kind === 'live-call' ? null : all.admission(kind),
    }
    expect(ok(await reads(storage, {}, withdrawn).provenance([input('input-2')]))).toEqual([
      { source: LIVE, said: { seq: 1 } },
    ])
  })

  it('answers the failure of the domain or of the snapshot as it came', async () => {
    const { storage } = storeAnswering({ kind: 'read', output: { kind: 'sources', sources: {} } })
    const domainDown = reads(storage, { domainOf: async () => fail(DOWN) })
    expect(await domainDown.provenance([])).toEqual(fail(DOWN))
    const workDown = reads(storage, { snapshotOf: async () => fail(DOWN) })
    expect(await workDown.provenance([])).toEqual(fail(DOWN))
  })
})

describe('whether named sources still reach, read from the store (SE-46)', () => {
  const at = ok(decodeAgentExecutionId('execution-1'))
  const question = (sources: readonly string[]) => ({
    execution: at,
    sources,
    entriesAfter: () => [],
  })

  it('judges the background and the live source by the names registered now', async () => {
    const { storage } = storeAnswering(null)
    expect(ok(await reads(storage).reach(question([OUTCOME])))).toBe('unreachable')
    expect(ok(await reads(storage).reach(question([LIVE])))).toBe('unreachable')
  })

  it('cannot tell while no source of background outcomes is registered', async () => {
    const { storage } = storeAnswering(null)
    const away = sqlSessionReads({ storage }, book, {
      domainOf: async () => succeed(DOMAIN),
      snapshotOf: async () => succeed(EMPTY),
    })
    expect(await away.reach(question([OUTCOME]))).toMatchObject({
      failure: { diagnostic: 'no source of background outcomes is registered now' },
    })
    const none = { admission: () => null }
    expect(await reads(storage, {}, none).reach(question([OUTCOME]))).toEqual(
      fail({
        kind: 'unavailable',
        owner: 'session-log',
        diagnostic: 'no source of background outcomes is registered now',
      }),
    )
  })

  it('answers the failure of the domain or of the snapshot as it came', async () => {
    const { storage } = storeAnswering(null)
    expect(
      await reads(storage, { domainOf: async () => fail(DOWN) }).reach(question([OUTCOME])),
    ).toEqual(fail(DOWN))
    expect(
      await reads(storage, { snapshotOf: async () => fail(DOWN) }).reach(question([OUTCOME])),
    ).toEqual(fail(DOWN))
  })
})

describe('the operation a read of the store is asked under', () => {
  it('is the same for the same execution and operation, and a short hexadecimal digest', () => {
    const one = storageOperation('execution-1', 'op-1')
    expect(one).toMatch(/^aop_[0-9a-f]{40}$/u)
    expect(storageOperation('execution-1', 'op-1')).toBe(one)
    expect(storageOperation('execution-1', 'op-2')).not.toBe(one)
  })
})
