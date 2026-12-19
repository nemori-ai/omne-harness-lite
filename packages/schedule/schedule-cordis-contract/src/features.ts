import type { Context } from '@deepseek-ai/cordis'
import {
  declare,
  deployment,
  list,
  type Contract,
  type Entry,
  type Instance,
} from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { ScheduleFeatureInfoSchema, type ScheduleFeature } from '@omne-harness/schedule-contract'
import type { ScheduleTenantScope } from './cordis.ts'

export const SCHEDULE_FEATURES_POINT = 'schedule.features'

const FEATURE_EXAMPLE = [
  '{"point":"schedule.features","key":"notes.weekly-review","module":"feature.js","export":"feature"}',
  'feature.js:',
  'export function feature() {',
  '  return {',
  '    name: "notes.weekly-review", version: 1, title: "Weekly review", description: "Reviews the week",',
  '    controllable: true, staggerWindowMs: 600000, policyVersion: "1",',
  '    parameters: { hour: { kind: "number", title: "Hour", default: 9 } },',
  '    template: params => ({',
  '      recurrence: { kind: "cron", expression: `0 ${params.hour} * * 1`, begin: "2027-01-04T00:00:00", until: null },',
  '      limits: { eligibleLimit: null, jobLimit: null, excludeDates: [] },',
  '      binding: { kind: "explicit", timezone: "UTC", calendar: null },',
  '      calendarOverlay: null,',
  '      purpose: { kind: "reminder", content: { title: null, body: "Review the week" }, admissionPolicy: "reminder-window-v1", overlap: "parallel" },',
  '    }),',
  '  }',
  '}',
].join('\n')

const featuresContract: Contract = Object.freeze({
  name: SCHEDULE_FEATURES_POINT,
  title: '日程的系统功能',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name of the feature, <domain>.<name>',
  gives: 'template: the parameters of one subscription, its defaults filled in',
  item: Object.freeze({
    kind: 'pure',
    fields: Object.freeze({
      name: 'string',
      version: 'number',
      title: 'string',
      description: 'string',
      controllable: 'boolean',
      parameters: 'object',
      staggerWindowMs: 'number',
      policyVersion: 'string',
      template: 'function',
    }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one thing a tenant can subscribe to, which makes a Job of its own',
      fields: Object.freeze({
        name: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: '<domain>.<name>; it is the key too',
        }),
        version: Object.freeze({
          shape: Object.freeze({ kind: 'integer' }),
          says: 'raised when what it makes changes',
        }),
        title: Object.freeze({ shape: Object.freeze({ kind: 'text' }) }),
        description: Object.freeze({ shape: Object.freeze({ kind: 'text' }) }),
        controllable: Object.freeze({
          shape: Object.freeze({ kind: 'boolean' }),
          says: 'whether a person may pause or resume the Job it made',
        }),
        parameters: Object.freeze({
          shape: Object.freeze({
            kind: 'record',
            value: Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                kind: Object.freeze({
                  shape: Object.freeze({
                    kind: 'literal',
                    values: Object.freeze(['string', 'number', 'boolean']),
                  }),
                }),
                title: Object.freeze({ shape: Object.freeze({ kind: 'text' }) }),
                default: Object.freeze({
                  shape: Object.freeze({ kind: 'json' }),
                  optional: true,
                }),
              }),
            }),
          }),
          says: 'record of parameter declarations { [name]: { kind: "string"|"number"|"boolean", title, default? } }',
        }),
        staggerWindowMs: Object.freeze({
          shape: Object.freeze({ kind: 'integer' }),
          says: 'how far apart two subscribers of this feature are spread',
        }),
        policyVersion: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'raised when the rules change, so Jobs already made are remade',
        }),
        template: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'parameters', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({
              kind: 'object',
              says: 'ScheduleDefinition (every required field below must be present or subscribe-feature fails with feature_unavailable)',
              fields: Object.freeze({
                label: Object.freeze({
                  shape: Object.freeze({ kind: 'text' }),
                  optional: true,
                }),
                recurrence: Object.freeze({
                  shape: Object.freeze({ kind: 'json' }),
                  says: '{ kind: "cron", expression: "0 8 1 * *", begin: "2030-01-01T00:00:00", until: null } (or rrule / position / once)',
                }),
                limits: Object.freeze({
                  shape: Object.freeze({
                    kind: 'object',
                    fields: Object.freeze({
                      eligibleLimit: Object.freeze({ shape: Object.freeze({ kind: 'json' }) }),
                      jobLimit: Object.freeze({ shape: Object.freeze({ kind: 'json' }) }),
                      excludeDates: Object.freeze({
                        shape: Object.freeze({
                          kind: 'array',
                          item: Object.freeze({ kind: 'text' }),
                        }),
                      }),
                    }),
                  }),
                }),
                binding: Object.freeze({
                  shape: Object.freeze({
                    kind: 'one-of',
                    shapes: Object.freeze([
                      Object.freeze({
                        kind: 'object',
                        fields: Object.freeze({
                          kind: Object.freeze({
                            shape: Object.freeze({
                              kind: 'literal',
                              values: Object.freeze(['followUserEnvironment']),
                            }),
                          }),
                        }),
                      }),
                      Object.freeze({
                        kind: 'object',
                        fields: Object.freeze({
                          kind: Object.freeze({
                            shape: Object.freeze({
                              kind: 'literal',
                              values: Object.freeze(['explicit']),
                            }),
                          }),
                          timezone: Object.freeze({ shape: Object.freeze({ kind: 'text' }) }),
                          calendar: Object.freeze({ shape: Object.freeze({ kind: 'json' }) }),
                        }),
                      }),
                    ]),
                  }),
                  says: 'REQUIRED: { kind: "followUserEnvironment" } or { kind: "explicit", timezone: "UTC", calendar: null }',
                }),
                calendarOverlay: Object.freeze({
                  shape: Object.freeze({ kind: 'json' }),
                  says: 'REQUIRED: null (or { predicate, adjust })',
                }),
                purpose: Object.freeze({
                  shape: Object.freeze({ kind: 'json' }),
                  says: 'REQUIRED: { kind: "reminder", content: { title, body }, admissionPolicy: "reminder-window-v1", overlap } or { kind: "execution", scope, catchUp, overlap, misfire, work }',
                }),
              }),
            }),
          }),
          says: 'makes the definition of the Job this subscription runs (must include recurrence, limits, binding, calendarOverlay and purpose)',
        }),
      }),
    } as const),
  }),
  trial:
    'Publish it, then subscribe to it: the Job it makes shows in Schedule list under this tenant.',
  resolve: 'conflict',
  binding: 'run',
  onError:
    'a template that throws or answers no definition makes subscribing answer feature_unavailable; a name with two features is absent, and so is an item that is no feature or whose name is not its key',
  version: 1,
  revision: 1,
  keys: 'public',
  conformance: null,
  example: FEATURE_EXAMPLE,
  summary:
    'The system features an owner can subscribe to: each item is one feature, data and a pure template. Read in the scope of the tenant who asks; the release puts none.',
})

const problems = new WeakMap<object, boolean>()
function holds(key: string, item: unknown): item is ScheduleFeature {
  if (typeof item !== 'object' || item === null) return false
  if (!problems.has(item)) {
    const { template, ...info } = item as Partial<ScheduleFeature>
    problems.set(
      item,
      typeof template === 'function' && ScheduleFeatureInfoSchema.safeParse(info).success,
    )
  }
  return problems.get(item) === true && (item as { name?: unknown }).name === key
}

export type ScheduleFeatureLookup = ScheduleFeature | 'absent' | 'unreadable'

/** Reads the point now, in the scope of the tenant who asks: one feature by name, or all of them. */
export function scheduleFeaturesOn(
  tree: Pick<DynamisService, 'registry'>,
  scopeOf: ScheduleTenantScope,
): Readonly<{
  lookup(name: string, tenant: string): ScheduleFeatureLookup
  list(tenant: string): readonly ScheduleFeature[] | 'unreadable'
}> {
  return {
    lookup(name, tenant) {
      const listing = list<unknown>(tree.registry(), SCHEDULE_FEATURES_POINT, name, scopeOf(tenant))
      if (listing.kind !== 'read') return 'unreadable'
      const [one] = listing.conflicts.length === 0 ? listing.items : []
      return one !== undefined && holds(name, one.entry.item) ? one.entry.item : 'absent'
    },
    list(tenant) {
      const listing = list<unknown>(tree.registry(), SCHEDULE_FEATURES_POINT, null, scopeOf(tenant))
      if (listing.kind !== 'read') return 'unreadable'
      return listing.items.flatMap(({ entry }) =>
        holds(entry.key, entry.item) ? [entry.item] : [],
      )
    },
  }
}

/** Declares the point `schedule.features`, as an effect of its owner, the schedule row; it puts no feature. */
export function declareScheduleFeatures(ctx: Context): void {
  const tree = ctx.get(dynamisKey) as DynamisService
  ctx.effect(() => tree.put([declare(featuresContract)]), 'scheduleFeatures.declare')
}

/** Places one feature for the whole deployment, locked, as an effect of the caller: it leaves with the caller's scope. */
export function placeScheduleFeature(ctx: Context, feature: ScheduleFeature): void {
  const tree = ctx.get(dynamisKey) as DynamisService
  const placed = (by: Instance): Entry => ({
    point: SCHEDULE_FEATURES_POINT,
    key: feature.name,
    id: '',
    scope: deployment,
    rank: 0,
    digest: `${feature.name}@${by.fiber}#${by.generation}`,
    item: feature,
    lock: true,
  })
  ctx.effect(() => tree.put(by => [placed(by)]), 'scheduleFeatures.register')
}
