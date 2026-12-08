import { expect, it } from 'vitest'
import { decodeExecutionRequestKeys } from '../src/execution-reads.ts'
import readRequestKeys from '../src/worker/read-request-keys.ts'
import { migratedPort } from './fixtures/sqlite-storage.ts'

const reference = (call: string) => JSON.stringify(['model-invocation', 2, call, `mop_${call}`])

function scene() {
  const { port, db } = migratedPort()
  const execution = (id: string, session: string, settled: bigint | null) =>
    port.execute(
      'INSERT INTO er_execution (tenant, execution, session, revision, receipt, emitted_through, settled) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ['t', id, session, 1n, 'r', 0n, settled],
    )
  const item = (id: string, family: string, key: string, pub: bigint, open: bigint) =>
    port.execute(
      'INSERT INTO er_item (tenant, execution, family, item, open, pub, body) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ['t', id, family, key, open, pub, new Uint8Array([123, 125])],
    )
  execution('e1', 's', null)
  execution('e0', 's', 9n)
  execution('x1', 'other', null)
  item('e1', 'request', reference('mcall_a_2'), 3n, 0n)
  item('e1', 'request', reference('mcall_a_20'), 5n, 1n)
  item('e1', 'step', reference('mcall_a_2'), 4n, 1n)
  item('e0', 'request', reference('mcall_a_2'), 1n, 0n)
  item('x1', 'request', reference('mcall_a_2'), 2n, 1n)
  const read = (call: string | null) => {
    const out = readRequestKeys.read({ tenant: 't', session: 's', call }, port as never)
    return out.kind === 'read' ? out.output : out
  }
  return { db, read }
}

it('finds the request adopted for a call in the unsettled executions of the session, open or closed', () => {
  const s = scene()
  try {
    expect(s.read('mcall_a_2')).toEqual({
      kind: 'keys',
      keys: [{ execution: 'e1', item: reference('mcall_a_2') }],
    })
    expect(s.read('mcall_a_20')).toEqual({
      kind: 'keys',
      keys: [{ execution: 'e1', item: reference('mcall_a_20') }],
    })
    expect(s.read('mcall_b_2')).toEqual({ kind: 'keys', keys: [] })
  } finally {
    s.db.close()
  }
})

it('without a call, lists the newest requests of the unsettled executions of the session', () => {
  const s = scene()
  try {
    expect(s.read(null)).toEqual({
      kind: 'keys',
      keys: [
        { execution: 'e1', item: reference('mcall_a_20') },
        { execution: 'e1', item: reference('mcall_a_2') },
      ],
    })
  } finally {
    s.db.close()
  }
})

it('is read by the participant as the keys in order, and as nothing when it is not a list of keys', () => {
  const s = scene()
  try {
    expect(decodeExecutionRequestKeys(s.read(null) as never)).toEqual([
      { execution: 'e1', item: reference('mcall_a_20') },
      { execution: 'e1', item: reference('mcall_a_2') },
    ])
    expect(decodeExecutionRequestKeys(s.read('mcall_b_2') as never)).toEqual([])
  } finally {
    s.db.close()
  }
  for (const broken of [
    'keys',
    { kind: 'none' },
    { kind: 'other', keys: [] },
    { kind: 'keys', keys: 'e1' },
    { kind: 'keys', keys: ['e1'] },
    { kind: 'keys', keys: [{ execution: 'e1' }] },
    { kind: 'keys', keys: [{ execution: 'e1', item: 3 }] },
    { kind: 'keys', keys: [{ execution: 1, item: 'i' }] },
  ])
    expect(decodeExecutionRequestKeys(broken as never)).toBeNull()
})
