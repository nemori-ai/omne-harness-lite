// @module-tag slow
// Opens a real SQLite storage with its worker threads.
import { afterEach, describe, expect, it } from 'vitest'
import { createGoalLocalApplication, GoalPolicyError } from '@omne-harness/goal-local'
import {
  CHECKED,
  examined,
  fakePorts,
  heldReads,
  openApplication,
  optionsOf,
  OWNER,
  KEY,
  SESSION,
  SET,
  settled,
  SNAKE,
  T1,
  turns,
} from './fixture.ts'
import { openSqlWorld, type SqlWorld } from './storage/world.ts'

describe('the local provider', () => {
  const open: SqlWorld[] = []
  const world = async () => {
    const opened = await openSqlWorld()
    open.push(opened)
    return opened
  }
  afterEach(async () => {
    await Promise.all(open.splice(0).map(entry => entry.close()))
  })

  it('refuses to load on a policy that is missing or invalid', async () => {
    const { options } = optionsOf(await world(), fakePorts(), { policy: {} })
    await expect(createGoalLocalApplication(options)).rejects.toBeInstanceOf(GoalPolicyError)
  })

  it('keeps a goal across a restart: the state is in the store, not in the running object', async () => {
    const sql = await world()
    const ports = fakePorts()
    const first = await openApplication(sql, ports)
    const set = await first.application.goals.write(OWNER, SET)
    expect(set).toMatchObject({ kind: 'done', value: { state: { status: 'active', revision: 1 } } })
    await first.application.close()
    const second = await openApplication(sql, ports)
    expect(await second.application.goals.read(OWNER, SESSION)).toMatchObject({
      kind: 'done',
      value: { state: { status: 'active', revision: 1 }, history: [{ operation: 'op-1' }] },
    })
    expect(await second.application.goals.write(OWNER, SET)).toMatchObject({ recalled: true })
    await second.application.close()
  })

  it('makes up a reminder nobody knows the fate of: on the wake-up, and on the scan at start', async () => {
    const sql = await world()
    const ports = fakePorts()
    const { woken } = ports.sessions
    ports.sessions.sendNext('unknown')
    const first = await openApplication(sql, ports)
    await first.application.goals.write(OWNER, SET)
    expect(await sql.store.owing(T1)).toMatchObject({ kind: 'read', value: [{ session: SESSION }] })
    first.manual.fire()
    await settled()
    expect(new Set(woken.map(wake => wake.request))).toEqual(new Set(['start/1/1']))
    expect(woken.length).toBeGreaterThan(1)
    expect(await sql.store.owing(T1)).toEqual({ kind: 'read', value: [] })

    await first.application.goals.command(OWNER, { session: SESSION, command: { kind: 'pause' } })
    ports.sessions.sendNext('unknown')
    await first.application.goals.command(OWNER, { session: SESSION, command: { kind: 'resume' } })
    await first.application.close()
    const sent = woken.length
    expect(await sql.store.owing(T1)).toMatchObject({
      kind: 'read',
      value: [{ wake: { kind: 'resume' } }],
    })
    const second = await openApplication(sql, ports)
    expect(woken).toHaveLength(sent + 1)
    expect(woken.at(-1)).toMatchObject({ kind: 'resume', session: SESSION })
    expect(await sql.store.owing(T1)).toEqual({ kind: 'read', value: [] })
    await second.application.close()
  })

  it('settles what a goal owes only in the process that owns the tenant', async () => {
    const sql = await world()
    const theirs = fakePorts()
    const mine = fakePorts()
    theirs.sessions.sendNext('unknown')
    const other = optionsOf(sql, theirs, {
      ports: { ...theirs, owns: () => Promise.resolve(false) },
    })
    const elsewhere = await createGoalLocalApplication(other.options)
    await elsewhere.goals.write(OWNER, SET)
    const sentThere = theirs.sessions.woken.length
    expect(await sql.store.owing(T1)).toMatchObject({ kind: 'read', value: [{ session: SESSION }] })
    other.manual.fire()
    await settled()
    await elsewhere.scan()
    expect(theirs.sessions.woken).toHaveLength(sentThere)
    expect(await sql.store.owing(T1)).toMatchObject({ kind: 'read', value: [{ session: SESSION }] })

    const owning = optionsOf(sql, mine, { ports: { ...mine, owns: () => Promise.resolve(true) } })
    const here = await createGoalLocalApplication(owning.options)
    expect(mine.sessions.woken.map(wake => wake.request)).toEqual(['start/1/1'])
    expect(await sql.store.owing(T1)).toEqual({ kind: 'read', value: [] })
    await elsewhere.close()
    await here.close()
  })

  it('hands a batch over only in the process that owns the tenant: a write elsewhere leaves it owed', async () => {
    const sql = await world()
    const theirs = examined(fakePorts())
    const mine = examined(fakePorts())
    const other = optionsOf(sql, theirs, {
      ports: { ...theirs, owns: () => Promise.resolve(false) },
    })
    const elsewhere = await createGoalLocalApplication(other.options)
    await elsewhere.goals.write(OWNER, { ...SET, proposal: { kind: 'set', draft: SNAKE } })
    const ended = await elsewhere.checking.observe({ tenant: T1, subject: 'check' }, CHECKED)
    expect(ended).toMatchObject({ kind: 'done', value: { kind: 'pass' } })
    expect(theirs.examining.handed).toEqual([])
    expect(await sql.store.owing(T1)).toMatchObject({ kind: 'read', value: [{ session: SESSION }] })

    const owning = optionsOf(sql, mine, { ports: { ...mine, owns: () => Promise.resolve(true) } })
    const here = await createGoalLocalApplication(owning.options)
    expect(mine.examining.handed).toHaveLength(1)
    expect(theirs.examining.handed).toEqual([])
    await elsewhere.close()
    await here.close()
  })

  it('reads the registry of a tenant that owes nothing once, and again only after something was done there', async () => {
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
    const { options, manual } = optionsOf(sql, ports, {
      sql: { storage, bind: tenant => sql.bind(tenant), tenants: async () => [T1] },
    })
    const application = await createGoalLocalApplication(options)
    const round = async () => {
      const before = reads
      manual.fire()
      await settled()
      return reads - before
    }
    // What is owed, and once as it starts, which goals are in progress.
    expect(reads).toBe(2)
    expect([await round(), await round(), await round()]).toEqual([0, 0, 0])
    ports.sessions.sendNext('unknown')
    await application.goals.write(OWNER, SET)
    expect(await round()).toBeGreaterThan(0)
    expect(await sql.store.owing(T1)).toEqual({ kind: 'read', value: [] })
    await round()
    expect(await round()).toBe(0)
    await application.close()
  })

  it('looks as it starts at every session with a goal in progress: a round that broke off while nobody listened is gone on from', async () => {
    const sql = await world()
    const ports = fakePorts()
    const before = await openApplication(sql, ports)
    await before.application.goals.write(OWNER, SET)
    await before.application.close()
    ports.sessions.breaks(SESSION, { execution: 'exec-9' })

    const { application } = await openApplication(sql, ports)
    expect(await sql.store.latest(T1, KEY)).toMatchObject({
      kind: 'read',
      value: { wake: { kind: 'again', after: { execution: 'exec-9' } } },
    })
    await application.close()
  })

  it('goes on from a round that broke off before the reminder it began on was cleared, also when the process ended in between', async () => {
    const sql = await world()
    const ports = fakePorts()
    const before = await openApplication(sql, ports)
    ports.sessions.sendNext('unknown')
    await before.application.goals.write(OWNER, SET)
    await before.application.close()
    ports.sessions.breaks(SESSION, { execution: 'exec-9' })

    const { application } = await openApplication(sql, ports)
    expect(await sql.store.latest(T1, KEY)).toMatchObject({ value: { wake: null } })
    await application.scan()
    expect(await sql.store.latest(T1, KEY)).toMatchObject({
      kind: 'read',
      value: { state: { interrupted: 1 }, wake: { after: { execution: 'exec-9' } } },
    })
    ports.sessions.looked.length = 0
    await application.scan()
    expect(ports.sessions.looked).toEqual([])
    await application.close()
  })

  it('looks again at the next pass where the news of an end could not be read, and then reads nothing more', async () => {
    const sql = await world()
    const ports = fakePorts()
    const { application, manual } = await openApplication(sql, ports)
    await application.goals.write(OWNER, SET)
    const pass = async () => {
      ports.sessions.looked.length = 0
      manual.fire()
      await settled()
      return ports.sessions.looked.length
    }
    ports.sessions.breaks(SESSION, { execution: 'exec-9' })
    ports.sessions.readable(false)
    await application.reconciling.look(T1, SESSION)
    expect(await pass()).toBe(1)
    ports.sessions.readable(true)
    expect(await pass()).toBe(1)
    expect(await sql.store.latest(T1, KEY)).toMatchObject({
      kind: 'read',
      value: { state: { interrupted: 1 } },
    })
    expect(await pass()).toBe(0)
    await application.close()
  })

  it('does not take a read that ends late for what is owed now: the reminder is still made up', async () => {
    const sql = await world()
    const ports = fakePorts()
    let hold: Promise<void> | undefined
    const storage = new Proxy(sql.storage, {
      get(target, key, receiver) {
        if (key !== 'read') return Reflect.get(target, key, receiver) as unknown
        return async (...args: Parameters<typeof target.read>) => {
          const late = hold
          hold = undefined
          const answer = await target.read(...args)
          await late
          return answer
        }
      },
    })
    const { options } = optionsOf(sql, ports, {
      sql: { storage, bind: tenant => sql.bind(tenant), tenants: async () => [T1] },
    })
    const application = await createGoalLocalApplication(options)
    await application.goals.read(OWNER, SESSION)

    const { promise, resolve: letGo } = Promise.withResolvers<void>()
    hold = promise
    const slow = application.scan()
    await settled()
    ports.sessions.sendNext('unknown')
    await application.goals.write(OWNER, SET)
    ports.sessions.sendNext('unknown')
    await application.scan()
    letGo()
    await slow
    expect(await sql.store.owing(T1)).toMatchObject({ kind: 'read', value: [{ session: SESSION }] })

    await application.scan()
    expect(await sql.store.owing(T1)).toEqual({ kind: 'read', value: [] })
    await application.close()
  })

  it('starts no second look while one still runs, however many intervals pass, and looks again after it', async () => {
    const sql = await world()
    const reads = heldReads(sql)
    const tenants = async () => [T1, 't2']
    const { options, manual } = optionsOf(sql, fakePorts(), {
      sql: { storage: reads.storage, bind: tenant => sql.bind(tenant), tenants },
    })
    const application = await createGoalLocalApplication(options)
    await application.goals.read(OWNER, SESSION)
    reads.hold(T1)
    const before = reads.seen.started
    for (let interval = 0; interval < 61; interval += 1) {
      manual.fire()
      await turns()
    }
    expect(reads.seen.most).toBe(1)
    expect(reads.seen.started - before).toBe(2)
    reads.letGo()
    await settled()
    await application.goals.read(OWNER, SESSION)
    const after = reads.seen.started
    manual.fire()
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
    const { options, manual } = optionsOf(sql, fakePorts(), {
      sql: { storage: sql.storage, bind: tenant => sql.bind(tenant), tenants },
      report: error => void reported.push(error),
    })
    const application = await createGoalLocalApplication(options)
    manual.fire()
    await settled()
    expect(reported).toHaveLength(1)
    manual.fire()
    await settled()
    expect(asked).toBe(3)
    await application.close()
  })

  it('settles a tenant one pass at a time: asked twice while a pass runs, it does one more after it', async () => {
    const sql = await world()
    const reads = heldReads(sql)
    const { options } = optionsOf(sql, fakePorts(), {
      sql: { storage: reads.storage, bind: tenant => sql.bind(tenant), tenants: async () => [T1] },
    })
    const application = await createGoalLocalApplication(options)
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
    const answers: Promise<boolean>[] = []
    const owns = () => answers.shift() ?? Promise.resolve(true)
    const { options } = optionsOf(sql, fakePorts(), {
      ports: { ...fakePorts(), owns },
      sql: { storage: reads.storage, bind: tenant => sql.bind(tenant), tenants: async () => [T1] },
    })
    const application = await createGoalLocalApplication(options)
    const { reconcile } = application.reconciling
    const before = reads.seen.started
    answers.push(first.promise)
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
    const { options } = optionsOf(sql, fakePorts(), {
      sql: { storage: reads.storage, bind: tenant => sql.bind(tenant), tenants: async () => [T1] },
    })
    const application = await createGoalLocalApplication(options)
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

  it('once closing began it admits nothing and settles no goal', async () => {
    const sql = await world()
    const { application, manual } = await openApplication(sql, fakePorts())
    await application.goals.write(OWNER, SET)
    await application.close()
    await application.close()
    expect(await application.goals.read(OWNER, SESSION)).toEqual({ kind: 'basis-unavailable' })
    await expect(application.reconciling.reconcile(T1)).resolves.toBeUndefined()
    manual.fire()
    expect(await sql.store.latest(T1, KEY)).toMatchObject({
      kind: 'read',
      value: { state: { status: 'active' } },
    })
  })

  it('scans nothing while the tenants are not known', async () => {
    const sql = await world()
    const ports = fakePorts()
    const { options } = optionsOf(sql, ports)
    const application = await createGoalLocalApplication({
      ...options,
      sql: { ...options.sql, tenants: async () => null },
    })
    await expect(application.scan()).resolves.toBeUndefined()
    await application.close()
  })
})
