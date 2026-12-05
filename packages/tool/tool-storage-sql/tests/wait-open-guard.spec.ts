import { describe, expect, it } from 'vitest'
import { packText, type SqlValue } from '@omne-harness/sql-contract/worker'
import guard from '../src/worker/wait-open-guard.ts'
import { TOOL_WAIT_OPEN_FACT, readToolWaitOpen, toolWaitOpenGuardFacts } from '../src/index.ts'

const request = { tenant: 't1', call: 'call-1', wait: 'w-1' }

// A port over one stored wait record, or none; it keeps what it was asked and the facts it was given.
function portOf(phase: string | undefined) {
  const asked: (readonly SqlValue[])[] = []
  const sql: string[] = []
  const facts: unknown[] = []
  return {
    asked,
    sql,
    facts,
    port: {
      execute(statement: string, params: readonly SqlValue[]) {
        asked.push(params)
        sql.push(statement)
        const record =
          phase === 'no-record'
            ? { kind: 'wait', wait: {} }
            : { kind: 'wait', wait: { record: { intent: {}, phase } } }
        return {
          columns: ['record'],
          rows: phase === undefined ? [] : [[packText(JSON.stringify(record))]],
        }
      },
      provideFact(fact: unknown, value: unknown) {
        facts.push([fact, value])
      },
    },
  }
}

const run = (phase: string | undefined, given = toolWaitOpenGuardFacts(request).facts) => {
  const world = portOf(phase)
  const answer = guard.execute(given as never, world.port as never)
  return { answer, ...world }
}

describe('the guard that a wait of a call is still open (HS-29, C109)', () => {
  it.each(['opening', 'open'])('a wait %s holds: the commit goes on and knows it', phase => {
    const world = run(phase)
    const { answer, asked, facts } = world
    expect(answer).toEqual({ kind: 'participated', response: request })
    expect(asked).toEqual([['t1', 'call', 'call-1', 'wait:w-1']])
    expect(world.sql).toEqual([
      'SELECT record FROM tl_record WHERE tenant = ? AND kind = ? AND name = ? AND key = ? LIMIT 1',
    ])
    expect(facts).toEqual([[TOOL_WAIT_OPEN_FACT, request]])
  })

  it.each([
    ['closed', 'closed', 'wait-closed'],
    ['without its record', 'no-record', 'wait-closed'],
    ['gone', undefined, 'wait-absent'],
  ])('a wait that is %s stops the commit', (_label, phase, reason) => {
    const { answer, facts } = run(phase)
    expect(answer).toEqual({ kind: 'conflict', basis: { reason } })
    expect(facts).toEqual([])
  })

  it('facts that do not name a tenant, a call and a wait are not this guard’s', () => {
    expect(run('open', { request: { tenant: 't1', call: 'call-1' } }).answer).toEqual({
      kind: 'unsupported',
      basis: { reason: 'wait-open-input' },
    })
    expect(run('open', {}).answer).toMatchObject({ kind: 'unsupported' })
    for (const request of [
      null,
      'words',
      { tenant: 1, call: 'call-1', wait: 'w-1' },
      { tenant: 't1', call: 2, wait: 'w-1' },
      { tenant: 't1', call: 'call-1', wait: 3 },
    ])
      expect(run('open', { request }).answer, JSON.stringify(request)).toMatchObject({
        kind: 'unsupported',
      })
  })
})

describe('the same question asked by a read, for a commit that lands in another domain', () => {
  const DOMAIN = {
    scope: { kind: 'tenant', tenant: 't1' },
    transactionDomain: 'slot/t1/local',
  } as const
  const ask = async (output: unknown, kind = 'read') => {
    const asked: unknown[] = []
    const storage = {
      read: (input: { domain: unknown; handler: string; input: unknown }) => {
        asked.push([input.domain, input.handler, input.input])
        return Promise.resolve(
          kind === 'read' ? { kind, requestKey: 'k', output } : { kind, reason: 'closing' },
        )
      },
    }
    return { answer: await readToolWaitOpen(storage as never, DOMAIN, request), asked }
  }
  const stored = (phase: string | undefined) => ({
    revision: '3',
    records: [
      {
        key: 'wait:w-1',
        record: { kind: 'wait', wait: phase === undefined ? {} : { record: { phase } } },
      },
    ],
    definitions: [],
  })

  it.each(['opening', 'open'])(
    'a wait %s is open, read by its key in the ledger of the call',
    async phase => {
      const { answer, asked } = await ask(stored(phase))
      expect(answer).toBe('open')
      expect(asked).toEqual([
        [
          DOMAIN,
          'tool.ledger.read',
          { tenant: 't1', kind: 'call', name: 'call-1', key: 'wait:w-1' },
        ],
      ])
    },
  )

  it('a wait that is closed, without its record, or gone is said so', async () => {
    expect((await ask(stored('closed'))).answer).toBe('closed')
    expect((await ask(stored(undefined))).answer).toBe('closed')
    expect((await ask({ revision: null, records: [], definitions: [] })).answer).toBe('absent')
  })

  it('a read that did not answer, or answered another shape, is unknown: never open, never closed', async () => {
    expect((await ask(null, 'unavailable')).answer).toBe('unknown')
    expect((await ask({ revision: '1' })).answer).toBe('unknown')
    expect((await ask(null)).answer).toBe('unknown')
  })
})
