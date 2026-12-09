import { afterEach, expect, it, vi } from 'vitest'
import type { SqlStorage } from '@omne-harness/sql-contract'
import { access } from '@omne-harness/legal-identity'
import { openRegistrarWorld } from './registrar-world.ts'
import { SCOPE_HANDLER } from '../src/scope.ts'
import { leaseOf } from './lease.ts'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0)) await close()
})
async function setup() {
  const world = await openRegistrarWorld()
  cleanups.push(world.close)
  return world
}

it('registers and withdraws through real admission, Standing and production SQL', async () => {
  const w = await setup()
  const { registrar, sql } = w.services()
  const first = await registrar.contribute(w.context, w.command('one'))
  expect(first).toMatchObject({ kind: 'registered', contributions: [{ state: 'active' }] })
  if (first.kind !== 'registered') throw new Error(JSON.stringify(first))
  expect(await sql.observe(w.binding('one'))).toMatchObject({
    kind: 'found',
    record: {
      state: 'committed',
      execution: {
        authority: { protocol: 'governance-admission/2', principalRef: w.principalRef },
      },
    },
    standing: { kind: 'settled', outcome: 'committed' },
  })
  w.setSourceAvailable(false)
  const release = await registrar.withdraw(w.context, {
    operationId: 'release',
    contribution: leaseOf(first),
  })
  expect(release).toMatchObject({ kind: 'released', contribution: leaseOf(first) })
  expect(
    await registrar.withdraw(w.context, {
      operationId: 'release',
      contribution: leaseOf(first),
    }),
  ).toEqual(release)
  expect(await registrar.contribute(w.context, w.command('one'))).toEqual({
    ...first,
    contributions: [{ contribution: leaseOf(first), state: 'released' }],
  })
  expect(await sql.observe(w.binding('one'))).toMatchObject({
    record: { result: { contributions: [{ state: 'active' }] } },
  })
  expect(w.sourceReads).toBe(1)
})

it('does not accept an operation when the original declaration cannot be verified', async () => {
  const w = await setup()
  const { registrar, sql } = w.services()
  w.setSourceAvailable(false)
  expect(await registrar.contribute(w.context, w.command('offline'))).toMatchObject({
    kind: 'unavailable',
  })
  expect(await sql.observe(w.binding('offline'))).toEqual({ kind: 'absent' })
  w.setSourceAvailable(true)
  const changed = w.command('changed')
  changed.declarations[0]!.reference.digest = 'b'.repeat(64)
  expect(await registrar.contribute(w.context, changed)).toEqual({
    kind: 'conflict',
    reason: 'definition',
    member: 0,
  })
  expect(await sql.observe(w.binding('changed'))).toEqual({ kind: 'absent' })
})

it('preserves queued acceptance uncertainty and recognizes the original completion without a second lease', async () => {
  const w = await setup()
  const entered = Promise.withResolvers<void>()
  const proceed = Promise.withResolvers<void>()
  let acceptPending = false
  let accepts = 0
  const storage: SqlStorage = {
    ...w.activation.storage,
    async commit(request, options) {
      if (request.identity.operation === 'governance.meta.accept') {
        accepts++
        acceptPending = true
        entered.resolve()
        await proceed.promise
        try {
          return await w.activation.storage.commit(request, options)
        } finally {
          acceptPending = false
        }
      }
      return w.activation.storage.commit(request, options)
    },
    async query(identity) {
      return acceptPending && identity.operation === 'governance.meta.accept'
        ? { kind: 'unknown', identity, diagnostic: 'operation_pending' }
        : w.activation.storage.query(identity)
    },
  }
  const { registrar } = w.services({ storage })
  const first = registrar.contribute(w.context, w.command('one'))
  await entered.promise
  try {
    expect(await registrar.contribute(w.context, w.command('one'))).toEqual({
      kind: 'unknown',
      operation: w.binding('one').ref,
    })
    expect(accepts).toBe(1)
  } finally {
    proceed.resolve()
  }
  const registered = await first
  expect(registered).toMatchObject({
    kind: 'registered',
    declarationRevision: 1,
    contributions: [{ state: 'active' }],
  })
  expect(await registrar.contribute(w.context, w.command('one'))).toEqual(registered)
  expect(
    await registrar.queryOperation(w.context, {
      scope: w.scope,
      owner: 'contribute',
      operationId: 'one',
    }),
  ).toEqual({
    kind: 'committed',
    original: { owner: 'contribute', result: registered },
  })
  expect(accepts).toBe(1)
  expect(
    await w.activation.storage.read({
      domain: w.activation.domain,
      ...SCOPE_HANDLER,
      requestKey: 'single-registration-revision',
      input: w.scope,
    }),
  ).toMatchObject({
    kind: 'read',
    output: { current: { declarationRevision: 1 } },
  })
  const changed = w.command('one')
  changed.generation = 'different'
  expect(await registrar.contribute(w.context, changed)).toEqual({
    kind: 'conflict',
    reason: 'operation',
  })
})

it.each(['unavailable', 'different'] as const)(
  'preserves an original-operation conflict when the late source is %s',
  async sourceResult => {
    const w = await setup()
    const started = Promise.withResolvers<void>(),
      proceed = Promise.withResolvers<void>()
    const loser = w.services({
      source: {
        async resolve() {
          started.resolve()
          await proceed.promise
          if (sourceResult === 'unavailable') return { kind: 'unavailable' }
          const declaration = w.command('one').declarations[0]!
          declaration.reference.digest = 'b'.repeat(64)
          return { kind: 'definition', declaration }
        },
      },
    })
    const pending = loser.registrar.contribute(w.context, w.command('one'))
    await started.promise
    const competing = w.command('one')
    competing.generation = 'other-generation'
    const winner = await w.services().registrar.contribute(w.context, competing)
    proceed.resolve()
    expect(await pending).toEqual({ kind: 'conflict', reason: 'operation' })
    expect(winner).toMatchObject({
      kind: 'registered',
      contributions: [{ contribution: { generation: 'other-generation' } }],
    })
  },
)

it('preserves unknown when a late source failure cannot observe a concurrent commit', async () => {
  const w = await setup()
  const storage = w.activation.storage
  const started = Promise.withResolvers<void>(),
    proceed = Promise.withResolvers<void>()
  let blind = false
  const waiting = w.services({
    storage: {
      ...storage,
      async read(request) {
        if (blind && request.handler === 'governance.operation')
          throw new Error('original-operation observation offline')
        return storage.read(request)
      },
    },
    source: {
      async resolve() {
        started.resolve()
        await proceed.promise
        return { kind: 'unavailable' }
      },
    },
  })
  const pending = waiting.registrar.contribute(w.context, w.command('one'))
  await started.promise
  const winner = await w.services().registrar.contribute(w.context, w.command('one'))
  blind = true
  proceed.resolve()
  expect(await pending).toEqual({ kind: 'unknown', operation: w.binding('one').ref })
  expect(winner).toMatchObject({ kind: 'registered' })
  expect(await w.services().sql.observe(w.binding('one'))).toMatchObject({
    record: { state: 'committed' },
  })
})

it.each(['accepted', 'submitted'] as const)(
  'preserves unknown when a late source failure observes a concurrent %s operation',
  async phase => {
    const w = await setup()
    const sourceStarted = Promise.withResolvers<void>(),
      sourceProceed = Promise.withResolvers<void>(),
      writeStarted = Promise.withResolvers<void>(),
      writeProceed = Promise.withResolvers<void>()
    const waiting = w.services({
      source: {
        async resolve() {
          sourceStarted.resolve()
          await sourceProceed.promise
          return { kind: 'unavailable' }
        },
      },
    })
    const storage = w.activation.storage
    const writing = w.services({
      storage: {
        ...storage,
        async commit(envelope) {
          const result = await storage.commit(envelope)
          const stage = phase === 'accepted' ? 'accept' : 'submit'
          if (envelope.identity.operation === 'governance.meta.' + stage) {
            writeStarted.resolve()
            await writeProceed.promise
          }
          return result
        },
      },
    })
    const pending = waiting.registrar.contribute(w.context, w.command('one'))
    await sourceStarted.promise
    const winner = writing.registrar.contribute(w.context, w.command('one'))
    await writeStarted.promise
    const observation = await waiting.sql.observe(w.binding('one'))
    sourceProceed.resolve()
    const reply = await pending
    writeProceed.resolve()
    const committed = await winner
    expect(observation).toMatchObject({ kind: 'found', record: { state: phase } })
    expect(reply).toEqual({ kind: 'unknown', operation: w.binding('one').ref })
    expect(committed).toMatchObject({ kind: 'registered' })
  },
)

it('keeps sibling leases independent and rejects a stale exact reference', async () => {
  const w = await setup()
  const { registrar, sql } = w.services()
  const first = await registrar.contribute(w.context, w.command('one'))
  const second = await registrar.contribute(w.context, w.command('two'))
  if (first.kind !== 'registered' || second.kind !== 'registered')
    throw new Error('fixture registrations')
  expect(leaseOf(first).registrationId).not.toBe(leaseOf(second).registrationId)
  expect(
    await registrar.withdraw(w.context, {
      operationId: 'wrong',
      contribution: { ...leaseOf(first), generation: 'wrong' },
    }),
  ).toEqual({ kind: 'denied' })
  expect(
    await registrar.withdraw(w.context, {
      operationId: 'release',
      contribution: leaseOf(first),
    }),
  ).toMatchObject({ kind: 'released' })
  expect(await sql.contributions([leaseOf(first)], w.principalRef)).toMatchObject({
    contributions: [{ state: 'released' }],
  })
  expect(await sql.contributions([leaseOf(second)], w.principalRef)).toMatchObject({
    contributions: [{ state: 'active' }],
  })
  expect(await sql.contributions([leaseOf(second)], 'someone-else')).toEqual({ kind: 'denied' })
  expect(
    await sql.contributions([{ ...leaseOf(second), registrationId: 'missing' }], w.principalRef),
  ).toEqual({ kind: 'denied' })
  const elsewhere = { ...leaseOf(second), scope: { ...w.scope, deploymentId: 'elsewhere' } }
  expect(await sql.contributions([leaseOf(first), elsewhere], w.principalRef)).toEqual({
    kind: 'denied',
  })
})

it('answers a read naming a lease of another tenant as unavailable, alone or among its own', async () => {
  const w = await setup()
  const { registrar, sql } = w.services()
  const registered = await registrar.contribute(w.context, w.command('one'))
  if (registered.kind !== 'registered') throw new Error('fixture registration')
  const own = leaseOf(registered)
  const tenantRef = JSON.stringify({
    ...JSON.parse(own.scope.tenantRef),
    account: 'acc_00000000000000000000000003',
  })
  expect(tenantRef).not.toBe(own.scope.tenantRef)
  const visibility = { kind: 'tenant' as const, tenantRef }
  const foreign = { ...own, scope: { ...own.scope, tenantRef, visibility } }
  const unavailable = { kind: 'unavailable', owner: 'sql-coordination' }
  expect(await sql.contributions([foreign], w.principalRef)).toEqual(unavailable)
  expect(await sql.contributions([own, foreign], w.principalRef)).toEqual(unavailable)
  expect(await sql.contributions([own], w.principalRef)).toMatchObject({
    kind: 'found',
    contributions: [{ contribution: own, state: 'active' }],
  })
})

it('reauthorizes original-result disclosure after real membership revocation', async () => {
  const w = await setup()
  const { registrar, sql } = w.services()
  expect(await registrar.contribute(w.context, w.command('one'))).toMatchObject({
    kind: 'registered',
  })
  expect(await w.remove()).toMatchObject({ kind: 'succeeded' })
  expect(await registrar.contribute(w.context, w.command('one'))).toEqual({ kind: 'denied' })
  expect(await sql.observe(w.binding('one'))).toMatchObject({ record: { state: 'committed' } })
})

it('retains original success across Worker reopen and projects old epochs as released', async () => {
  const w = await setup()
  const first = await w.services().registrar.contribute(w.context, w.command('one'))
  expect(first).toMatchObject({ kind: 'registered', contributions: [{ state: 'active' }] })
  if (first.kind !== 'registered') throw new Error(JSON.stringify(first))
  await w.reopen()
  w.setSourceAvailable(false)
  expect(await w.services().registrar.contribute(w.context, w.command('one'))).toEqual(first)
  expect(
    await w.activation.control({
      kind: 'bootstrap',
      input: { scope: w.scope, epoch: 'second', previousEpoch: 'first' },
    }),
  ).toMatchObject({ kind: 'opened' })
  const current = w.services({ epoch: 'second' })
  expect(await current.registrar.contribute(w.context, w.command('one'))).toEqual({
    ...first,
    contributions: [{ contribution: leaseOf(first), state: 'released' }],
  })
  expect(await current.sql.observe(w.binding('one'))).toMatchObject({
    record: { result: { contributions: [{ state: 'active' }] } },
  })
})

it('uses a saved submit recipe despite an offline source and changed current combination', async () => {
  const w = await setup()
  const storage = w.activation.storage
  let block = true
  const wrapped: SqlStorage = {
    ...storage,
    commit: async envelope =>
      block && envelope.identity.operation === 'governance.meta.submit'
        ? { kind: 'unknown', identity: envelope.identity, diagnostic: null }
        : storage.commit(envelope),
  }
  const initial = w.services({ storage: wrapped })
  expect(await initial.registrar.contribute(w.context, w.command('one'))).toMatchObject({
    kind: 'unknown',
  })
  expect(await initial.sql.readStage(w.binding('one'), 'submit')).toMatchObject({ kind: 'stored' })
  expect(await initial.sql.observe(w.binding('one'))).toMatchObject({
    record: { state: 'accepted', execution: null },
    standing: { kind: 'held' },
  })
  block = false
  w.setSourceAvailable(false)
  const resumed = w.services({
    storage: wrapped,
    mutation: { combinationVersion: 'different-current/2', manifestDigest: '0'.repeat(64) },
  })
  expect(await resumed.registrar.contribute(w.context, w.command('one'))).toMatchObject({
    kind: 'registered',
  })
  expect(w.sourceReads).toBe(1)
})

it('recognizes a committed operation after losing both apply reply and immediate observation', async () => {
  const w = await setup()
  const storage = w.activation.storage
  let blind = false
  const wrapped: SqlStorage = {
    ...storage,
    async commit(envelope) {
      const result = await storage.commit(envelope)
      if (envelope.identity.operation === 'governance.apply.contribute') {
        blind = true
        throw new Error('lost committed reply')
      }
      return result
    },
    async read(request) {
      if (blind && request.handler === 'governance.operation')
        throw new Error('observation offline')
      return storage.read(request)
    },
  }
  const first = w.services({ storage: wrapped })
  expect(await first.registrar.contribute(w.context, w.command('one'))).toMatchObject({
    kind: 'unknown',
  })
  expect(await w.services().sql.observe(w.binding('one'))).toMatchObject({
    record: { state: 'committed' },
  })
  blind = false
  w.setSourceAvailable(false)
  expect(await first.registrar.contribute(w.context, w.command('one'))).toMatchObject({
    kind: 'registered',
  })
  expect(w.sourceReads).toBe(1)
})

it('stops before acceptance while a declaration source is pending and does not close shared storage', async () => {
  const w = await setup()
  const started = Promise.withResolvers<void>(),
    proceed = Promise.withResolvers<void>()
  const service = w.services({
    source: {
      async resolve() {
        started.resolve()
        await proceed.promise
        return { kind: 'definition', declaration: w.command('one').declarations[0]! }
      },
    },
  })
  const pending = service.registrar.contribute(w.context, w.command('one'))
  await started.promise
  service.registrar.stopAccepting()
  proceed.resolve()
  expect(await pending).toEqual({ kind: 'unavailable', owner: 'governance-provider' })
  expect(await service.sql.observe(w.binding('one'))).toEqual({ kind: 'absent' })
  expect(await service.registrar.contribute(w.context, w.command('two'))).toEqual({
    kind: 'unavailable',
    owner: 'governance-provider',
  })
  expect(await w.services().registrar.contribute(w.context, w.command('two'))).toMatchObject({
    kind: 'registered',
  })
})

it('seals an accepted operation if ingress stops while acceptance is in flight', async () => {
  const w = await setup()
  const storage = w.activation.storage
  let stop: () => void = () => {
    throw new Error('fixture not installed')
  }
  const wrapped: SqlStorage = {
    ...storage,
    async commit(envelope) {
      const result = await storage.commit(envelope)
      if (envelope.identity.operation === 'governance.meta.accept') stop()
      return result
    },
  }
  const service = w.services({ storage: wrapped })
  stop = () => service.registrar.stopAccepting()
  expect(await service.registrar.contribute(w.context, w.command('one'))).toEqual({
    kind: 'conflict',
    reason: 'basis',
  })
  expect(await service.sql.observe(w.binding('one'))).toMatchObject({
    record: { state: 'aborted', execution: null },
    standing: null,
  })
})

it('rejects a membership revoked during source verification and leaves recoverable custody', async () => {
  const w = await setup()
  const started = Promise.withResolvers<void>(),
    proceed = Promise.withResolvers<void>()
  const service = w.services({
    source: {
      async resolve() {
        started.resolve()
        await proceed.promise
        return { kind: 'definition', declaration: w.command('one').declarations[0]! }
      },
    },
  })
  const pending = service.registrar.contribute(w.context, w.command('one'))
  await started.promise
  expect(await w.remove()).toMatchObject({ kind: 'succeeded' })
  proceed.resolve()
  expect(await pending).toEqual({ kind: 'denied' })
  expect(await service.sql.observe(w.binding('one'))).toMatchObject({
    record: { state: 'accepted' },
    standing: { kind: 'requested' },
  })
  expect(await service.standing.settle(w.binding('one'))).toMatchObject({
    kind: 'settled',
    outcome: 'aborted',
  })
})

it('does not erase known business success when settlement temporarily throws', async () => {
  const w = await setup()
  const service = w.services()
  const settle = vi
    .spyOn(service.standing, 'settle')
    .mockRejectedValueOnce(new Error('source offline'))
  expect(await service.registrar.contribute(w.context, w.command('one'))).toMatchObject({
    kind: 'registered',
  })
  expect(await service.sql.observe(w.binding('one'))).toMatchObject({
    record: { state: 'committed' },
    standing: { kind: 'held' },
  })
  settle.mockRestore()
  expect(await service.standing.settle(w.binding('one'))).toMatchObject({
    kind: 'settled',
    outcome: 'committed',
  })
})

it('freezes the complete command before an asynchronous source call', async () => {
  const w = await setup()
  const command = w.command('one')
  const started = Promise.withResolvers<void>(),
    proceed = Promise.withResolvers<void>()
  const service = w.services({
    source: {
      async resolve() {
        started.resolve()
        await proceed.promise
        return { kind: 'definition', declaration: w.command('one').declarations[0]! }
      },
    },
  })
  const result = service.registrar.contribute(w.context, command)
  await started.promise
  command.generation = 'changed'
  command.declarations[0]!.reference.digest = 'f'.repeat(64)
  proceed.resolve()
  expect(await result).toMatchObject({
    kind: 'registered',
    contributions: [{ contribution: { generation: 'generation-1' } }],
  })
  expect(await service.sql.observe(w.binding('one'))).toMatchObject({
    record: { state: 'committed' },
  })
})

it('denies copied principals and foreign scopes before saving an operation', async () => {
  const w = await setup()
  const { registrar, sql } = w.services()
  expect(
    await registrar.contribute(access({ ...w.principal }, w.principal.tenant), w.command('one')),
  ).toEqual({ kind: 'denied' })
  const foreign = w.command('one')
  foreign.scope = { ...foreign.scope, logicalServiceId: 'foreign' }
  expect(await registrar.contribute(w.context, foreign)).toEqual({ kind: 'denied' })
  expect(await sql.observe(w.binding('one'))).toEqual({ kind: 'absent' })
})

it('seals old pending work after an epoch change instead of rebuilding it under the new authority', async () => {
  const w = await setup()
  const storage = w.activation.storage
  let blocked = true
  const wrapped: SqlStorage = {
    ...storage,
    commit: async envelope =>
      blocked && envelope.identity.operation === 'governance.meta.submit'
        ? { kind: 'unknown', identity: envelope.identity, diagnostic: null }
        : storage.commit(envelope),
  }
  const old = w.services({ storage: wrapped })
  expect(await old.registrar.contribute(w.context, w.command('one'))).toMatchObject({
    kind: 'unknown',
  })
  expect(
    await w.activation.control({
      kind: 'bootstrap',
      input: { scope: w.scope, epoch: 'second', previousEpoch: 'first' },
    }),
  ).toMatchObject({ kind: 'opened' })
  blocked = false
  w.setSourceAvailable(false)
  const replacement = w.services({ epoch: 'second' })
  expect(await replacement.registrar.contribute(w.context, w.command('one'))).toEqual({
    kind: 'conflict',
    reason: 'basis',
  })
  expect(await replacement.sql.observe(w.binding('one'))).toMatchObject({
    record: { state: 'aborted', epoch: 'first', execution: null },
    standing: { kind: 'settled', outcome: 'aborted' },
  })
  await old.sql.send(w.binding('one'), 'submit')
  expect(await replacement.sql.observe(w.binding('one'))).toMatchObject({
    record: { state: 'aborted', execution: null },
  })
  expect(w.sourceReads).toBe(1)
})
