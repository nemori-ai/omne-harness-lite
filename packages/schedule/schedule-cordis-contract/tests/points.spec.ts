import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { list } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type {
  ScheduleAims,
  ScheduleDelivery,
  ScheduleDeliveryCarrier,
  ScheduleNoticeSink,
  ScheduleJobExecutor,
  ScheduleProgram,
  ScheduleResultCarrier,
} from '@omne-harness/schedule-contract'
import {
  SCHEDULE_AIMS_POINT,
  SCHEDULE_CARRIERS_POINT,
  SCHEDULE_EXECUTORS_POINT,
  SCHEDULE_PROGRAMS_POINT,
  ScheduleAimsService,
  ScheduleCarriersService,
  ScheduleExecutorsService,
  ScheduleProgramsService,
  scheduleAimsKey,
  scheduleCarriersKey,
  scheduleExecutorsKey,
  scheduleProgramsKey,
} from '@omne-harness/schedule-cordis-contract/cordis'

const executor = (reason: string): ScheduleJobExecutor => ({
  check: async () => ({ kind: 'unavailable', reason }),
  start: async () => ({ kind: 'notStarted', recoverable: true, reason }),
  inspect: async () => ({ kind: 'notStarted', recoverable: true, reason }),
  requestStop: async () => ({ kind: 'confirmed' }),
})
const PUBLICATION: ScheduleResultCarrier = { kind: 'publication', ref: 'probe' }

const registersExecutor = (name: string, given: ScheduleJobExecutor) => ({
  name,
  inject: [scheduleExecutorsKey],
  apply: (ctx: Context) => ctx.scheduleExecutors.register('program', given),
})
const registersCarrier = (name: string) => ({
  name,
  inject: [scheduleCarriersKey],
  apply: (ctx: Context) => ctx.scheduleCarriers.register(PUBLICATION),
})

/** What the loader of a tenant's plugin puts: an item in the scope of that tenant. */
function tenantPuts(point: string, key: string, item: object) {
  return {
    name: `plugin at ${point}`,
    inject: ['dynamis'],
    apply(ctx: Context) {
      ctx.dynamis.put(by => [
        {
          point,
          key,
          id: '',
          scope: ['tenant', 't1'],
          rank: 0,
          digest: `${key}@${by.fiber}`,
          item,
        },
      ])
    },
  }
}

const closedFor = (root: Context, point: string) => {
  const asTenant = list(root.dynamis.registry(), point, null, ['tenant', 't1'])
  const reasons = asTenant.kind === 'read' ? asTenant.filtered.map(out => out.reason) : asTenant
  return [asTenant.kind === 'read' && asTenant.items.length, reasons]
}

async function tree() {
  const root = new Context()
  await root.plugin(DynamisService)
  const executors = await root.plugin(ScheduleExecutorsService)
  const carriers = await root.plugin(ScheduleCarriersService)
  return { root, executors, carriers }
}

describe('the registration point schedule.executors', () => {
  it('an executor is there while its plugin is loaded and gone when it unloads', async () => {
    const { root } = await tree()
    const program = executor('program')
    const fiber = await root.plugin(registersExecutor('program', program))
    expect(root.scheduleExecutors.get('program')).toBe(program)
    await fiber.dispose()
    expect(root.scheduleExecutors.get('program')).toBeUndefined()
  })

  it('is closed: an executor a tenant puts is not read', async () => {
    const { root } = await tree()
    await root.plugin(tenantPuts(SCHEDULE_EXECUTORS_POINT, 'program', executor('mine')))
    expect(root.scheduleExecutors.get('program')).toBeUndefined()
    expect(closedFor(root, SCHEDULE_EXECUTORS_POINT)).toEqual([0, ['closed']])
  })

  it('two executors of one path are both there and the path has none; withdrawing one, the other counts', async () => {
    const { root } = await tree()
    const one = await root.plugin(registersExecutor('one', executor('one')))
    const second = executor('two')
    await root.plugin(registersExecutor('two', second))
    expect(root.scheduleExecutors.get('program')).toBeUndefined()
    await one.dispose()
    expect(root.scheduleExecutors.get('program')).toBe(second)
  })

  it('the service going away takes every executor with it', async () => {
    const { root, executors } = await tree()
    await root.plugin(registersExecutor('program', executor('program')))
    await executors.dispose()
    expect(root.get(scheduleExecutorsKey)).toBeUndefined()
    const left = root.dynamis
      .registry()
      .placed.filter(each => each.point === SCHEDULE_EXECUTORS_POINT)
    expect(left).toEqual([])
  })
})

describe('the registration point schedule.carriers', () => {
  it('a carrier is there while its plugin is loaded and gone when it unloads', async () => {
    const { root } = await tree()
    const fiber = await root.plugin(registersCarrier('probe'))
    expect(root.scheduleCarriers.has(PUBLICATION)).toBe(true)
    expect(root.scheduleCarriers.has({ kind: 'publication', ref: 'other' })).toBe(false)
    await fiber.dispose()
    expect(root.scheduleCarriers.has(PUBLICATION)).toBe(false)
  })

  it('is closed: a carrier a tenant puts is not read', async () => {
    const { root } = await tree()
    await root.plugin(tenantPuts(SCHEDULE_CARRIERS_POINT, 'publication:probe', PUBLICATION))
    expect(root.scheduleCarriers.has(PUBLICATION)).toBe(false)
    expect(closedFor(root, SCHEDULE_CARRIERS_POINT)).toEqual([0, ['closed']])
  })

  it('a carrier put twice is not there; withdrawing one, the other counts', async () => {
    const { root } = await tree()
    const one = await root.plugin(registersCarrier('one'))
    await root.plugin(registersCarrier('two'))
    expect(root.scheduleCarriers.has(PUBLICATION)).toBe(false)
    await one.dispose()
    expect(root.scheduleCarriers.has(PUBLICATION)).toBe(true)
  })
})

describe('the notification carrier at schedule.carriers', () => {
  const NOTIFICATION: ScheduleResultCarrier = { kind: 'notification', ref: null }
  const sink: ScheduleNoticeSink = {
    hand: async () => ({ kind: 'unknown' }),
    query: async () => ({ kind: 'absent' }),
  }
  const registersNotices = (name: string) => ({
    name,
    inject: [scheduleCarriersKey],
    apply: (ctx: Context) => ctx.scheduleCarriers.registerNotices(sink),
  })

  it('is there with both of its functions while its row is loaded, and gone with it', async () => {
    const { root } = await tree()
    const fiber = await root.plugin(registersNotices('notices'))
    expect(root.scheduleCarriers.has(NOTIFICATION)).toBe(true)
    expect(root.scheduleCarriers.notices()).toEqual({ hand: sink.hand, query: sink.query })
    await fiber.dispose()
    expect(root.scheduleCarriers.has(NOTIFICATION)).toBe(false)
    expect(root.scheduleCarriers.notices()).toBeUndefined()
  })

  it('a carrier of kind notification put without functions is there and gives no sink', async () => {
    const { root } = await tree()
    await root.plugin({
      name: 'bare',
      inject: [scheduleCarriersKey],
      apply: (ctx: Context) => ctx.scheduleCarriers.register(NOTIFICATION),
    })
    expect(root.scheduleCarriers.has(NOTIFICATION)).toBe(true)
    expect(root.scheduleCarriers.notices()).toBeUndefined()
  })
})

describe('a carrier that takes deliveries at schedule.carriers', () => {
  const RETURN: ScheduleResultCarrier = { kind: 'return', ref: null }
  const handed: string[] = []
  const takes: ScheduleDeliveryCarrier = {
    hand: async delivery => (handed.push(`hand:${delivery.operationKey}`), { kind: 'unknown' }),
    query: async delivery => (handed.push(`query:${delivery.operationKey}`), { kind: 'absent' }),
  }
  const delivery = { operationKey: 'job-1:return' } as ScheduleDelivery

  it('hands a delivery and asks after one while its row is loaded; one without its functions, or gone, takes none', async () => {
    const { root } = await tree()
    const fiber = await root.plugin({
      name: 'return',
      inject: [scheduleCarriersKey],
      apply: (ctx: Context) => ctx.scheduleCarriers.register(RETURN, takes),
    })
    const taking = root.scheduleCarriers.delivery(RETURN)
    expect([
      root.scheduleCarriers.has(RETURN),
      await taking?.hand(delivery),
      await taking?.query(delivery),
      handed,
    ]).toEqual([
      true,
      { kind: 'unknown' },
      { kind: 'absent' },
      ['hand:job-1:return', 'query:job-1:return'],
    ])
    await fiber.dispose()
    expect(root.scheduleCarriers.delivery(RETURN)).toBeUndefined()
    await root.plugin(registersCarrier('bare'))
    expect([
      root.scheduleCarriers.has(PUBLICATION),
      root.scheduleCarriers.delivery(PUBLICATION),
    ]).toEqual([true, undefined])
  })
})

describe('the registration point schedule.programs', () => {
  const scopeOf = (tenant: string) => ['tenant', tenant]
  const program = (name: string): ScheduleProgram => ({ name, run: async () => ({ result: true }) })
  const registersProgram = (name: string, given: ScheduleProgram) => ({
    name,
    inject: [scheduleProgramsKey],
    apply: (ctx: Context) => ctx.schedulePrograms.register(given),
  })
  const tenantProgram = (tenant: string, given: ScheduleProgram, key = given.name) => ({
    name: `plugin of ${tenant}`,
    inject: ['dynamis'],
    apply(ctx: Context) {
      ctx.dynamis.put(by => [
        {
          point: SCHEDULE_PROGRAMS_POINT,
          key,
          id: '',
          scope: scopeOf(tenant),
          rank: 0,
          digest: `${key}@${by.fiber}`,
          item: given,
        },
      ])
    },
  })
  async function withPrograms() {
    const root = new Context()
    await root.plugin(DynamisService)
    const service = await root.plugin({
      name: 'schedule-programs',
      inject: ['dynamis'],
      apply: (ctx: Context) => void new ScheduleProgramsService(ctx, scopeOf),
    })
    return { root, service }
  }

  it("a tenant's program is that tenant's alone", async () => {
    const { root } = await withPrograms()
    const mine = program('notes.digest')
    await root.plugin(tenantProgram('t1', mine))
    expect(root.schedulePrograms.get('notes.digest', 't1')).toBe(mine)
    expect(root.schedulePrograms.get('notes.digest', 't2')).toBeUndefined()
    expect(root.schedulePrograms.get('notes.digest', null)).toBeUndefined()
  })

  it('a program a tenant put under another name is not the program of that name', async () => {
    const { root } = await withPrograms()
    await root.plugin(tenantProgram('t1', program('notes.other'), 'notes.digest'))
    expect(root.schedulePrograms.get('notes.digest', 't1')).toBeUndefined()
  })

  it("a program of the deployment is there for every tenant and locked against a tenant's of its name", async () => {
    const { root } = await withPrograms()
    const official = program('probe')
    await root.plugin(registersProgram('probe', official))
    await root.plugin(tenantProgram('t1', program('probe')))
    expect(root.schedulePrograms.get('probe', 't1')).toBe(official)
    expect(root.schedulePrograms.get('probe', 't2')).toBe(official)
    const asTenant = list(root.dynamis.registry(), SCHEDULE_PROGRAMS_POINT, 'probe', [
      'tenant',
      't1',
    ])
    const reasons = asTenant.kind === 'read' ? asTenant.filtered.map(out => out.reason) : asTenant
    expect(reasons).toEqual(['locked'])
  })

  it('two programs of one name in a tenant are none there, and no one else is touched; withdrawing one, the other counts', async () => {
    const { root } = await withPrograms()
    const one = await root.plugin(tenantProgram('t1', program('notes.digest')))
    const second = program('notes.digest')
    await root.plugin(tenantProgram('t1', second))
    await root.plugin(tenantProgram('t2', program('notes.digest')))
    expect(root.schedulePrograms.get('notes.digest', 't1')).toBeUndefined()
    expect(root.schedulePrograms.get('notes.digest', 't2')).toBeDefined()
    await one.dispose()
    expect(root.schedulePrograms.get('notes.digest', 't1')).toBe(second)
  })

  it('the service going away takes every program with it', async () => {
    const { root, service } = await withPrograms()
    await root.plugin(registersProgram('probe', program('probe')))
    await service.dispose()
    expect(root.get(scheduleProgramsKey)).toBeUndefined()
    const left = root.dynamis
      .registry()
      .placed.filter(each => each.point === SCHEDULE_PROGRAMS_POINT)
    expect(left).toEqual([])
  })
})

describe('the one that gives the work of a session an aim', () => {
  const at = { principal: 'p', tenant: 't1', session: 's', operation: 'o' }
  const aims = (stop: ScheduleAims['stop']): ScheduleAims => ({
    check: async () => ({ kind: 'valid' }),
    set: async () => ({ kind: 'set', start: null }),
    find: async () => ({ kind: 'read', value: { kind: 'none' } }),
    stop,
    opened: () => true,
  })
  const puts = (name: string, given: ScheduleAims) => ({
    name,
    inject: [scheduleAimsKey],
    apply: (ctx: Context) => ctx.scheduleAims.register(given),
  })
  async function tree() {
    const root = new Context()
    await root.plugin(DynamisService)
    await root.plugin(ScheduleAimsService)
    return root
  }

  it('is there while one is put, none while two are, and a tenant puts none', async () => {
    const root = await tree()
    const done = async () => ({ kind: 'done', end: null }) as const
    expect(root.scheduleAims.get()).toBeUndefined()
    await root.plugin(tenantPuts(SCHEDULE_AIMS_POINT, '', aims(done)))
    expect(root.scheduleAims.get()).toBeUndefined()
    await root.plugin(puts('one', aims(done)))
    expect(await root.scheduleAims.get()?.stop({ ...at, how: 'cancel' })).toEqual({
      kind: 'done',
      end: null,
    })
    const second = root.plugin(puts('two', aims(done)))
    await second.await()
    expect(root.scheduleAims.get()).toBeUndefined()
    await second.dispose()
    expect(root.scheduleAims.get()).toBeDefined()
  })

  it('is asked everything as it was given, and answers with what whoever put it answers', async () => {
    const root = await tree()
    const asked: unknown[] = []
    const says =
      (what: string) =>
      (input: unknown): never => (asked.push([what, input]), what as never)
    await root.plugin(
      puts('noting', {
        check: async input => says('check')(input),
        set: async input => says('set')(input),
        find: async input => says('find')(input),
        stop: async input => says('stop')(input),
        opened: says('opened'),
      }),
    )
    const there = root.scheduleAims.get()
    const round = { tenant: 't1', session: 's', start: 'o', inputs: ['i'] }
    const wanted = { tenant: 't1', instruction: 'do it' }
    const setting = { ...at, by: 'b', instruction: 'do it', prior: null }
    expect([
      await there?.check(wanted),
      await there?.set(setting),
      await there?.find(at),
      there?.opened(round),
    ]).toEqual(['check', 'set', 'find', 'opened'])
    expect(asked).toEqual([
      ['check', wanted],
      ['set', setting],
      ['find', at],
      ['opened', round],
    ])
  })

  it('leaves only once the stops in flight have ended, and takes no new one meanwhile', async () => {
    const root = await tree()
    const { promise, resolve } = Promise.withResolvers<{ kind: 'done'; end: null }>()
    const fiber = root.plugin(
      puts(
        'slow',
        aims(() => promise),
      ),
    )
    await fiber.await()
    const stopping = root.scheduleAims.get()?.stop({ ...at, how: 'abort' })
    let left = false
    const leaving = fiber.dispose()?.then(() => (left = true))
    await new Promise(done => setTimeout(done, 5))
    expect([left, root.scheduleAims.get()]).toEqual([false, undefined])
    resolve({ kind: 'done', end: null })
    expect(await stopping).toEqual({ kind: 'done', end: null })
    await leaving
    expect(left).toBe(true)
  })
})
