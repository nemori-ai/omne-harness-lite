// @module-tag slow
// Opens a real SQLite storage with its worker threads for every case.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Dispatch } from '@omne-harness/dispatch-contract'
import { DispatchPolicyError } from '@omne-harness/dispatch-local'
import {
  ASK,
  PARENT,
  T1,
  T2,
  ctx,
  fakePorts,
  heldReads,
  openApplication,
  policy,
  settled,
  turns,
} from './fixture.ts'
import { openSqlWorld, type SqlWorld } from './storage/world.ts'

const worlds: SqlWorld[] = []
afterEach(async () => {
  await Promise.all(worlds.splice(0).map(world => world.close()))
})
async function world(): Promise<SqlWorld> {
  const opened = await openSqlWorld()
  worlds.push(opened)
  return opened
}

function done(
  outcome: Awaited<
    ReturnType<
      Awaited<ReturnType<typeof openApplication>>['application']['dispatching']['dispatch']
    >
  >,
): Dispatch {
  if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
  return outcome.value
}

const stored = async (sql: SqlWorld, id: Dispatch['id']) => {
  const read = await sql.store.dispatch(T1, id)
  if (read.kind !== 'read' || read.value === null) throw new Error('the dispatch is not stored')
  return read.value
}

describe('the registry is in the storage of the tenant, and reconciliation goes on after a rebuild', () => {
  it('takes up, at its start, each of the four kinds of dispatch a stopped process left unfinished', async () => {
    const sql = await world()
    const ports = fakePorts()
    const first = await openApplication(sql, ports)
    const { dispatching } = first.application

    ports.sessions.createNext('unknown')
    const accepted = done(await dispatching.dispatch(ctx(), ASK))
    const started = done(await dispatching.dispatch(ctx(), { ...ASK, call: 'call-2' }))
    const reported = done(await dispatching.dispatch(ctx(), { ...ASK, call: 'call-3' }))
    ports.waits.unreadable(true)
    await dispatching.report(ctx(reported.session), 'the report')
    const withdrawn = done(await dispatching.dispatch(ctx(), { ...ASK, call: 'call-4' }))
    ports.sessions.cancelAnswers('requested')
    await dispatching.withdraw(ctx(), withdrawn.id)
    expect([
      (await stored(sql, accepted.id)).state,
      (await stored(sql, started.id)).state,
      (await stored(sql, reported.id)).delivery,
      (await stored(sql, withdrawn.id)).stop,
    ]).toEqual(['accepted', 'started', { kind: 'pending' }, 'requested'])
    await first.application.close()

    ports.waits.unreadable(false)
    ports.sessions.cancelAnswers('stopped')
    ports.sessions.fate(started.session, { kind: 'ended', reply: 'all done' })
    const second = await openApplication(sql, ports)
    expect(await stored(sql, accepted.id)).toMatchObject({ state: 'started' })
    expect(await stored(sql, started.id)).toMatchObject({
      state: 'reported',
      report: { text: 'all done', origin: 'final-reply' },
      delivery: { kind: 'delivered', to: 'result' },
    })
    expect(await stored(sql, reported.id)).toMatchObject({
      delivery: { kind: 'delivered', to: 'result' },
    })
    expect(await stored(sql, withdrawn.id)).toMatchObject({
      state: 'withdrawn',
      stop: 'confirmed',
      delivery: { kind: 'delivered', to: 'result' },
    })
    expect(ports.sessions.created.map(item => item.creation.session)).toEqual([
      started.session,
      reported.session,
      withdrawn.session,
      accepted.session,
    ])
    await second.application.close()
  })

  it('takes up what was left only in the process that owns the tenant', async () => {
    const sql = await world()
    const ports = fakePorts()
    const first = await openApplication(sql, ports)
    ports.sessions.createNext('unknown')
    const accepted = done(await first.application.dispatching.dispatch(ctx(), ASK))
    expect((await stored(sql, accepted.id)).state).toBe('accepted')
    await first.application.close()

    const theirs = fakePorts()
    const elsewhere = await openApplication(sql, theirs, {
      ports: { ...theirs, owns: () => Promise.resolve(false) },
    })
    await elsewhere.application.scan()
    await elsewhere.application.reconciling.reconcile(T1)
    expect((await stored(sql, accepted.id)).state).toBe('accepted')
    expect(theirs.sessions.created).toEqual([])

    const mine = fakePorts()
    const here = await openApplication(sql, mine, {
      ports: { ...mine, owns: () => Promise.resolve(true) },
    })
    expect((await stored(sql, accepted.id)).state).toBe('started')
    expect(mine.sessions.created.map(item => item.creation.session)).toEqual([accepted.session])
    await elsewhere.application.close()
    await here.application.close()
  })

  it('scans nothing while the tenants are not known, and scans on its interval afterwards', async () => {
    const sql = await world()
    const ports = fakePorts()
    const seed = await openApplication(sql, ports)
    ports.sessions.createNext('unknown')
    const accepted = done(await seed.application.dispatching.dispatch(ctx(), ASK))
    await seed.application.close()

    let known = false
    const { application, manual } = await openApplication(sql, ports, {
      sql: {
        storage: sql.storage,
        bind: tenant => sql.bind(tenant),
        tenants: async () => (known ? [T1] : null),
      },
    })
    expect((await stored(sql, accepted.id)).state).toBe('accepted')
    expect(manual.delays()).toEqual([60_000])
    known = true
    expect(manual.fire(60_000)).toBe(1)
    await vi.waitFor(async () => expect((await stored(sql, accepted.id)).state).toBe('started'))
    expect(manual.delays()).toEqual([60_000])
    await application.close()
  })

  it('reads the registry of a tenant with nothing unfinished once, and again only after something was done there', async () => {
    const sql = await world()
    const ports = fakePorts()
    let reads = 0
    const storage = new Proxy(sql.storage, {
      get(target, key, receiver) {
        if (key !== 'read') return Reflect.get(target, key, receiver) as unknown
        return (...args: Parameters<typeof target.read>) => {
          reads += 1
          return target.read(...args)
        }
      },
    })
    const { application, manual } = await openApplication(sql, ports, {
      sql: { storage, bind: tenant => sql.bind(tenant), tenants: async () => [T1] },
    })
    const round = async () => {
      const before = reads
      expect(manual.fire(60_000)).toBe(1)
      await settled()
      return reads - before
    }
    expect(reads).toBe(1)
    expect([await round(), await round(), await round()]).toEqual([0, 0, 0])
    ports.sessions.createNext('unknown')
    done(await application.dispatching.dispatch(ctx(), ASK))
    expect(await round()).toBeGreaterThan(0)
    expect(await round()).toBeGreaterThan(0)
    await application.close()
  })

  it('reads the tenant again when a dispatch was made while the pass that found nothing was still reading', async () => {
    const sql = await world()
    const ports = fakePorts()
    let held: Promise<void> | null = null
    let reads = 0
    const storage = new Proxy(sql.storage, {
      get(target, key, receiver) {
        if (key !== 'read') return Reflect.get(target, key, receiver) as unknown
        return async (...args: Parameters<typeof target.read>) => {
          reads += 1
          const answer = await target.read(...args)
          const gate = held
          held = null
          await gate
          return answer
        }
      },
    })
    const { application, manual } = await openApplication(sql, ports, {
      sql: { storage, bind: tenant => sql.bind(tenant), tenants: async () => [T1] },
    })
    const gate = Promise.withResolvers<void>()
    held = gate.promise
    expect(manual.fire(60_000)).toBe(1)
    await settled()
    ports.sessions.createNext('unknown')
    const making = application.dispatching.dispatch(ctx(), ASK)
    await settled()
    gate.resolve()
    const made = done(await making)
    await settled()
    const before = reads
    expect(manual.fire(60_000)).toBe(1)
    await vi.waitFor(async () => expect((await stored(sql, made.id)).state).toBe('started'))
    expect(reads).toBeGreaterThan(before)
    await application.close()
  })

  it('starts no second look while one still runs, however many intervals pass, and looks again after it', async () => {
    const sql = await world()
    const reads = heldReads(sql)
    const tenants = async () => [T1, T2]
    const { application, manual } = await openApplication(sql, fakePorts(), {
      sql: { storage: reads.storage, bind: tenant => sql.bind(tenant), tenants },
    })
    await application.dispatching.show(ctx(), 'none' as Dispatch['id'])
    reads.hold(T1)
    const before = reads.seen.started
    for (let interval = 0; interval < 61; interval += 1) {
      manual.fire(60_000)
      await turns()
    }
    expect(reads.seen.most).toBe(1)
    expect(reads.seen.started - before).toBe(2)
    reads.letGo()
    await settled()
    await application.dispatching.show(ctx(), 'none' as Dispatch['id'])
    const after = reads.seen.started
    manual.fire(60_000)
    await settled()
    expect(reads.seen.started - after).toBe(2)
    await application.close()
  })

  it('goes on looking when a look failed', async () => {
    const sql = await world()
    const reported: unknown[] = []
    let asked = 0
    const tenants = async () => {
      asked += 1
      if (asked === 2) throw new Error('no tenants now')
      return [T1]
    }
    const { application, manual } = await openApplication(sql, fakePorts(), {
      sql: { storage: sql.storage, bind: tenant => sql.bind(tenant), tenants },
      report: error => void reported.push(error),
    })
    manual.fire(60_000)
    await settled()
    expect(reported).toHaveLength(1)
    manual.fire(60_000)
    await settled()
    expect(asked).toBe(3)
    await application.close()
  })

  it('settles a tenant one pass at a time: asked twice while a pass runs, it does one more after it', async () => {
    const sql = await world()
    const reads = heldReads(sql)
    const { application } = await openApplication(sql, fakePorts(), {
      sql: { storage: reads.storage, bind: tenant => sql.bind(tenant), tenants: async () => [T1] },
    })
    const { reconcile } = application.reconciling
    reads.hold(T1)
    const before = reads.seen.started
    const asked = [reconcile(T1), reconcile(T1), reconcile(T1)]
    await turns()
    expect(reads.seen.started - before).toBe(1)
    reads.letGo()
    await Promise.all(asked)
    expect(reads.seen.started - before).toBe(2)
    expect(reads.seen.most).toBe(1)
    await reconcile(T1)
    expect(reads.seen.started - before).toBe(3)
    await application.close()
  })

  it('settles a tenant again after a pass that failed, for who asked while it ran and for who asks later', async () => {
    const sql = await world()
    const reads = heldReads(sql)
    const first = Promise.withResolvers<boolean>()
    let asked = 0
    const owns = () => {
      asked += 1
      return asked === 1 ? first.promise : Promise.resolve(true)
    }
    const { application } = await openApplication(
      sql,
      { ...fakePorts(), owns },
      {
        sql: {
          storage: reads.storage,
          bind: tenant => sql.bind(tenant),
          tenants: async () => [T1],
        },
      },
    )
    const { reconcile } = application.reconciling
    const before = reads.seen.started
    const failing = expect(reconcile(T1)).rejects.toThrow('no hands now')
    const meanwhile = [reconcile(T1), reconcile(T1)]
    first.reject(new Error('no hands now'))
    await failing
    await Promise.all(meanwhile)
    expect(reads.seen.started - before).toBe(1)
    await reconcile(T1)
    expect(reads.seen.started - before).toBe(2)
    await application.close()
  })

  it('closing waits for the pass that runs and starts none of those asked for after it', async () => {
    const sql = await world()
    const reads = heldReads(sql)
    const { application } = await openApplication(sql, fakePorts(), {
      sql: { storage: reads.storage, bind: tenant => sql.bind(tenant), tenants: async () => [T1] },
    })
    reads.hold(T1)
    const before = reads.seen.started
    const asked = [application.reconciling.reconcile(T1), application.reconciling.reconcile(T1)]
    let closed = false
    const closing = application.close().then(() => void (closed = true))
    await settled()
    expect(closed).toBe(false)
    reads.letGo()
    await Promise.all([...asked, closing])
    expect(reads.seen.started - before).toBe(1)
  })

  it('answers a change with one pass for its tenant, however many wake-ups came', async () => {
    const sql = await world()
    const ports = fakePorts()
    const { application, manual } = await openApplication(sql, ports)
    const first = done(await application.dispatching.dispatch(ctx(), ASK))
    done(await application.dispatching.dispatch(ctx(), { ...ASK, call: 'call-2' }))
    expect(manual.delays()).toEqual([0, 60_000])
    ports.sessions.fate(first.session, { kind: 'ended', reply: 'all done' })
    expect(manual.fire(0)).toBe(1)
    await vi.waitFor(async () => expect((await stored(sql, first.id)).state).toBe('reported'))
    await application.close()
  })
})

describe('the lifecycle of the provider', () => {
  it('refuses to load with a policy that is missing a value', async () => {
    const sql = await world()
    await expect(
      openApplication(sql, fakePorts(), { policy: { maxOpen: 4 } }),
    ).rejects.toBeInstanceOf(DispatchPolicyError)
  })

  it('takes the limit of open dispatches from its policy', async () => {
    const sql = await world()
    const { application } = await openApplication(sql, fakePorts(), {
      policy: policy({ maxOpen: 1 }),
    })
    done(await application.dispatching.dispatch(ctx(), ASK))
    expect(await application.dispatching.dispatch(ctx(), { ...ASK, call: 'call-2' })).toEqual({
      kind: 'refused',
      reason: 'too-many-open',
    })
    await application.close()
  })

  it('when it is unloaded: admits nothing new, cancels no dispatch, archives no session, and keeps the registry', async () => {
    const sql = await world()
    const ports = fakePorts()
    const { application, manual } = await openApplication(sql, ports)
    const dispatch = done(await application.dispatching.dispatch(ctx(), ASK))
    await application.close()
    await application.close()

    expect(await application.dispatching.dispatch(ctx(), { ...ASK, call: 'call-2' })).toEqual({
      kind: 'basis-unavailable',
    })
    expect(await application.dispatching.show(ctx(), dispatch.id)).toEqual({
      kind: 'basis-unavailable',
    })
    expect(
      await application.dispatching.message(ctx(), { to: PARENT, text: 'hi', id: 'm' }),
    ).toEqual({ kind: 'basis-unavailable' })
    expect(await application.reconciling.reconcile(T1)).toBe('unavailable')
    expect(await application.reconciling.dispatcherArchived(T1, PARENT)).toBe('unavailable')
    expect(await application.reconciling.callClosed(T1, dispatch.call, 'withdrawn')).toBe(
      'unavailable',
    )
    await expect(application.reconciling.advance(T1, dispatch.id)).resolves.toBeUndefined()
    expect(manual.delays().includes(60_000)).toBe(false)
    expect(manual.fire(0)).toBeLessThanOrEqual(1)
    await settled()

    expect(ports.sessions.cancelled).toEqual([])
    expect(await stored(sql, dispatch.id)).toMatchObject({ state: 'started' })
    expect(ports.sessions.created).toHaveLength(1)
  })

  it('lets an operation in flight end before the unload is over', async () => {
    const sql = await world()
    const ports = fakePorts()
    const { application } = await openApplication(sql, ports)
    const flying = application.dispatching.dispatch(ctx(), ASK)
    const closing = application.close()
    const [outcome] = await Promise.all([flying, closing])
    expect(outcome).toMatchObject({ kind: 'done', value: { state: 'started' } })
  })
})

describe('the event of a report is owed in the storage until a teller takes it', () => {
  it('keeps an event a stopped process did not tell across a reopened database, and tells it at the next start', async () => {
    const first = await openSqlWorld()
    const ports = fakePorts()
    const before = await openApplication(first, ports)
    const reported = done(await before.application.dispatching.dispatch(ctx(), ASK))
    await before.application.dispatching.report(ctx(reported.session), 'the report')
    await before.application.close()
    await first.close()

    const reopened = await openSqlWorld({ root: first.root })
    worlds.push(reopened)
    expect((await stored(reopened, reported.id)).notice).toBe('pending')
    const told: string[] = []
    const reports = {
      told: async (dispatch: Dispatch) => {
        told.push(`${dispatch.id}:${dispatch.state}`)
        return { kind: 'taken' } as const
      },
    }
    const after = await openApplication(reopened, ports, { ports: { ...ports, reports } })
    expect({ notice: (await stored(reopened, reported.id)).notice, told }).toEqual({
      notice: 'taken',
      told: [`${reported.id}:reported`],
    })
    await after.application.close()
  })
})
