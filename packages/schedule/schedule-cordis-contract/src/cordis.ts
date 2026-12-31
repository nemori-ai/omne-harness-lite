import { Service, type Context } from '@deepseek-ai/cordis'
import {
  declare,
  deployment,
  list,
  type Contract,
  type Entry,
  type Instance,
  type Scope,
} from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type {
  ScheduleAims,
  ScheduleCommands,
  ScheduleDelivery,
  ScheduleDeliveryCarrier,
  ScheduleJobExecutor,
  ScheduleJobs,
  ScheduleNoticeSink,
  ScheduleProgram,
  ScheduleQueries,
  ScheduleResultCarrier,
  ScheduleWorkPath,
} from '@omne-harness/schedule-contract'

/** @owner packages/schedule/schedule-cordis-contract */
export abstract class ScheduleCommandsService extends Service implements ScheduleCommands {
  static readonly provide = 'scheduleCommands'

  constructor(ctx: Context) {
    super(ctx, ScheduleCommandsService.provide)
  }

  abstract readonly create: ScheduleCommands['create']
  abstract readonly execute: ScheduleCommands['execute']
  abstract readonly queryOperation: ScheduleCommands['queryOperation']
  abstract readonly subscribe: ScheduleCommands['subscribe']
  abstract readonly changeSubscription: ScheduleCommands['changeSubscription']
}
export const scheduleCommandsKey = ScheduleCommandsService.provide

declare module '@deepseek-ai/cordis' {
  interface Events {
    'schedule-cordis-contract/managed'(tenant: string): void
  }
}

/** @owner packages/schedule/schedule-cordis-contract */
export abstract class ScheduleQueriesService extends Service implements ScheduleQueries {
  static readonly provide = 'scheduleQueries'

  constructor(ctx: Context) {
    super(ctx, ScheduleQueriesService.provide)
  }

  abstract readonly list: ScheduleQueries['list']
  abstract readonly get: ScheduleQueries['get']
  abstract readonly revisions: ScheduleQueries['revisions']
  abstract readonly executions: ScheduleQueries['executions']
  abstract readonly agenda: ScheduleQueries['agenda']
  abstract readonly preview: ScheduleQueries['preview']
  abstract readonly features: ScheduleQueries['features']
}
export const scheduleQueriesKey = ScheduleQueriesService.provide

/** @owner packages/schedule/schedule-cordis-contract */
export abstract class ScheduleJobsService extends Service implements ScheduleJobs {
  static readonly provide = 'scheduleJobs'

  constructor(ctx: Context) {
    super(ctx, ScheduleJobsService.provide)
  }

  abstract readonly get: ScheduleJobs['get']
  abstract readonly cancel: ScheduleJobs['cancel']
  abstract readonly queryCancel: ScheduleJobs['queryCancel']
  abstract readonly start: ScheduleJobs['start']
  abstract readonly queryStart: ScheduleJobs['queryStart']
  abstract readonly ofExecution: ScheduleJobs['ofExecution']
  /** Told when a tenant's Jobs or history may have changed, and when nothing more will be told. */
  abstract watch(
    tenant: string,
    listener: Readonly<{ changed(): void; closed(): void }>,
  ): () => void
}
export const scheduleJobsKey = ScheduleJobsService.provide

/** The scope a point is read in for the tenant a Job belongs to, by the text of the tenant. */
export type ScheduleTenantScope = (tenant: string) => Scope

export const SCHEDULE_PROGRAMS_POINT = 'schedule.programs'
export const SCHEDULE_EXECUTORS_POINT = 'schedule.executors'
export const SCHEDULE_CARRIERS_POINT = 'schedule.carriers'
export const SCHEDULE_AIMS_POINT = 'schedule.aims'

const common = {
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  resolve: 'conflict',
  binding: 'run',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
} as const

const PROGRAM_EXAMPLE = [
  '{"point":"schedule.programs","key":"notes-tidy","module":"program.js","export":"program"}',
  'program.js:',
  'export function program() {',
  '  return {',
  '    name: "notes-tidy",',
  '    run: async (input, { signal, jobId, principal, ports }) => ({ result: !signal.aborted }),',
  '  }',
  '}',
].join('\n')

const programsContract: Contract = Object.freeze({
  ...common,
  name: SCHEDULE_PROGRAMS_POINT,
  title: '日程的程序',
  key: 'the name of the program, as program work names it',
  revision: 2,
  gives:
    'the input fixed with the Job, its signal to stop, the Job and the principal it runs as, the owner of the Job',
  caller: Object.freeze({ argument: 1, field: 'principal' }),
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({ name: 'string', run: 'function' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one program the work of a Job can name',
      fields: Object.freeze({
        name: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'the name work writes to reach it; it is the key too',
        }),
        run: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'work', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'does the work once and answers how it ended',
        }),
      }),
    } as const),
  }),
  trial:
    'Publish it, then in a session Schedule create a Job whose work names it: the run log tells how it ended.',
  onError:
    'a name with two programs has none, nor has a name whose program is under another name: its work is blocked as missing the program',
  summary:
    'The programs program work can name. Read in the scope of the tenant whose Job it is; a program of the deployment is locked.',
  example: PROGRAM_EXAMPLE,
})

const EXECUTOR_EXAMPLE = [
  'The deployment puts one, it is not published:',
  '{ point: "schedule.executors", key: "<path>", item: { check, start, inspect, requestStop } }',
].join('\n')

const executorsContract: Contract = Object.freeze({
  ...common,
  name: SCHEDULE_EXECUTORS_POINT,
  title: '日程的执行方',
  key: 'the path of the work: program, agent.new or agent.existing',
  gives:
    'one Job: its owner, the work fixed when it was accepted, and the execution an earlier start made',
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({
      check: 'function',
      start: 'function',
      inspect: 'function',
      requestStop: 'function',
    }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one way the work of a Job is actually run',
      fields: Object.freeze({
        check: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'work', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'whether this work can be started here, before anything is started',
        }),
        start: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'work', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'starts it and answers the handle the other three take',
        }),
        inspect: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'handle', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'how a started one is going now',
        }),
        requestStop: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'handle', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'asks a started one to stop; stopping is not waited for here',
        }),
      }),
    } as const),
  }),
  trial: 'Publish it, then a Job whose work takes this path is run by it; Schedule show tells how.',
  onError: 'a path with two executors has none: its work is blocked as missing its executor',
  scopes: Object.freeze({
    only: 'deployment',
    why: 'grants-itself',
    note: 'An executor decides as whom the work of a Job runs; a tenant cannot put one.',
  }),
  summary: 'The executors of Jobs, one per path of work. Read for the whole deployment.',
  example: EXECUTOR_EXAMPLE,
})

const CARRIER_EXAMPLE = [
  'The deployment puts one, it is not published:',
  '{ point: "schedule.carriers", key: "<kind>", item: { kind } }',
].join('\n')

const carriersContract: Contract = Object.freeze({
  ...common,
  name: SCHEDULE_CARRIERS_POINT,
  title: '日程的成果与通知承接者',
  key: 'the carrier: its kind, then :ref when it names one',
  revision: 3,
  gives:
    'one event of a Job, to the carrier that tells people; one delivery of a concluded Job (a publication, a return, an archive) under its operation key, to the carrier that takes it',
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({ kind: 'string' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one carrier of what a Job delivers',
      fields: Object.freeze({
        kind: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'which carrier this is; it is the key too',
        }),
      }),
    } as const),
  }),
  trial:
    'It is put by the deployment; Schedule show of a Job tells which carrier took what it made.',
  onError: 'a carrier put twice is not here: work that selects it is blocked as missing it',
  scopes: Object.freeze({
    only: 'deployment',
    why: 'grants-itself',
    note: 'A carrier takes what the work of a Job delivers for its owner; a tenant cannot put one.',
  }),
  summary: 'The carriers of what Jobs deliver and of their notices. Read for the whole deployment.',
  example: CARRIER_EXAMPLE,
})

const entryOf = (point: string, key: string, item: object, by: Instance, lock?: true): Entry => ({
  point,
  key,
  id: '',
  scope: deployment,
  rank: 0,
  digest: `${key}@${by.fiber}#${by.generation}`,
  item,
  ...(lock === undefined ? {} : { lock }),
})

abstract class DeploymentPoint extends Service {
  protected readonly tree: DynamisService
  protected constructor(ctx: Context, provide: string, contract: Contract) {
    super(ctx, provide)
    this.tree = ctx.get(dynamisKey) as DynamisService
    this.tree.put([declare(contract)])
  }

  protected putItem(point: string, key: string, item: object, lock?: true): void {
    const { tree } = this
    const placed = (by: Instance) => entryOf(point, key, item, by, lock)
    this.ctx.effect(() => tree.put(by => [placed(by)]), `${point}.register`)
  }

  protected one<I>(point: string, key: string, scope: Scope = deployment): I | undefined {
    const listing = list<I>(this.tree.registry(), point, key, scope)
    const [only] = listing.kind === 'read' && listing.conflicts.length === 0 ? listing.items : []
    return only?.entry.item
  }
}

/** @owner packages/schedule/schedule-cordis-contract
 * The point `schedule.programs`, read for the tenant a Job belongs to; a program put here is locked. */
export class ScheduleProgramsService extends DeploymentPoint {
  static readonly provide = 'schedulePrograms'
  private readonly scopeOf: ScheduleTenantScope

  constructor(ctx: Context, scopeOf: ScheduleTenantScope) {
    super(ctx, ScheduleProgramsService.provide, programsContract)
    this.scopeOf = scopeOf
  }

  register(program: ScheduleProgram): void {
    this.putItem(SCHEDULE_PROGRAMS_POINT, program.name, program, true)
  }

  /** The program of this name for a Job of this tenant; null reads the deployment's only. One under another name is not it. */
  get(name: string, tenant: string | null): ScheduleProgram | undefined {
    const scope = tenant === null ? deployment : this.scopeOf(tenant)
    const program = this.one<ScheduleProgram>(SCHEDULE_PROGRAMS_POINT, name, scope)
    return program?.name === name ? program : undefined
  }
}
export const scheduleProgramsKey = ScheduleProgramsService.provide

/** @owner packages/schedule/schedule-cordis-contract
 * The point `schedule.executors`: one executor per path of work, for the whole deployment. */
export class ScheduleExecutorsService extends DeploymentPoint {
  static readonly provide = 'scheduleExecutors'
  static readonly inject = [dynamisKey]

  constructor(ctx: Context) {
    super(ctx, ScheduleExecutorsService.provide, executorsContract)
  }

  register(path: ScheduleWorkPath, executor: ScheduleJobExecutor): void {
    this.putItem(SCHEDULE_EXECUTORS_POINT, path, executor)
  }

  get(path: ScheduleWorkPath): ScheduleJobExecutor | undefined {
    return this.one<ScheduleJobExecutor>(SCHEDULE_EXECUTORS_POINT, path)
  }
}
export const scheduleExecutorsKey = ScheduleExecutorsService.provide

const carrierKey = (carrier: ScheduleResultCarrier): string =>
  carrier.ref === null ? carrier.kind : `${carrier.kind}:${carrier.ref}`

/** @owner packages/schedule/schedule-cordis-contract
 * The point `schedule.carriers`: the carriers of results and notices, for the whole deployment. */
export class ScheduleCarriersService extends DeploymentPoint {
  static readonly provide = 'scheduleCarriers'
  static readonly inject = [dynamisKey]

  constructor(ctx: Context) {
    super(ctx, ScheduleCarriersService.provide, carriersContract)
  }

  /** Puts a carrier of results. One that takes deliveries comes with how it is handed one and asked after it; without them deliveries to it wait. */
  register(carrier: ScheduleResultCarrier, takes?: ScheduleDeliveryCarrier): void {
    const { kind, ref } = carrier
    const hands =
      takes === undefined
        ? {}
        : {
            hand: (delivery: ScheduleDelivery) => takes.hand(delivery),
            query: (delivery: ScheduleDelivery) => takes.query(delivery),
          }
    this.putItem(SCHEDULE_CARRIERS_POINT, carrierKey(carrier), { kind, ref, ...hands })
  }

  delivery(carrier: ScheduleResultCarrier): ScheduleDeliveryCarrier | undefined {
    const item = this.one<Partial<ScheduleDeliveryCarrier>>(
      SCHEDULE_CARRIERS_POINT,
      carrierKey(carrier),
    )
    const { hand, query } = item ?? {}
    return hand === undefined || query === undefined ? undefined : { hand, query }
  }

  /** Puts the carrier that tells people: reminders are accepted while it is here, and the events of Jobs go to it. */
  registerNotices(sink: ScheduleNoticeSink): void {
    const item = { kind: 'notification', ref: null, hand: sink.hand, query: sink.query }
    this.putItem(SCHEDULE_CARRIERS_POINT, 'notification', item)
  }

  notices(): ScheduleNoticeSink | undefined {
    const item = this.one<Partial<ScheduleNoticeSink>>(SCHEDULE_CARRIERS_POINT, 'notification')
    const { hand, query } = item ?? {}
    return hand === undefined || query === undefined ? undefined : { hand, query }
  }

  has(carrier: ScheduleResultCarrier): boolean {
    return this.one(SCHEDULE_CARRIERS_POINT, carrierKey(carrier)) !== undefined
  }
}
export const scheduleCarriersKey = ScheduleCarriersService.provide

const fn = (name: string, says: string) =>
  Object.freeze({
    shape: Object.freeze({
      kind: 'function',
      takes: [Object.freeze({ name, shape: Object.freeze({ kind: 'json' }) })],
      gives: Object.freeze({ kind: 'json' }),
    }),
    says,
  })

const aimsContract: Contract = Object.freeze({
  ...common,
  name: SCHEDULE_AIMS_POINT,
  title: '给日程的工作设目的',
  arity: 'one',
  key: 'none: the point holds one',
  gives:
    'who asks, the tenant, the session, the operation that names the aim, and what that call needs beside them',
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({
      check: 'function',
      set: 'function',
      find: 'function',
      stop: 'function',
      opened: 'function',
    }),
    shape: Object.freeze({
      kind: 'object',
      says: 'what gives the work of a session an aim, and tells how it goes',
      fields: Object.freeze({
        check: fn('instruction', 'whether an instruction can be an aim, for that tenant'),
        set: fn('aim', 'sets it in the session; the same operation again recalls it'),
        find: fn('aim', 'how the aim this operation set goes now, and how it ended'),
        stop: fn('aim', 'cancels or aborts it and answers how it ended'),
        opened: fn('round', 'whether a round is the one the setting opened'),
      }),
    } as const),
  }),
  trial:
    'Put it, then make a schedule that is due in a minute with work for an agent: the detail of its Job tells the aim and how it ended.',
  onError:
    'two are none: work for an agent is blocked as missing it; one that throws is not known, and the Job is asked after again',
  scopes: Object.freeze({
    only: 'deployment',
    why: 'grants-itself',
    note: 'It acts in sessions as schedule itself; a tenant cannot put one.',
  }),
  summary: 'The one that gives the work of a session an aim. Read for the whole deployment.',
  example: '{ point: "schedule.aims", key: "", item: { check, set, find, stop, opened } }',
})

/** Puts what gives work its aim. It is taken off once the settings and the stops in flight have ended. */
export function putAims(ctx: Context, aims: ScheduleAims): void {
  const going = new Set<Promise<unknown>>()
  const kept = <T>(work: Promise<T>): Promise<T> => {
    going.add(work)
    const over = () => void going.delete(work)
    work.then(over, over)
    return work
  }
  const item: ScheduleAims = {
    check: input => aims.check(input),
    find: at => aims.find(at),
    opened: round => aims.opened(round),
    set: input => kept(aims.set(input)),
    stop: at => kept(aims.stop(at)),
  }
  const drain = async () => void (await Promise.allSettled(going))
  const tree = ctx.get(dynamisKey) as DynamisService
  const put = () => tree.put(by => [entryOf(SCHEDULE_AIMS_POINT, '', item, by)], { drain })
  ctx.effect(put, `${SCHEDULE_AIMS_POINT}.register`)
}

/** @owner packages/schedule/schedule-cordis-contract
 * The point `schedule.aims`: whoever gives the work of a session an aim, for the whole deployment. */
export class ScheduleAimsService extends DeploymentPoint {
  static readonly provide = 'scheduleAims'
  static readonly inject = [dynamisKey]

  constructor(ctx: Context) {
    super(ctx, ScheduleAimsService.provide, aimsContract)
  }

  register(aims: ScheduleAims): void {
    putAims(this.ctx, aims)
  }

  get(): ScheduleAims | undefined {
    return this.one<ScheduleAims>(SCHEDULE_AIMS_POINT, '')
  }
}
export const scheduleAimsKey = ScheduleAimsService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    scheduleCommands: ScheduleCommandsService
    scheduleQueries: ScheduleQueriesService
    scheduleJobs: ScheduleJobsService
    schedulePrograms: ScheduleProgramsService
    scheduleExecutors: ScheduleExecutorsService
    scheduleCarriers: ScheduleCarriersService
    scheduleAims: ScheduleAimsService
  }
}
export * from './features.ts'
