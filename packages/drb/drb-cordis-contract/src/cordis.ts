import { Service, type Context } from '@deepseek-ai/cordis'
import {
  DRB_RESOURCES_POINT,
  kindNameSchema,
  type DrbId,
  type DrbPorts,
  type DrbServices,
  type KindLookup,
  type ResourceKind,
  type ResourceKinds,
  type TenantId,
} from '@omne-harness/drb-contract'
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

/** @owner packages/drb/drb-cordis-contract */
export abstract class DrbService extends Service implements DrbServices {
  static readonly provide = 'drb'

  constructor(ctx: Context) {
    super(ctx, DrbService.provide)
  }

  abstract readonly manage: DrbServices['manage']
  abstract readonly use: DrbServices['use']
  abstract readonly operate: DrbServices['operate']
  abstract readonly close: DrbServices['close']
  abstract readonly attached: DrbServices['attached']
  abstract readonly selection: DrbServices['selection']
  abstract readonly outbox: DrbServices['outbox']
}
export const drbKey = DrbService.provide

export const RESOURCE_KIND_EXAMPLE = [
  '{"point":"drb.resources","key":"notes.board","module":"kind.js","export":"kind"}',
  'kind.js:',
  'export function kind() {',
  '  return {',
  '    title: "Notes board",',
  '    reference: \'a board by its id: {"kind":"notes.board","identity":"board-1"}\',',
  '    resolve: async ref => ({ state: "found", title: ref.identity, describe: "a board of notes" }),',
  '    availability: async () => ({ state: "ready" }),',
  '    operations: async () => ({ state: "unsupported", reason: "a board is read in its page" }),',
  '    changes: async () => ({ state: "query-only", how: "open the board" }),',
  '    contributes: async () => ({ roots: [], layer: [] }),',
  '    settle: async () => ({ state: "done" }),',
  '  }',
  '}',
].join('\n')

const textShape = Object.freeze({ kind: 'text' } as const)
const jsonShape = Object.freeze({ kind: 'json' } as const)
const refAndAsker = Object.freeze([
  Object.freeze({ name: 'ref', shape: jsonShape }),
  Object.freeze({ name: 'asker', shape: jsonShape }),
])

const OPERATION_SPEC_SHAPE = Object.freeze({
  kind: 'object',
  says: 'one operation DRB.do can run on a member by binding arguments to a target tool command',
  fields: Object.freeze({
    name: Object.freeze({ shape: textShape }),
    summary: Object.freeze({ shape: textShape }),
    parameters: Object.freeze({ shape: jsonShape, says: 'JSON Schema object of caller input' }),
    target: Object.freeze({
      shape: Object.freeze({
        kind: 'object',
        fields: Object.freeze({
          tool: Object.freeze({ shape: textShape, says: 'target tool name' }),
          command: Object.freeze({ shape: textShape, says: 'target command name' }),
        }),
      }),
    }),
    bind: Object.freeze({
      shape: Object.freeze({
        kind: 'function',
        takes: Object.freeze([
          Object.freeze({ name: 'input', shape: jsonShape }),
          Object.freeze({ name: 'scope', shape: jsonShape }),
        ]),
        gives: Object.freeze({
          kind: 'one-of',
          shapes: Object.freeze([
            Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                ok: Object.freeze({ shape: Object.freeze({ kind: 'literal', values: [true] }) }),
                arguments: Object.freeze({
                  shape: jsonShape,
                  says: 'arguments passed to target tool command',
                }),
                request: Object.freeze({ shape: textShape, optional: true }),
              }),
            }),
            Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                ok: Object.freeze({ shape: Object.freeze({ kind: 'literal', values: [false] }) }),
                reason: Object.freeze({ shape: textShape }),
              }),
            }),
          ]),
        }),
      }),
      says: 'maps caller input + member scope into { ok: true, arguments } for target.tool/target.command, or { ok: false, reason }',
    }),
    source: Object.freeze({
      optional: true,
      shape: Object.freeze({
        kind: 'function',
        takes: Object.freeze([Object.freeze({ name: 'input', shape: jsonShape })]),
        gives: jsonShape,
      }),
    }),
    conditions: Object.freeze({
      optional: true,
      shape: Object.freeze({ kind: 'array', item: textShape }),
    }),
    effect: Object.freeze({
      shape: Object.freeze({ kind: 'literal', values: ['internal', 'external'] }),
    }),
  }),
} as const)

const RESOURCE_KIND_SHAPE = Object.freeze({
  kind: 'object',
  says: 'one kind of resource a DRB can hold',
  fields: Object.freeze({
    title: Object.freeze({
      shape: textShape,
      says: 'what a person sees this kind called',
    }),
    reference: Object.freeze({
      shape: textShape,
      says: 'how a member of this kind is written, with one to copy',
    }),
    named: Object.freeze({
      optional: true,
      shape: Object.freeze({
        kind: 'function',
        takes: refAndAsker,
        gives: Object.freeze({
          kind: 'one-of',
          shapes: Object.freeze([
            Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                state: Object.freeze({
                  shape: Object.freeze({ kind: 'literal', values: ['named'] }),
                }),
                ref: Object.freeze({ shape: jsonShape }),
              }),
            }),
            Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                state: Object.freeze({
                  shape: Object.freeze({ kind: 'literal', values: ['not-found'] }),
                }),
                next: Object.freeze({ shape: textShape, optional: true }),
              }),
            }),
            Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                state: Object.freeze({
                  shape: Object.freeze({ kind: 'literal', values: ['basis-unavailable'] }),
                }),
                reason: Object.freeze({ shape: textShape }),
              }),
            }),
          ]),
        }),
      }),
      says: 'only for a kind whose members are known by something else than what is kept, such as a path: asked once when a member is put in. { state: "named", ref } with the reference to keep, of this kind | { state: "not-found", next? }, the same for one that is not there and one the asker may not see | { state: "basis-unavailable", reason }',
    }),
    resolve: Object.freeze({
      shape: Object.freeze({
        kind: 'function',
        takes: refAndAsker,
        gives: Object.freeze({
          kind: 'one-of',
          shapes: Object.freeze([
            Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                state: Object.freeze({
                  shape: Object.freeze({ kind: 'literal', values: ['found'] }),
                }),
                title: Object.freeze({ shape: textShape }),
                describe: Object.freeze({ shape: textShape }),
                bars: Object.freeze({
                  shape: Object.freeze({ kind: 'literal', values: [true] }),
                  optional: true,
                }),
              }),
            }),
            Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                state: Object.freeze({
                  shape: Object.freeze({ kind: 'literal', values: ['not-found'] }),
                }),
              }),
            }),
            Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                state: Object.freeze({
                  shape: Object.freeze({ kind: 'literal', values: ['basis-unavailable'] }),
                }),
                reason: Object.freeze({ shape: textShape }),
              }),
            }),
          ]),
        }),
      }),
      says: '{ state: "found", title, describe, bars? } | { state: "not-found" } | { state: "basis-unavailable", reason }; bars: true when what it gives may keep other directories from being written, so nothing may be written while that was never told',
    }),
    availability: Object.freeze({
      shape: Object.freeze({
        kind: 'function',
        takes: refAndAsker,
        gives: Object.freeze({
          kind: 'one-of',
          shapes: Object.freeze([
            Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                state: Object.freeze({
                  shape: Object.freeze({ kind: 'literal', values: ['ready'] }),
                }),
                unfinished: Object.freeze({ shape: textShape, optional: true }),
              }),
            }),
            Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                state: Object.freeze({
                  shape: Object.freeze({ kind: 'literal', values: ['missing'] }),
                }),
                condition: Object.freeze({ shape: textShape }),
                next: Object.freeze({ shape: textShape }),
                unfinished: Object.freeze({ shape: textShape, optional: true }),
              }),
            }),
            Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                state: Object.freeze({
                  shape: Object.freeze({
                    kind: 'literal',
                    values: ['unavailable', 'basis-unavailable'],
                  }),
                }),
                reason: Object.freeze({ shape: textShape }),
                lastKnown: Object.freeze({ shape: jsonShape, optional: true }),
                unfinished: Object.freeze({ shape: textShape, optional: true }),
              }),
            }),
          ]),
        }),
      }),
      says: '{ state: "ready" } | { state: "missing", condition, next } | { state: "unavailable" | "basis-unavailable", reason }; unfinished on any of them: one sentence on what is not done in it yet',
    }),
    operations: Object.freeze({
      shape: Object.freeze({
        kind: 'function',
        takes: Object.freeze([
          Object.freeze({ name: 'ref', shape: jsonShape }),
          Object.freeze({ name: 'role', shape: jsonShape }),
          Object.freeze({ name: 'asker', shape: jsonShape }),
        ]),
        gives: Object.freeze({
          kind: 'one-of',
          shapes: Object.freeze([
            Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                state: Object.freeze({
                  shape: Object.freeze({ kind: 'literal', values: ['supported'] }),
                }),
                value: Object.freeze({
                  shape: Object.freeze({ kind: 'array', item: OPERATION_SPEC_SHAPE }),
                }),
              }),
            }),
            Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                state: Object.freeze({
                  shape: Object.freeze({ kind: 'literal', values: ['unsupported'] }),
                }),
                reason: Object.freeze({ shape: textShape }),
              }),
            }),
          ]),
        }),
      }),
      says: '{ state: "supported", value: OperationSpec[] } | { state: "unsupported", reason }',
    }),
    changes: Object.freeze({
      shape: Object.freeze({
        kind: 'function',
        takes: refAndAsker,
        gives: Object.freeze({
          kind: 'one-of',
          shapes: Object.freeze([
            Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                state: Object.freeze({
                  shape: Object.freeze({ kind: 'literal', values: ['observable'] }),
                }),
                source: Object.freeze({ shape: textShape }),
                filter: Object.freeze({ shape: jsonShape }),
                subscriptions: Object.freeze({ shape: jsonShape, optional: true }),
                standing: Object.freeze({ shape: jsonShape, optional: true }),
              }),
            }),
            Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                state: Object.freeze({
                  shape: Object.freeze({ kind: 'literal', values: ['query-only'] }),
                }),
                how: Object.freeze({ shape: textShape }),
              }),
            }),
            Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                state: Object.freeze({
                  shape: Object.freeze({ kind: 'literal', values: ['unsupported'] }),
                }),
                reason: Object.freeze({ shape: textShape }),
              }),
            }),
          ]),
        }),
      }),
      says: '{ state: "observable", source, filter } | { state: "query-only", how } | { state: "unsupported", reason }',
    }),
    contributes: Object.freeze({
      shape: Object.freeze({
        kind: 'function',
        takes: refAndAsker,
        gives: Object.freeze({
          kind: 'object',
          fields: Object.freeze({
            roots: Object.freeze({
              shape: Object.freeze({ kind: 'array', item: jsonShape }),
            }),
            layer: Object.freeze({ shape: Object.freeze({ kind: 'array', item: jsonShape }) }),
          }),
        }),
      }),
      says: '{ roots: [], layer: { key, source }[] }; a kind put here gives no directories: register the directory as a workspace and add that',
    }),
    settle: Object.freeze({
      shape: Object.freeze({
        kind: 'function',
        takes: Object.freeze([
          Object.freeze({ name: 'ref', shape: jsonShape }),
          Object.freeze({ name: 'event', shape: textShape }),
          Object.freeze({ name: 'drb', shape: textShape }),
          Object.freeze({ name: 'asker', shape: jsonShape }),
        ]),
        gives: Object.freeze({
          kind: 'one-of',
          shapes: Object.freeze([
            Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                state: Object.freeze({
                  shape: Object.freeze({ kind: 'literal', values: ['done'] }),
                }),
                verified: Object.freeze({
                  shape: Object.freeze({ kind: 'boolean' }),
                  optional: true,
                }),
                note: Object.freeze({ shape: textShape, optional: true }),
              }),
            }),
            Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                state: Object.freeze({
                  shape: Object.freeze({ kind: 'literal', values: ['basis-unavailable'] }),
                }),
                reason: Object.freeze({ shape: textShape }),
              }),
            }),
          ]),
        }),
      }),
      says: '{ state: "done", verified?, note? } | { state: "basis-unavailable", reason }',
    }),
  }),
} as const)

const resourcesContract: Contract = Object.freeze({
  name: DRB_RESOURCES_POINT,
  title: 'DRB 的资源种类',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name of the resource kind: <domain> or <domain>.<kind>',
  gives:
    'the reference and the role of a member with who asks; when a member settles, also the event and the DRB',
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({
      title: 'string',
      reference: 'string',
      resolve: 'function',
      availability: 'function',
      operations: 'function',
      changes: 'function',
      contributes: 'function',
      settle: 'function',
    }),
    shape: RESOURCE_KIND_SHAPE,
  }),
  trial:
    'Publish it, then in a session DRB create with a member of your kind: DRB show tells what each of the six answered.',
  resolve: 'conflict',
  binding: 'run',
  onError:
    'a kind that throws, runs out of time or gives no answer leaves only its member with a basis that is unavailable; a name with two kinds is absent, and so is a kind that does not hold',
  version: 1,
  revision: 6,
  keys: 'public',
  conformance: 'resourceKindCases in @omne-harness/drb-contract/testing',
  summary:
    'The kinds of resource a DRB can hold: each item answers for the members of its kind what they are, whether they can be used, what can be done with them, whether their changes can be subscribed to, what a session that selects the DRB gets, and what ends with it. Read in the scope of the tenant who asks; the kind of the deployment is locked.',
  example: RESOURCE_KIND_EXAMPLE,
})

const FUNCTIONS = ['resolve', 'availability', 'operations', 'changes', 'contributes', 'settle']

export function resourceKindProblem(item: unknown): string | null {
  if (typeof item !== 'object' || item === null) return 'not a resource kind: no object'
  const kind = item as Record<string, unknown>
  if (typeof kind['title'] !== 'string') return 'not a resource kind: title is no text'
  if (typeof kind['reference'] !== 'string' || kind['reference'] === '')
    return 'not a resource kind: reference is no text'
  if (![undefined, true].includes(kind['directory'] as true | undefined))
    return 'not a resource kind: directory is true or left out'
  if (!['undefined', 'function'].includes(typeof kind['named']))
    return 'not a resource kind: named is a function or left out'
  const missing = FUNCTIONS.find(name => typeof kind[name] !== 'function')
  return missing === undefined ? null : `not a resource kind: ${missing} is no function`
}

export type ScopeOf = (tenant: TenantId) => Scope

const checked = new WeakMap<object, string | null>()
function holds(item: unknown): item is ResourceKind {
  if (typeof item !== 'object' || item === null) return false
  if (!checked.has(item)) checked.set(item, resourceKindProblem(item))
  return checked.get(item) === null
}

/** Which directories an agent may read and write is for the deployment to say: a kind from a layer inside it gives none. */
const heldIn = ({ item, scope }: Entry): ResourceKind | undefined =>
  holds(item) && (item.directory === undefined || scope.length === deployment.length)
    ? item
    : undefined

/** The point as a tenant reads it now: a key with two kinds, or with a kind that does not hold, is absent. */
export function resourcesOn(
  tree: Pick<DynamisService, 'registry'>,
  scopeOf: ScopeOf,
): ResourceKinds {
  return {
    lookup(name: string, tenant: TenantId): KindLookup {
      const listing = list<ResourceKind>(
        tree.registry(),
        DRB_RESOURCES_POINT,
        name,
        scopeOf(tenant),
      )
      if (listing.kind !== 'read' || listing.conflicts.length > 0) return { kind: 'absent' }
      const entry = listing.items[0]?.entry
      const resource = entry === undefined ? undefined : heldIn(entry)
      return resource === undefined ? { kind: 'absent' } : { kind: 'registered', resource }
    },
    list(tenant: TenantId) {
      const listing = list<ResourceKind>(
        tree.registry(),
        DRB_RESOURCES_POINT,
        null,
        scopeOf(tenant),
      )
      if (listing.kind !== 'read') return undefined
      return listing.items.flatMap(({ entry }) => {
        const resource = heldIn(entry)
        return resource === undefined ? [] : [{ name: entry.key, resource }]
      })
    },
  }
}

function entryOf(key: string, item: object, by: Instance): Entry {
  return {
    point: DRB_RESOURCES_POINT,
    key,
    id: '',
    scope: deployment,
    rank: 0,
    digest: `${key}@${by.fiber}#${by.generation}`,
    item,
    lock: true,
  }
}

/** Puts a resource kind on the point for the whole deployment, locked, as an effect of the caller: it leaves with the caller's scope. */
export function putResourceKind(ctx: Context, name: string, kind: ResourceKind): void {
  if (!kindNameSchema.safeParse(name).success)
    throw new TypeError(`"${name}" is no name of a resource kind: <domain> or <domain>.<kind>`)
  const problem = resourceKindProblem(kind)
  if (problem !== null) throw new TypeError(problem)
  const tree = ctx.get(dynamisKey) as DynamisService
  ctx.effect(() => tree.put(by => [entryOf(name, kind, by)]), 'drbResources.register')
}

export abstract class DrbResourcesService extends Service implements ResourceKinds {
  static readonly provide = 'drbResources'

  constructor(ctx: Context) {
    super(ctx, DrbResourcesService.provide)
    ;(ctx.get(dynamisKey) as DynamisService).put([declare(resourcesContract)])
  }

  register(name: string, kind: ResourceKind): void {
    putResourceKind(this.ctx, name, kind)
  }

  abstract lookup(name: string, tenant: TenantId): KindLookup
  abstract list(tenant: TenantId): ReturnType<ResourceKinds['list']>
}
export const drbResourcesKey = DrbResourcesService.provide

/** The ports of DRB that other domains adapt. Attaching is the effect of the caller: the port leaves with the caller's scope. */
export abstract class DrbPortsService extends Service {
  static readonly provide = 'drbPorts'

  constructor(ctx: Context) {
    super(ctx, DrbPortsService.provide)
  }

  attach<K extends keyof DrbPorts>(name: K, port: NonNullable<DrbPorts[K]>): void {
    this.ctx.effect(() => this.hold(name, port), `drbPorts.attach.${name}`)
  }

  protected abstract hold<K extends keyof DrbPorts>(
    name: K,
    port: NonNullable<DrbPorts[K]>,
  ): () => void

  abstract current(): DrbPorts
}
export const drbPortsKey = DrbPortsService.provide

/** The writes of the DRB store that are told: each names what kind of commit may have landed. */
export const DRB_WRITES = [
  'create',
  'adjust',
  'sleep',
  'operation',
  'note',
  'close',
  'attach',
  'attachEnd',
  'pending',
  'dropOutbox',
] as const
export type DrbWrite = (typeof DRB_WRITES)[number]

export type DrbChangeListener = (tenant: TenantId, write?: DrbWrite, drb?: DrbId) => void

/** Tells that the DRBs of a tenant may have changed, and by which kind of write. It carries no content: who hears it reads again. */
export abstract class DrbChangesService extends Service {
  static readonly provide = 'drbChanges'

  constructor(ctx: Context) {
    super(ctx, DrbChangesService.provide)
  }

  abstract subscribe(listener: DrbChangeListener): () => void
}
export const drbChangesKey = DrbChangesService.provide

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * Who uses the DRBs of a tenant may have changed (`moved`: a consumer selected another DRB,
     * or none), or a consumer of the tenant turned busy (`busy`). The adapter of the consumers
     * dispatches it after the commit that made it so. It is a wake-up only, not a source of fact:
     * the idle pass reads the consumers port.
     *
     * @mode parallel
     */
    'drb-cordis-contract/users-changed'(tenant: TenantId, how: 'moved' | 'busy'): void
  }
}
