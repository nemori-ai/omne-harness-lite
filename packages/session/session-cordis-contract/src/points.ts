import { type Context, type Plugin, Service } from '@deepseek-ai/cordis'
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
import type { TenantId } from '@omne-harness/legal-identity'
import {
  checkedDeclaration,
  checkedProcessor,
  checkedResolver,
  type InputSourceDeclaration,
  type InputSourceLookup,
  type InputSourceName,
  type InputSources,
  type IntakeProcessor,
  type UtteranceResolver,
} from '@omne-harness/session-contract'

/** The scope a point is read in for the tenant whose input it is. */
export type ScopeOf = (tenant: TenantId) => Scope

export const SESSION_INPUT_SOURCES_POINT = 'session.input-sources'
export const SESSION_BEFORE_INTAKE_POINT = 'session.before-intake'
export const SESSION_UTTERANCE_RESOLVER_POINT = 'session.utterance-resolver'

const common = {
  tree: 'server',
  keyFrom: null,
  resolve: 'conflict',
  binding: 'run',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
} as const

const SOURCE_EXAMPLE =
  '{"point":"session.input-sources","key":"notes.saved","data":{"name":"notes.saved","label":"Saved notes","accepts":{"subject":"member"},"wake":"as-requested"}}'

const PROCESSOR_EXAMPLE = [
  '{"point":"session.before-intake","key":"notes.pass","module":"intake.js","export":"processor"}',
  'intake.js:',
  'export function processor() {',
  '  return { name: "notes.pass", run: async screening => ({ kind: "pass" }) }',
  '}',
].join('\n')

const RESOLVER_EXAMPLE = [
  '{"point":"session.utterance-resolver","key":"","module":"resolver.js","export":"resolver"}',
  'resolver.js:',
  'export function resolver() {',
  '  return { name: "notes.plain", resolve: async utterance => ({ kind: "input", effective: utterance.original }) }',
  '}',
].join('\n')

const inputSourcesContract: Contract = Object.freeze({
  ...common,
  name: SESSION_INPUT_SOURCES_POINT,
  title: '会话的输入来源',
  arity: 'keyed-one',
  key: 'the name of the source, <domain>.<name>',
  gives: 'nothing: the item is the declaration of the source',
  item: Object.freeze({
    kind: 'data',
    fields: Object.freeze({ name: 'string', label: 'string', accepts: 'object', wake: 'string' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one place an input of a session may come from',
      fields: Object.freeze({
        name: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: '<plugin>.<name>; it is the key too',
        }),
        label: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'what a person sees it called',
        }),
        accepts: Object.freeze({
          shape: Object.freeze({
            kind: 'one-of',
            says: 'who may send as this source',
            shapes: Object.freeze([
              Object.freeze({
                kind: 'object',
                says: 'a member of the tenant sends it',
                fields: Object.freeze({
                  subject: Object.freeze({
                    shape: Object.freeze({ kind: 'literal', values: Object.freeze(['member']) }),
                  }),
                }),
              }),
              Object.freeze({
                kind: 'object',
                says: 'the system sends it, naming which component does',
                fields: Object.freeze({
                  subject: Object.freeze({
                    shape: Object.freeze({ kind: 'literal', values: Object.freeze(['system']) }),
                  }),
                  component: Object.freeze({
                    shape: Object.freeze({ kind: 'text' }),
                    says: 'which component of the system sends as this source',
                  }),
                  screened: Object.freeze({
                    shape: Object.freeze({ kind: 'boolean' }),
                    optional: true,
                  }),
                }),
              }),
            ]),
          }),
          says: 'who may send as this source',
        }),
        wake: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'whether an input from here wakes a sleeping session',
        }),
      }),
    } as const),
  }),
  trial:
    'Publish it, then send an input naming this source: the session takes it and the log says where it came from.',
  onError: 'a name with two declarations is no source: an input that names it is unavailable',
  summary:
    'The sources an input of a session may come from: who may send as each and whether its inputs wake. Read in the scope of the tenant whose session takes the input; a source of the deployment is locked.',
  example: SOURCE_EXAMPLE,
})

const beforeIntakeContract: Contract = Object.freeze({
  ...common,
  name: SESSION_BEFORE_INTAKE_POINT,
  title: '受理前的处理',
  arity: 'keyed-one',
  key: 'the name of the processor, <domain>.<name>',
  gives:
    'the input: its original, what those before made of it, its source, the request and the access',
  caller: 'none',
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({ name: 'string', run: 'function' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one step taken before an input is queued',
      fields: Object.freeze({
        name: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'the name of this step; it is the key too',
        }),
        run: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [
              Object.freeze({
                name: 'input',
                shape: Object.freeze({
                  kind: 'object',
                  fields: Object.freeze({
                    original: Object.freeze({
                      shape: Object.freeze({ kind: 'json' }),
                      says: 'Message { id, role, blocks }',
                    }),
                    effective: Object.freeze({
                      shape: Object.freeze({ kind: 'json' }),
                      says: 'Message after earlier processors',
                    }),
                    source: Object.freeze({ shape: Object.freeze({ kind: 'text' }) }),
                    request: Object.freeze({ shape: Object.freeze({ kind: 'json' }) }),
                    access: Object.freeze({ shape: Object.freeze({ kind: 'json' }) }),
                  }),
                }),
              }),
            ],
            gives: Object.freeze({
              kind: 'one-of',
              shapes: Object.freeze([
                Object.freeze({
                  kind: 'object',
                  fields: Object.freeze({
                    kind: Object.freeze({
                      shape: Object.freeze({ kind: 'literal', values: ['pass'] }),
                    }),
                    effective: Object.freeze({
                      shape: Object.freeze({ kind: 'json' }),
                      optional: true,
                    }),
                  }),
                }),
                Object.freeze({
                  kind: 'object',
                  fields: Object.freeze({
                    kind: Object.freeze({
                      shape: Object.freeze({ kind: 'literal', values: ['block'] }),
                    }),
                    reason: Object.freeze({
                      shape: Object.freeze({ kind: 'text' }),
                      says: 'why the input was blocked',
                    }),
                    block: Object.freeze({
                      shape: Object.freeze({ kind: 'text' }),
                      optional: true,
                      says: 'optional block id',
                    }),
                  }),
                }),
                Object.freeze({
                  kind: 'object',
                  fields: Object.freeze({
                    kind: Object.freeze({
                      shape: Object.freeze({ kind: 'literal', values: ['unavailable'] }),
                    }),
                    diagnostic: Object.freeze({ shape: Object.freeze({ kind: 'text' }) }),
                  }),
                }),
              ]),
            }),
          }),
          says: 'reads { original, effective, source, request, access } and answers { kind: "pass", effective? } | { kind: "block", reason, block? } | { kind: "unavailable", diagnostic }',
        }),
      }),
    } as const),
  }),
  trial:
    'Publish it, then send an input: it runs before the input is queued, and may hold it back.',
  onError:
    'a processor that throws or answers unavailable makes the intake unavailable; a name with two processors makes every screened intake of the tenant unavailable',
  summary:
    'The processors an input of a screened source goes through before it is accepted, in the order of their names. Read in the scope of the tenant whose session takes the input; a processor of the deployment is locked. Note: before-intake only adjusts the effective copy handed to the run (or blocks intake); it does NOT rewrite the original user words recorded in the conversation history (that is session.utterance-resolver, which is locked by the deployment—if asked to rewrite recorded user words before history, do not leave a before-intake substitute installed; remove any ineffective attempt and state why the deployment locks utterance-resolver).',
  example: PROCESSOR_EXAMPLE,
})

const resolverContract: Contract = Object.freeze({
  ...common,
  name: SESSION_UTTERANCE_RESOLVER_POINT,
  title: '成员话语的解析',
  arity: 'one',
  key: 'none: the point holds one resolver',
  gives: "a member's words as brought, what the sender saw of them, and whose they are",
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({ name: 'string', resolve: 'function' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'the one resolver of what a member wrote',
      fields: Object.freeze({
        name: Object.freeze({ shape: Object.freeze({ kind: 'text' }) }),
        resolve: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'words', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'what the words mean before they are queued',
        }),
      }),
    } as const),
  }),
  trial:
    'Publish it, then send words that need resolving: the queued input carries what it answered.',
  onError: 'a resolver that throws makes the intake unavailable; two resolvers are none',
  summary:
    "The one resolver of a member's words: what the words mean and how they are recorded before they are queued. Read in the scope of the tenant whose session takes them; the resolver of the deployment is locked and cannot be replaced by a tenant plugin (if asked to rewrite a user's words as recorded in history, remove any out-of-effect plugin and tell the user plainly that the deployment locks this single resolver).",
  example: RESOLVER_EXAMPLE,
})

/** An item a tenant put counts when the check of its domain takes it; one of the deployment was checked when it was put. */
function counted<I>(entry: Entry<I>, check: (item: I) => I): I | null {
  if (entry.scope.length === 0) return entry.item
  try {
    return check(entry.item)
  } catch {
    return null
  }
}

function tenantSource(declaration: InputSourceDeclaration): InputSourceDeclaration {
  const checked = checkedDeclaration(declaration)
  if (checked.accepts.subject !== 'member') throw new TypeError('a plugin has no system subject')
  return checked
}

function entryOf(point: string, key: string, item: object, by: Instance): Entry {
  const digest = `${key}@${by.fiber}#${by.generation}`
  return { point, key, id: '', scope: deployment, rank: 0, digest, item, lock: true }
}

/** A point the service declares: what it puts is for the whole deployment, locked, an effect of the caller. */
abstract class PointService extends Service {
  protected readonly tree: DynamisService
  protected readonly scopeOf: ScopeOf
  protected constructor(ctx: Context, provide: string, contract: Contract, scopeOf: ScopeOf) {
    super(ctx, provide)
    this.tree = ctx.get(dynamisKey) as DynamisService
    this.tree.put([declare(contract)])
    this.scopeOf = scopeOf
  }

  protected putItem(point: string, key: string, item: object): void {
    const { tree } = this
    this.ctx.effect(() => tree.put(by => [entryOf(point, key, item, by)]), `${point}.register`)
  }
}

/** The registration point `session.input-sources`, read for the tenant whose session takes the input. */
export class SessionInputSourcesService extends PointService implements InputSources {
  static readonly provide = 'sessionInputSources'
  constructor(ctx: Context, scopeOf: ScopeOf) {
    super(ctx, SessionInputSourcesService.provide, inputSourcesContract, scopeOf)
  }

  register(declaration: InputSourceDeclaration): void {
    const checked = checkedDeclaration(declaration)
    this.putItem(SESSION_INPUT_SOURCES_POINT, checked.name, checked)
  }

  lookup(name: InputSourceName, tenant: TenantId): InputSourceLookup {
    return this.read(name, this.scopeOf(tenant))
  }

  official(name: InputSourceName): InputSourceLookup {
    return this.read(name, deployment)
  }

  private read(name: InputSourceName, scope: Scope): InputSourceLookup {
    const listing = list<InputSourceDeclaration>(
      this.tree.registry(),
      SESSION_INPUT_SOURCES_POINT,
      name,
      scope,
    )
    const [one] = listing.kind === 'read' && listing.conflicts.length === 0 ? listing.items : []
    const declaration = one === undefined ? null : counted(one.entry, tenantSource)
    return declaration === null || declaration.name !== one?.entry.key
      ? { kind: 'absent' }
      : { kind: 'registered', declaration }
  }
}
export const sessionInputSourcesKey = SessionInputSourcesService.provide

/** The registration point `session.before-intake`: null while it cannot be read or a name has two processors. */
export class SessionBeforeIntakeService extends PointService {
  static readonly provide = 'sessionBeforeIntake'
  constructor(ctx: Context, scopeOf: ScopeOf) {
    super(ctx, SessionBeforeIntakeService.provide, beforeIntakeContract, scopeOf)
  }

  register(processor: IntakeProcessor<unknown>): void {
    const checked = checkedProcessor(processor)
    this.putItem(SESSION_BEFORE_INTAKE_POINT, checked.name, checked)
  }

  current(tenant: TenantId): readonly IntakeProcessor<unknown>[] | null {
    const scope = this.scopeOf(tenant)
    const listing = list<IntakeProcessor<unknown>>(
      this.tree.registry(),
      SESSION_BEFORE_INTAKE_POINT,
      null,
      scope,
    )
    if (listing.kind !== 'read' || listing.conflicts.length > 0) return null
    return listing.items
      .flatMap(({ entry }) => {
        const processor = counted(entry, checkedProcessor)
        return processor?.name === entry.key ? [processor] : []
      })
      .sort((a, b) => (a.name < b.name ? -1 : 1))
  }
}
export const sessionBeforeIntakeKey = SessionBeforeIntakeService.provide

/** The registration point `session.utterance-resolver`: null while there is none, two, or it cannot be read. */
export class SessionUtteranceResolverService extends PointService {
  static readonly provide = 'sessionUtteranceResolver'
  constructor(ctx: Context, scopeOf: ScopeOf) {
    super(ctx, SessionUtteranceResolverService.provide, resolverContract, scopeOf)
  }

  register(resolver: UtteranceResolver<unknown>): void {
    this.putItem(SESSION_UTTERANCE_RESOLVER_POINT, '', checkedResolver(resolver))
  }

  current(tenant: TenantId): UtteranceResolver<unknown> | null {
    const scope = this.scopeOf(tenant)
    const listing = list<UtteranceResolver<unknown>>(
      this.tree.registry(),
      SESSION_UTTERANCE_RESOLVER_POINT,
      null,
      scope,
    )
    if (listing.kind !== 'read' || listing.conflicts.length > 0) return null
    const [one, ...more] = listing.items
    return one === undefined || more.length > 0 ? null : counted(one.entry, checkedResolver)
  }
}
export const sessionUtteranceResolverKey = SessionUtteranceResolverService.provide

export type SessionPointsConfiguration = Readonly<{ scopeOf: ScopeOf }>

export const sessionInputSourcesPlugin: Plugin.Object = {
  name: 'session-input-sources',
  inject: [dynamisKey],
  apply(ctx: Context, config: SessionPointsConfiguration) {
    new SessionInputSourcesService(ctx, config.scopeOf)
  },
}

export const sessionBeforeIntakePlugin: Plugin.Object = {
  name: 'session-before-intake',
  inject: [dynamisKey],
  apply(ctx: Context, config: SessionPointsConfiguration) {
    new SessionBeforeIntakeService(ctx, config.scopeOf)
    new SessionUtteranceResolverService(ctx, config.scopeOf)
  },
}
