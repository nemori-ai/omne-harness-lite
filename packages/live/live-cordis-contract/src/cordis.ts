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
import {
  intakeSourceProblem,
  LIVE_INTAKE_SOURCES_POINT,
  type IntakeListing,
  type IntakeSource,
  type LiveIntake,
  type LiveLegs,
  type TenantId,
} from '@omne-harness/live-contract'

/** The entries of the device side: an offer, the same offer again, leaving, losing the device's way in, the changes of one leg, whether a session has a call here, and the input sources of its calls. */
export type LiveDeviceLegs = Pick<
  LiveLegs,
  'offer' | 'recognize' | 'leave' | 'lose' | 'subscribe' | 'holds'
> &
  LiveIntake

/** The legs of this process, as a device reaches them. @owner packages/live/live-cordis-contract */
export abstract class LiveLegsService extends Service implements LiveDeviceLegs {
  static readonly provide = 'liveLegs'

  constructor(ctx: Context) {
    super(ctx, LiveLegsService.provide)
  }

  abstract readonly offer: LiveLegs['offer']
  abstract readonly recognize: LiveLegs['recognize']
  abstract readonly leave: LiveLegs['leave']
  abstract readonly lose: LiveLegs['lose']
  abstract readonly subscribe: LiveLegs['subscribe']
  abstract readonly holds: LiveLegs['holds']
  abstract readonly sources: LiveIntake['sources']
  abstract readonly switch: LiveIntake['switch']
}
export const liveLegsKey = LiveLegsService.provide

export const INTAKE_SOURCE_EXAMPLE = [
  'const ticker = {',
  '  name: "notes.ticker",',
  '  label: "Ticker",',
  '  enabled: false,',
  '  async start(host) {',
  '    let n = 0',
  '    const timer = setInterval(() => host.emit({ text: `tick ${++n}` }), 5000)',
  '    return () => clearInterval(timer)',
  '  },',
  '}',
  'putIntakeSource(ctx, ticker)',
].join('\n')

export const intakeSourcesContract: Contract = Object.freeze({
  name: LIVE_INTAKE_SOURCES_POINT,
  title: '通话的输入来源',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name of the source, <domain>.<name>',
  gives:
    'when a call opens and the person has the source on: the tenant and session of the call, the account of the member who pressed call, emit, which takes one entry { text, contents?, wake? } (up to 8 content references; text or contents, not neither), and fail(reason), which stops the source for that call',
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({
      name: 'string',
      label: 'string',
      enabled: 'boolean',
      start: 'function',
    }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one source the intake of a call may read from',
      fields: Object.freeze({
        name: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'the name of the source; it is the key too',
        }),
        label: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'what a person sees it called',
        }),
        enabled: Object.freeze({
          shape: Object.freeze({ kind: 'boolean' }),
          says: 'whether it is on in a call unless the tenant turns it off',
        }),
        start: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'call', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'opens it for one call and answers what stops it',
        }),
      }),
    } as const),
  }),
  trial: 'Publish it, then start a call: this source is one the intake reads from while it is on.',
  resolve: 'conflict',
  binding: 'run',
  onError:
    'a source whose start throws, runs past its time or gives no stop, or that emits no entry, stops for this call and the session is told which and why; the call goes on. A name with two sources starts neither',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  summary:
    'What else goes into an open call besides the voice: each source is started when a call connects and the person has it on, gives entries at its own pace, and is stopped when the call ends or the person turns it off. The text of an entry goes to the call, the entry with its original to the session the call spawned. Read for each call in the scope of its tenant; a source of the deployment is locked.',
  example: INTAKE_SOURCE_EXAMPLE,
})

export type ScopeOf = (tenant: TenantId) => Scope

/** The point as a tenant reads it now: a key with two sources is a conflict; an item that is no source is not there. */
export function intakeSourcesOn(
  tree: Pick<DynamisService, 'registry'>,
  scopeOf: ScopeOf,
): (tenant: TenantId) => IntakeListing {
  return tenant => {
    const listing = list<IntakeSource>(
      tree.registry(),
      LIVE_INTAKE_SOURCES_POINT,
      null,
      scopeOf(tenant),
    )
    if (listing.kind !== 'read') return { kind: 'unavailable' }
    const items = new Map<string, IntakeSource>()
    for (const { entry } of listing.items)
      if (intakeSourceProblem(entry.item) === null && entry.item.name === entry.key)
        items.set(entry.key, entry.item)
    const conflicts = [...new Set(listing.conflicts.flatMap(each => each.map(one => one.key)))]
    return { kind: 'read', items, conflicts }
  }
}

function entryOf(source: IntakeSource, by: Instance): Entry {
  const { name } = source
  const digest = `${name}@${by.fiber}#${by.generation}`
  return {
    point: LIVE_INTAKE_SOURCES_POINT,
    key: name,
    id: '',
    scope: deployment,
    rank: 0,
    digest,
    item: source,
    lock: true,
  }
}

/** Declares the point `live.intake-sources` for as long as the caller's scope lives. */
export function declareIntakeSources(ctx: Context): void {
  const tree = ctx.get(dynamisKey) as DynamisService
  ctx.effect(() => tree.put([declare(intakeSourcesContract)]), 'liveIntakeSources.declare')
}

/** Puts a source on the point for the whole deployment, locked, as an effect of the caller: it leaves with the caller's scope. */
export function putIntakeSource(ctx: Context, source: IntakeSource): void {
  const problem = intakeSourceProblem(source)
  if (problem !== null) throw new TypeError(problem)
  const tree = ctx.get(dynamisKey) as DynamisService
  ctx.effect(() => tree.put(by => [entryOf(source, by)]), 'liveIntakeSources.put')
}
