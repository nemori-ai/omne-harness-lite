import type { DomainRef, JsonValue, ReadRequest, SqlStorage } from '@omne-harness/sql-contract'
import { expect, it } from 'vitest'
import { noteCommittedExecution, readSessionExecution } from '../src/execution-read.ts'

const DOMAIN: DomainRef = {
  scope: { kind: 'tenant', tenant: 'tenant-1' },
  transactionDomain: 'tenant/one',
}
const ROW = { session: 'session-1', run: 'run-1', position: '12' }

function world(answers: JsonValue[] | 'unavailable') {
  const asked: ReadRequest[] = []
  const storage = {
    database: {},
    read: (request: ReadRequest) => {
      asked.push(request)
      return Promise.resolve(
        answers === 'unavailable'
          ? { kind: 'unavailable', reason: 'closing' }
          : { kind: 'read', requestKey: request.requestKey, output: answers.shift() ?? null },
      )
    },
  } as unknown as Pick<SqlStorage, 'read' | 'database'>
  const read = (
    execution = 'run-1/execution',
    domain = DOMAIN,
    handler = 'session.execution-session',
  ) =>
    readSessionExecution(storage, { domain, handler, protocol: '1', tenant: 'tenant-1', execution })
  return { storage, asked, read }
}

it('reads the row once and answers it from memory after that', async () => {
  const w = world([ROW])
  expect(await w.read()).toEqual({ kind: 'row', row: ROW })
  expect(await w.read()).toEqual({ kind: 'row', row: ROW })
  expect(
    w.asked.map(request => [request.domain, request.handler, request.protocol, request.input]),
  ).toEqual([
    [
      DOMAIN,
      'session.execution-session',
      '1',
      { tenant: 'tenant-1', execution: 'run-1/execution' },
    ],
  ])
})

it('keeps no answer that found no row: the row may be written later', async () => {
  const w = world([null, ROW])
  expect(await w.read()).toEqual({ kind: 'row', row: null })
  expect(await w.read()).toEqual({ kind: 'row', row: ROW })
  expect(w.asked).toHaveLength(2)
})

it('knows an execution this process committed before the view of the tenant has it, and asks for any other', async () => {
  const w = world([null, null, null])
  const at = { tenant: 'tenant-1', execution: 'run-1/execution' }
  noteCommittedExecution(w.storage, { ...ROW, ...at })
  expect(await w.read()).toEqual({ kind: 'row', row: ROW })
  expect(w.asked).toEqual([])
  expect(await w.read('run-2/execution')).toEqual({ kind: 'row', row: null })
  expect(await w.read('run-1/execution', DOMAIN, 'session.execution')).toMatchObject({ row: null })
  noteCommittedExecution(w.storage, {
    ...ROW,
    ...at,
    tenant: 'tenant-2',
    execution: 'run-3/execution',
  })
  expect(await w.read('run-3/execution')).toEqual({ kind: 'row', row: null })
})

it('keeps a bounded number of them: the oldest is asked for again', async () => {
  const w = world([null, null])
  const note = (n: number) =>
    noteCommittedExecution(w.storage, {
      ...ROW,
      tenant: 'tenant-1',
      execution: `run-${n}/execution`,
    })
  for (let n = 0; n < 4096; n += 1) note(n)
  await w.read('run-0/execution')
  expect(w.asked).toHaveLength(0)
  note(4096)
  await w.read('run-0/execution')
  expect(w.asked).toHaveLength(1)
  await w.read('run-1/execution')
  await w.read('run-4096/execution')
  expect(w.asked).toHaveLength(1)
})

it('keeps the rows of each execution, domain and handler apart', async () => {
  const other = { ...ROW, session: 'session-2' }
  const w = world([ROW, other, other, other])
  await w.read()
  expect(await w.read('run-2/execution')).toEqual({ kind: 'row', row: other })
  await w.read('run-1/execution', { ...DOMAIN, transactionDomain: 'tenant/two' })
  await w.read('run-1/execution', DOMAIN, 'session.execution')
  expect(w.asked).toHaveLength(4)
})

it('answers another handle of the same database from memory', async () => {
  const w = world([ROW])
  await w.read()
  const handle = { database: w.storage.database, read: () => Promise.reject(new Error('read')) }
  expect(
    await readSessionExecution(handle as unknown as typeof w.storage, {
      domain: DOMAIN,
      handler: 'session.execution-session',
      protocol: '1',
      tenant: 'tenant-1',
      execution: 'run-1/execution',
    }),
  ).toEqual({ kind: 'row', row: ROW })
})

it('answers for one database from what that database answered', async () => {
  const first = world([ROW])
  const second = world([{ ...ROW, session: 'session-9' }])
  await first.read()
  expect(await second.read()).toEqual({ kind: 'row', row: { ...ROW, session: 'session-9' } })
})

it('says a read that did not answer and a row that is not one, and keeps neither', async () => {
  const closed = world('unavailable')
  expect(await closed.read()).toEqual({ kind: 'unreadable', reason: 'closing' })
  const odd = world([{ session: 1 }, ROW])
  expect(await odd.read()).toEqual({ kind: 'malformed' })
  expect(await odd.read()).toEqual({ kind: 'row', row: ROW })
})
