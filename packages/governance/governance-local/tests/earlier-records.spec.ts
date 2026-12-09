import { afterEach, expect, it } from 'vitest'
import type { ParticipantPort } from '@omne-harness/sql-contract/worker'
import { applyOperation } from '../src/apply-operation.ts'
import { reclaimContributions } from '../src/contribution.ts'
import { retireContribution } from '../src/contribution-retirement.ts'
import { insertDefinition } from '../src/definition.ts'
import { canonical, definitionKey, digest, operationIdentity, scopeKey } from '../src/encoding.ts'
import {
  acceptOperation,
  readOperation,
  releaseOperation,
  submitOperation,
} from '../src/operation.ts'
import type { AcceptOperation } from '../src/operation-schema.ts'
import { originalOperation } from '../src/registrar-results.ts'
import { bootstrapScope, readScope } from '../src/scope.ts'
import { databasePort, openDatabase } from './database.ts'
import { binding, bundle, command, execution, scope } from './operation-world.ts'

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
  const leases = () =>
    db.prepare('SELECT registration_id id, epoch, state FROM gc_contribution ORDER BY id').all()
  return { db, port, leases }
}

// What a build before `governance-relations-2` wrote for one registration: the request carries one
// declaration, the result its one lease at the top, and the lease is named by the operation alone.
const EARLIER_LEASE = 'lease/c7e6e716536b0164b8008a7a05bcbc24cbd167ca2aadd16d07782d4714d9780c'
const ref = { scope, owner: 'contribute' as const, principalRef: 'alice', operationId: 'one' }
const earlierRequest = {
  owner: 'contribute',
  command: {
    scope,
    contributorId: 'example',
    generation: 'generation-1',
    operationId: 'one',
    declaration: bundle,
  },
}
const earlierBinding = { ref, requestDigest: digest(earlierRequest) }
const earlierLease = {
  scope,
  contributorId: 'example',
  generation: 'generation-1',
  registrationId: EARLIER_LEASE,
}
function earlier({ db, port }: ReturnType<typeof setup>, state: 'accepted' | 'committed') {
  const key = scopeKey(scope)
  db.prepare(
    'INSERT INTO gc_operation (scope_key,command_owner,principal_ref,operation_id,request_digest,request_json,accepted_epoch,sql_identity_json,state) VALUES (?,?,?,?,?,?,?,?,?)',
  ).run(
    key,
    'contribute',
    'alice',
    'one',
    earlierBinding.requestDigest,
    canonical(earlierRequest),
    'first',
    canonical(operationIdentity('governance-operations', ref)),
    'accepted',
  )
  if (state === 'accepted') return
  insertDefinition(port, bundle, 0)
  db.prepare("INSERT INTO gc_contribution VALUES (?,?,?,?,?,?,?,'active',?)").run(
    key,
    EARLIER_LEASE,
    'example',
    'generation-1',
    'first',
    'alice',
    definitionKey(bundle.reference),
    'one',
  )
  const result = {
    kind: 'registered',
    contribution: earlierLease,
    declarationRevision: 1,
    state: 'active',
  }
  db.prepare(
    "UPDATE gc_operation SET state='committed',execution_json=?,result_json=? WHERE operation_id='one'",
  ).run(canonical(execution), canonical(result))
  db.prepare('UPDATE gc_scope SET declaration_revision=1').run()
}

it('recognises a registration an earlier build committed, answers it in the shape of today, and retires its one lease', () => {
  const w = setup()
  earlier(w, 'committed')
  const found = readOperation(w.port, ref)
  if (found.kind !== 'found') throw new Error(JSON.stringify(found))
  expect(originalOperation(earlierBinding, found.record)).toEqual({
    kind: 'committed',
    original: {
      owner: 'contribute',
      result: {
        kind: 'registered',
        declarationRevision: 1,
        contributions: [{ contribution: earlierLease, state: 'active' }],
      },
    },
  })
  expect(retireContribution(w.port, earlierBinding)).toEqual({
    kind: 'retired',
    binding: earlierBinding,
    epoch: 'first',
  })
  expect(w.leases()).toEqual([{ id: EARLIER_LEASE, epoch: 'first', state: 'released' }])
  expect(readScope(w.port, scope)).toMatchObject({ declarationRevision: 2, adoptionRevision: 1 })
  expect(readOperation(w.port, ref)).toEqual(found)
})

it('answers a committed registration whose kept result is in neither shape as not known, never as registered', () => {
  const w = setup()
  earlier(w, 'committed')
  const kept = { kind: 'registered', contribution: earlierLease, declarationRevision: 1 }
  for (const result of [
    { ...kept, state: 'active', note: 'stray' },
    { ...kept, state: 'closing' },
  ]) {
    w.db
      .prepare("UPDATE gc_operation SET result_json=? WHERE operation_id='one'")
      .run(canonical(result))
    const found = readOperation(w.port, ref)
    if (found.kind !== 'found') throw new Error(JSON.stringify(found))
    expect(originalOperation(earlierBinding, found.record)).toEqual({
      kind: 'unknown',
      operation: ref,
    })
  }
})

it('seals a registration an earlier build left unfinished, and registers nothing for it', () => {
  const w = setup()
  earlier(w, 'accepted')
  expect(retireContribution(w.port, earlierBinding)).toEqual({
    kind: 'retired',
    binding: earlierBinding,
    epoch: 'first',
  })
  expect(readOperation(w.port, ref)).toMatchObject({
    record: { state: 'aborted', result: { kind: 'sealed' }, request: earlierRequest },
  })
  expect(w.leases()).toEqual([])
})

it('drops the lease of an earlier registration once a later epoch is open and its operation is gone, and not before', () => {
  const w = setup()
  earlier(w, 'committed')
  bootstrapScope(w.port, { scope, epoch: 'second', previousEpoch: 'first' })
  reclaimContributions(w.port, scope)
  expect(w.leases()).toEqual([{ id: EARLIER_LEASE, epoch: 'first', state: 'active' }])
  releaseOperation(w.port, ref)
  reclaimContributions(w.port, scope)
  expect(w.leases()).toEqual([])
})

it('drops every lease of one contribution of an earlier epoch together, once the operation that registered them is gone', () => {
  const w = setup()
  const input: AcceptOperation = command('three')
  if (input.request.owner !== 'contribute') throw new Error('fixture request')
  input.request.command.declarations = ['1', '2', '3'].map(version => ({
    ...bundle,
    reference: { ...bundle.reference, version },
  }))
  acceptOperation(w.port, input)
  submitOperation(w.port, binding(input), execution)
  expect(applyOperation(w.port, binding(input), execution)).toMatchObject({
    record: { state: 'committed' },
  })
  const other = command('other')
  acceptOperation(w.port, other)
  submitOperation(w.port, binding(other), execution)
  applyOperation(w.port, binding(other), execution)
  expect(w.leases()).toHaveLength(4)
  bootstrapScope(w.port, { scope, epoch: 'second', previousEpoch: 'first' })
  reclaimContributions(w.port, scope)
  expect(w.leases()).toHaveLength(4)
  releaseOperation(w.port, binding(input).ref)
  reclaimContributions(w.port, scope)
  expect(w.leases()).toHaveLength(1)
  releaseOperation(w.port, binding(other).ref)
  reclaimContributions(w.port, scope)
  expect(w.leases()).toEqual([])
})
