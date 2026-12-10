import { afterEach, describe, expect, it } from 'vitest'
import {
  assignSystemFeatures,
  createScheduleManagementIdentity,
  retireSystemFeatures,
  staggerOffsetMs,
} from '@omne-harness/schedule'
import {
  ScheduleCallContextSchema,
  ScheduleFeatureInfoSchema,
  ScheduleViewSchema,
  type ScheduleCallContext,
  type ScheduleFeature,
  type ScheduleManagementResult,
  type ScheduleQueries,
  type ScheduleView,
} from '@omne-harness/schedule-contract'
import { commandDigest, digest } from '../../src/storage/encoding.ts'
import { scheduleManagementRequirementFacts } from '../../src/storage/guards.ts'
import { managementCommands } from '../../src/storage/results.ts'
import { access, context, createCommand, definition, now, recovery } from './data.ts'
import { openWorld, type World } from './world.ts'

const { label: _label, ...rest } = definition
const info = ScheduleFeatureInfoSchema.parse({
  name: 'tea.daily',
  version: 1,
  title: 'Daily tea',
  description: 'Reminds to make tea',
  controllable: true,
  parameters: { body: { kind: 'string', title: 'What to say', default: 'Make tea' } },
  staggerWindowMs: 60_000,
  policyVersion: 'p1',
})
const made = (over: Partial<ScheduleFeature> = {}): ScheduleFeature => ({
  ...info,
  template: parameters => ({
    ...rest,
    purpose: { ...rest.purpose, content: { title: null, body: String(parameters['body']) } },
  }),
  ...over,
})
let feature: ScheduleFeature | 'absent' | 'unreadable' = made()
const features = {
  lookup: (name: string) =>
    typeof feature === 'string' || feature.name === name ? feature : ('absent' as const),
  list: () => (typeof feature === 'string' ? [] : [feature]),
}
const worlds: World[] = []
afterEach(async () => {
  feature = made()
  await Promise.all(worlds.splice(0).map(world => world.close()))
})
async function world(over: Parameters<typeof openWorld>[0] = {}) {
  const value = await openWorld({ features, ...over })
  worlds.push(value)
  return value
}
const subscribe = (
  w: World,
  key: string,
  parameters = {},
  name = 'tea.daily',
  caller: ScheduleCallContext = context,
) =>
  w.commands.subscribe(caller, {
    feature: name,
    parameters,
    meta: { operationKey: key, expectedRevision: null },
  })
const outcome = (result: ScheduleManagementResult) =>
  result.kind === 'rejected' ? result.error.code : result.kind
function committed(result: ScheduleManagementResult) {
  if (result.kind !== 'committed') throw new Error(JSON.stringify(result))
  return result.value
}

describe('subscribing through the application, in one commit with the schedule', () => {
  it('writes the subscription with the schedule; the same key answers the first result; other content at the key conflicts', async () => {
    const w = await world()
    const first = await subscribe(w, 'sub-1', { body: 'Green tea' })
    const view = committed(first)
    const again = await subscribe(w, 'sub-1', { body: 'Green tea' })
    const other = await subscribe(w, 'sub-1', { body: 'Black tea' })
    const stored = await w.store.readSchedule({ owner: context.owner, scheduleId: view.scheduleId })
    expect({
      subscription: view.subscription,
      body:
        view.definition.purpose.kind === 'reminder' ? view.definition.purpose.content.body : null,
      again,
      other: outcome(other),
      stored: stored.kind === 'ok' ? stored.value.value.view : stored,
    }).toEqual({
      subscription: {
        feature: 'tea.daily',
        featureVersion: 1,
        parameters: { body: 'Green tea' },
        staggerOffsetMs: staggerOffsetMs({
          feature: 'tea.daily',
          scheduleId: view.scheduleId,
          policyVersion: 'p1',
          windowMs: 60_000,
        }),
        policyVersion: 'p1',
      },
      body: 'Green tea',
      again: { ...first, replayed: true },
      other: 'operation_key_conflict',
      stored: view,
    })
  }, 15000)

  it('refuses by the table: a live subscription, an unknown or uncontrollable feature, parameters out of kind, a point that cannot be read', async () => {
    const w = await world()
    committed(await subscribe(w, 'sub-1'))
    const results = [await subscribe(w, 'sub-2'), await subscribe(w, 'sub-3', {}, 'tea.weekly')]
    results.push(await subscribe(w, 'sub-4', { body: 3 }))
    feature = made({ controllable: false })
    results.push(await subscribe(w, 'sub-5'))
    feature = 'unreadable'
    results.push(await subscribe(w, 'sub-6'))
    expect(results.map(outcome)).toEqual([
      'already_subscribed',
      'unknown_feature',
      'invalid_parameters',
      'not_controllable',
      'dependency_blocked',
    ])
  }, 15000)

  it('changing parameters replaces the schedule and keeps the offset; a retry answers the first result; an ended one or another version is refused', async () => {
    const w = await world()
    const first = committed(await subscribe(w, 'sub-1'))
    const change = (key: string, expectedRevision: number, scheduleId = first.scheduleId) =>
      w.commands.changeSubscription(context, {
        scheduleId,
        parameters: { body: 'Oolong' },
        meta: { operationKey: key, expectedRevision },
      })
    const changed = await change('change-1', first.revision)
    const successor = committed(changed)
    const retry = await change('change-1', first.revision)
    const old = await w.store.readSchedule({ owner: context.owner, scheduleId: first.scheduleId })
    const ended = await change('change-2', first.revision + 1)
    feature = made({ version: 2 })
    const upgraded = await change('change-3', successor.revision, successor.scheduleId)
    expect({
      successor: [successor.predecessorId, successor.subscription],
      retry,
      old:
        old.kind === 'ok' ? [old.value.value.view.control, old.value.value.view.successorId] : old,
      ended: outcome(ended),
      upgraded: outcome(upgraded),
    }).toEqual({
      successor: [first.scheduleId, { ...first.subscription, parameters: { body: 'Oolong' } }],
      retry: { ...changed, replayed: true },
      old: ['superseded', successor.scheduleId],
      ended: 'invalid_transition',
      upgraded: 'feature_unavailable',
    })
  }, 15000)

  it('stopping a subscription lets the owner subscribe again', async () => {
    const w = await world()
    const first = committed(await subscribe(w, 'sub-1'))
    const stopped = await w.commands.execute(context, {
      scheduleId: first.scheduleId,
      action: 'stop',
      reason: null,
      meta: { operationKey: 'stop-1', expectedRevision: first.revision },
    })
    expect([outcome(stopped), outcome(await subscribe(w, 'sub-2'))]).toEqual([
      'committed',
      'committed',
    ])
  }, 15000)
})

/** A subscribe that passed every check outside the commit: its plan is made, nothing is written yet. */
function planned(key: string) {
  const base = createCommand(key)
  const asked = {
    kind: 'subscribe',
    input: {
      feature: 'tea.daily',
      parameters: {},
      meta: { operationKey: key, expectedRevision: null },
    },
  } as const
  const plan = {
    definition: base.input.request.input.definition,
    subscription: {
      feature: 'tea.daily',
      featureVersion: 1,
      parameters: {},
      staggerOffsetMs: null,
      policyVersion: 'p1',
    },
    staggerWindowMs: 60_000,
  }
  const request = { ...base.input.request, subscription: { asked, plan } }
  const operation = createScheduleManagementIdentity(recovery(context), request)
  return { ...base, input: { ...base.input, request, operation } }
}

describe('one live subscription per owner and feature, kept in the commit', () => {
  it('a second subscribe that passed the checks outside the commit is refused in it and writes nothing', async () => {
    const w = await world()
    const [first, second] = [planned('race-1'), planned('race-2')]
    const results = [await w.persistence.commit(first), await w.persistence.commit(second)]
    const written = (id: string) =>
      w.sql(`SELECT count(*) AS n FROM sc_schedules WHERE schedule_id = '${id}'`)[0]?.['n']
    expect({
      results: results.map(result =>
        result.kind === 'rejected' ? result.error.code : result.kind,
      ),
      written: [written(first.input.allocatedId), written(second.input.allocatedId)],
    }).toEqual({ results: ['recorded', 'already_subscribed'], written: [1, 0] })
  }, 15000)
})

describe('the digest of a stored command', () => {
  it('is the digest it had before subscriptions, due times and archive confirmations were added, when it has none of them', () => {
    const made = createCommand('legacy')
    const view = ScheduleViewSchema.parse({
      scheduleId: made.input.allocatedId,
      owner: context.owner,
      author: { kind: 'human', actorRef: context.actor.actorRef },
      createdBy: context.actor.actorRef,
      createdAt: now,
      definition,
      revision: 1,
      definitionRevision: 1,
      stateRevision: 1,
      timeRuleRevision: 1,
      control: 'paused',
      standing: access().currentStanding,
      nextOccurrence: null,
      predecessorId: null,
      successorId: null,
      promotedBy: null,
      promotedAt: null,
      discardedBy: null,
      discardedAt: null,
      sourceScheduleKey: null,
      eligibleConsumed: 0,
      acceptedJobCount: 0,
      observedAt: now,
    })
    const current = {
      view,
      activationExclusive: now,
      quota: { kind: 'held', reservationRef: 'reservation:1' },
      adoptedBasis: null,
      definitionRef: 'definition:1',
    } as const
    const command = { ...made, input: { ...made.input, current } }
    const later = ['subscription', 'dueAt', 'archiveConfirmation']
    const text = JSON.stringify(command)
    expect(later.map(field => text.includes(`"${field}":null`))).toEqual([true, true, true])
    const legacy = JSON.parse(
      JSON.stringify(command, (key, value: unknown) => (later.includes(key) ? undefined : value)),
    )
    expect(commandDigest(command as never)).toEqual(
      digest(['omne.schedule.management.sql-command/1', legacy]),
    )

    // What a receipt binds is the requirement as an earlier build wrote it: no archive confirmation where there is none.
    const requirement = { binding: { command }, quotaEffect: { kind: 'none' } } as never
    const before = JSON.parse(
      JSON.stringify(requirement, (key, value: unknown) =>
        key === 'archiveConfirmation' ? undefined : value,
      ),
    )
    const guards = { participant: 'guard', command: () => ({ participant: 'guard', facts: {} }) }
    expect(JSON.stringify(before)).toContain('"subscription":null')
    expect([
      scheduleManagementRequirementFacts(requirement),
      managementCommands(guards, requirement)[1]?.facts,
    ]).toEqual([before, { requirement: before }])
    const confirmed = { by: 'alice', at: now, targetRef: 'drb_1:a.keep:x' }
    const kept = {
      binding: {
        command: { input: { current: { view: { ...view, archiveConfirmation: confirmed } } } },
      },
    } as never
    expect(scheduleManagementRequirementFacts(kept)).toEqual(JSON.parse(JSON.stringify(kept)))
  })
})

const system = ScheduleCallContextSchema.parse({
  ...context,
  principalRef: 'harness-server.schedule',
  owner: { kind: 'system', systemScopeRef: 'harness-server.schedule' },
  actor: { kind: 'system', actorRef: 'harness-server.schedule' },
})
const systemWorld = () =>
  world({ scope: { kind: 'system' }, transactionDomain: 'system.schedule', context: system })
const schedules = (w: World) => w.sql('SELECT count(*) AS n FROM sc_schedules')[0]?.['n']

describe('a feature no one can control is taken only when the system assigns it to itself', () => {
  it('a system actor for the system owner: laid out as its schedule, written by the system', async () => {
    feature = made({ controllable: false })
    const w = await systemWorld()
    const view = committed(await subscribe(w, 'system:tea.daily:1', {}, 'tea.daily', system))
    expect([view.owner, view.author, view.subscription?.feature]).toEqual([
      system.owner,
      { kind: 'system', principalRef: 'harness-server.schedule' },
      'tea.daily',
    ])
  }, 15000)

  it('a person for the system owner is refused as not controllable', async () => {
    feature = made({ controllable: false })
    const w = await systemWorld()
    const person = { ...system, actor: { kind: 'human', actorRef: 'alice' } } as const
    const refused = await subscribe(w, 'k', {}, 'tea.daily', person)
    expect([outcome(refused), schedules(w)]).toEqual(['not_controllable', 0])
  }, 15000)

  it('a system actor for a tenant owner is refused as not controllable', async () => {
    feature = made({ controllable: false })
    const w = await world()
    const actor = { ...context, actor: { kind: 'system', actorRef: 'harness-server.schedule' } }
    const refused = await subscribe(w, 'k', {}, 'tea.daily', actor as ScheduleCallContext)
    expect([outcome(refused), schedules(w)]).toEqual(['not_controllable', 0])
  }, 15000)
})

describe('laying out the features no one can control, in the system application', () => {
  let catalog: ScheduleFeature[] | 'unreadable' = []
  const source = {
    lookup: (name: string) =>
      catalog === 'unreadable'
        ? ('unreadable' as const)
        : (catalog.find(each => each.name === name) ?? ('absent' as const)),
    list: () => catalog,
  }
  const open = () =>
    world({
      scope: { kind: 'system' },
      transactionDomain: 'system.schedule',
      context: system,
      features: source,
    })
  const assign = (w: World) =>
    assignSystemFeatures({ features: source, subscribe: w.commands.subscribe }, system)
  const shape = (all: Awaited<ReturnType<typeof assign>>) =>
    all === 'unreadable' ? all : all.map(each => [each.operationKey, each.outcome])

  it('none of its key yet: one schedule under the fixed key; a controllable feature is left to subscriptions', async () => {
    catalog = [made({ controllable: false }), made({ name: 'tea.weekly', controllable: true })]
    const w = await open()
    const first = await assign(w)
    expect([shape(first), schedules(w)]).toEqual([[['system:tea.daily:1', 'laidOut']], 1])
  }, 15000)

  it('the same key again answers the first result and writes nothing', async () => {
    catalog = [made({ controllable: false })]
    const w = await open()
    const first = await assign(w)
    const again = await assign(w)
    const [made1] = first === 'unreadable' ? [] : first
    expect({ again, n: schedules(w) }).toEqual({
      again: [{ ...made1, outcome: 'present', result: { ...made1!.result, replayed: true } }],
      n: 1,
    })
  }, 15000)

  it('a later build, under its own combination of the domain, answers the first result of the build before', async () => {
    catalog = [made({ controllable: false })]
    const place = {
      scope: { kind: 'system' },
      transactionDomain: 'system.schedule',
      context: system,
      features: source,
    } as const
    const before = await openWorld(place)
    const first = await assign(before)
    await before.close()
    const after = await world({ ...place, root: before.root, later: true })
    const again = await assign(after)
    const [made1] = first === 'unreadable' ? [] : first
    expect({
      again,
      n: schedules(after),
      builds: after.sql(
        'SELECT combination_version AS v, manifest_digest AS m FROM _sql_registration ORDER BY v',
      ),
    }).toEqual({
      again: [{ ...made1, outcome: 'present', result: { ...made1!.result, replayed: true } }],
      n: 1,
      builds: [
        { v: 'fixture-schedule/1', m: before.combination.manifestDigest },
        { v: 'fixture-schedule/2', m: after.combination.manifestDigest },
      ],
    })
    expect(after.combination.manifestDigest).not.toBe(before.combination.manifestDigest)
  }, 15000)

  it('another live one of the feature counts as present and writes nothing', async () => {
    catalog = [made({ controllable: false })]
    const w = await open()
    await assign(w)
    catalog = [made({ controllable: false, version: 2 })]
    const later = await assign(w)
    expect([shape(later), schedules(w)]).toEqual([[['system:tea.daily:2', 'present']], 1])
  }, 15000)

  it('a catalog that cannot be read answers unreadable', async () => {
    catalog = 'unreadable'
    const w = await open()
    expect([await assign(w), schedules(w)]).toEqual(['unreadable', 0])
  }, 15000)

  const controls = (w: World) =>
    w.sql('SELECT control FROM sc_schedules ORDER BY control').map(row => row['control'])
  /** The schedules a list of the system reads: the views the commands last answered, one page each. */
  function listed(views: Map<string, ScheduleView>) {
    const keep = (result: ScheduleManagementResult) => {
      if (result.kind === 'committed' || result.kind === 'noChange')
        views.set(result.value.scheduleId, result.value)
      return result
    }
    const list: ScheduleQueries['list'] = async (_context, input) => {
      const all = [...views.values()]
      const from = input.cursor === null ? 0 : Number(input.cursor)
      const nextCursor = from + 1 < all.length ? String(from + 1) : null
      return {
        kind: 'ok',
        value: {
          items: all.slice(from, from + 1),
          nextCursor,
          total: { kind: 'exact', value: all.length },
        },
      } as Awaited<ReturnType<ScheduleQueries['list']>>
    }
    return { keep, list }
  }
  async function laidOut(w: World) {
    const views = new Map<string, ScheduleView>()
    const { keep, list } = listed(views)
    const first = await assign(w)
    if (first !== 'unreadable') for (const each of first) keep(each.result)
    const retire = async (names: readonly string[]) => {
      const retired = await retireSystemFeatures(
        { list, execute: async (c, i) => keep(await w.commands.execute(c, i)) },
        system,
        names,
      )
      return retired === 'unreadable' ? retired : retired.map(each => [each.feature, each.outcome])
    }
    return { retire }
  }

  it('retiring a named feature stops the schedule it was laid out as, once; one not named goes on though it left the catalog', async () => {
    catalog = [made({ controllable: false }), made({ name: 'tea.nightly', controllable: false })]
    const w = await open()
    const { retire } = await laidOut(w)
    catalog = []
    expect(await retire(['tea.daily'])).toEqual([['tea.daily', 'stopped']])
    expect(controls(w)).toEqual(['active', 'stopped'])
    expect(await retire(['tea.daily'])).toEqual([])
    expect(controls(w)).toEqual(['active', 'stopped'])
  }, 15000)

  it('retiring no name reads nothing and stops nothing', async () => {
    catalog = [made({ controllable: false })]
    const w = await open()
    await assign(w)
    const list = async (): Promise<never> => {
      throw new Error('the list was read')
    }
    const retired = await retireSystemFeatures(
      { list, execute: (c, i) => w.commands.execute(c, i) },
      system,
      [],
    )
    expect([retired, controls(w)]).toEqual([[], ['active']])
  }, 15000)

  it('a list that cannot be read answers unreadable and stops nothing', async () => {
    catalog = [made({ controllable: false })]
    const w = await open()
    await assign(w)
    const list = (async () => ({ kind: 'error' })) as unknown as ScheduleQueries['list']
    const retired = await retireSystemFeatures(
      { list, execute: (c, i) => w.commands.execute(c, i) },
      system,
      ['tea.daily'],
    )
    expect([retired, controls(w)]).toEqual(['unreadable', ['active']])
  }, 15000)
})
