import { afterEach, expect, it } from 'vitest'
import type { ParticipantPort } from '@omne-harness/sql-contract/worker'
import { canonical, digest } from '../src/encoding.ts'
import { acceptOperation, readOperation } from '../src/operation.ts'
import { bootstrapScope } from '../src/scope.ts'
import { databasePort, openDatabase } from './database.ts'
import { binding, bundle, command, scope } from './operation-world.ts'

const databases: ReturnType<typeof openDatabase>[] = []
afterEach(() => {
  for (const db of databases.splice(0)) db.close()
})
function setup() {
  const db = openDatabase()
  databases.push(db)
  const port: ParticipantPort = {
    ...databasePort(db),
    requireFact() {
      throw new Error('No fixture facts')
    },
    provideFact() {
      throw new Error('No fixture facts')
    },
  }
  bootstrapScope(port, { scope, epoch: 'first', previousEpoch: null })
  return { db, port }
}

it('reads the request from the bytes stored each time: other bytes under the same digest are corrupt, also after a read', () => {
  const { db, port } = setup()
  const input = command('one')
  acceptOperation(port, input)
  const { ref } = binding(input)
  const first = readOperation(port, ref)
  expect(first).toMatchObject({ kind: 'found', record: { request: input.request } })
  expect(readOperation(port, ref)).toEqual(first)
  if (input.request.owner !== 'contribute') throw new Error('fixture request')
  const other = structuredClone(input.request)
  other.command.declarations = [{ ...bundle, reference: { ...bundle.reference, version: '2' } }]
  db.prepare('UPDATE gc_operation SET request_json=?').run(canonical(other))
  expect(() => readOperation(port, ref)).toThrow('Corrupt governance operation binding')
})

it('answers each read with a request no caller can change for the next one', () => {
  const { port } = setup()
  const input = command('frozen')
  acceptOperation(port, input)
  const { ref } = binding(input)
  const read = readOperation(port, ref)
  if (read.kind !== 'found' || read.record.request.owner !== 'contribute')
    throw new Error('fixture read')
  const stored = read.record.request.command
  if (!('declarations' in stored)) throw new Error('fixture read')
  try {
    stored.declarations.pop()
  } catch {}
  expect(readOperation(port, ref)).toMatchObject({ record: { request: input.request } })
})

it('refuses a record whose stored request is another operation, even when its digest matches that request', () => {
  const { db, port } = setup()
  const input = command('one')
  acceptOperation(port, input)
  const other = command('two').request
  db.prepare('UPDATE gc_operation SET request_json=?, request_digest=?').run(
    canonical(other),
    digest(other),
  )
  expect(() => readOperation(port, binding(input).ref)).toThrow(
    'Corrupt governance operation binding',
  )
})
