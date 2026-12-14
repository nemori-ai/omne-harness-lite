import { expect, it } from 'vitest'
import { readToolCallGoing } from '../src/index.ts'

const DOMAIN = {
  scope: { kind: 'tenant', tenant: 't1' },
  transactionDomain: 'slot/t1/local',
} as const
const request = { tenant: 't1', call: 'call-1' }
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
  return { answer: await readToolCallGoing(storage as never, DOMAIN, request), asked }
}
const stored = (state: unknown) => ({
  revision: '3',
  records: [{ key: 'call', record: { kind: 'call', call: { state } } }],
  definitions: [],
})

it('a call that is not settled goes on, read by the key of the call record in its ledger', async () => {
  const { answer, asked } = await ask(stored({ phase: 'running', execution: { kind: 'live' } }))
  expect(answer).toBe('going')
  expect(asked).toEqual([
    [DOMAIN, 'tool.ledger.read', { tenant: 't1', kind: 'call', name: 'call-1', key: 'call' }],
  ])
})

it('a call a withdraw settled goes on while its execution still runs, and has ended once that ended too', async () => {
  const settled = (kind: string) => stored({ phase: 'settled', execution: { kind } })
  expect((await ask(settled('live'))).answer).toBe('going')
  expect((await ask(settled('ended'))).answer).toBe('ended')
  expect((await ask(settled('lost'))).answer).toBe('ended')
})

it('a call whose record is gone has ended', async () => {
  expect((await ask({ revision: null, records: [], definitions: [] })).answer).toBe('ended')
})

it('a read that did not answer, or answered another shape, is unknown: never going, never ended', async () => {
  expect((await ask(null, 'unavailable')).answer).toBe('unknown')
  expect((await ask({ revision: '1' })).answer).toBe('unknown')
  expect((await ask(null)).answer).toBe('unknown')
  expect((await ask(stored(undefined))).answer).toBe('unknown')
  expect((await ask(stored({ phase: 'settled' }))).answer).toBe('unknown')
  expect((await ask(stored({ execution: { kind: 'live' } }))).answer).toBe('unknown')
})
