import { Service, type Context } from '@deepseek-ai/cordis'
import type {
  EnabledExtension,
  ExtensionInput,
  ExtensionPosition,
  ExtensionInvocationResult,
  Failure,
  LoopPointInput,
  LoopPointPosition,
  SystemExtensions,
} from '@omne-harness/agent-contract'
import { isLoopPointPosition } from '@omne-harness/agent-contract'
import {
  declare,
  deployment,
  list,
  type Contract,
  type Entry,
  type Instance,
} from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { z } from 'zod'
import { listingOf } from '../../entry/official-listing.ts'
import { defineRow } from '../../row.ts'

export const SYSTEM_EXTENSIONS_KEY = 'harnessSystemExtensions'
const OWNER = 'systemExtensions'

/** One contribution to the trusted system extensions of this release: its members and how each is run. */
export type SystemExtensionProvider = Readonly<{
  name: string
  members: readonly EnabledExtension<ExtensionPosition>[]
  invoke(
    access: Readonly<{ principal: unknown; tenant: TenantId }>,
    member: EnabledExtension<ExtensionPosition>,
    input: ExtensionInput | LoopPointInput,
    signal: AbortSignal,
  ): Promise<ExtensionInvocationResult>
}>

const unavailable = (diagnostic: string): Outcome<never, Failure> =>
  fail({ kind: 'unavailable', owner: OWNER, diagnostic })
const same = (left: unknown, right: unknown): boolean =>
  JSON.stringify(left) === JSON.stringify(right)

export const SYSTEM_EXTENSIONS_POINT = 'harness.system-extensions'

const SYSTEM_EXTENSION_EXAMPLE = [
  'The deployment puts one, it is not published:',
  '{ point: "harness.system-extensions", key: "<name>", item: { name, members, invoke } }',
].join('\n')

const systemExtensionsContract: Contract = Object.freeze({
  name: SYSTEM_EXTENSIONS_POINT,
  title: '受信的系统扩展',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name of the contribution, as the release declares it',
  gives: 'one member of the contribution: the principal, the tenant and the input of one run',
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({ name: 'string', members: 'array', invoke: 'function' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one system extension and the members it brings',
      fields: Object.freeze({
        name: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'the name of this extension; it is the key too',
        }),
        members: Object.freeze({
          shape: Object.freeze({ kind: 'array', item: Object.freeze({ kind: 'json' }) }),
          says: 'what it brings, each with the name a caller reaches it by',
        }),
        invoke: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'call', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'runs one of its members and answers what that member gave',
        }),
      }),
    } as const),
  }),
  trial: 'It is put by the deployment; a call of one of its members answers through invoke.',
  example: SYSTEM_EXTENSION_EXAMPLE,
  resolve: 'conflict',
  binding: 'run',
  onError:
    'a declared name with two contributions is away: the members answer unavailable and none of its members runs',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  scopes: Object.freeze({
    only: 'deployment',
    why: 'judges-or-records',
    note: 'A system extension judges the work of a run, such as whether what was asked is done; a tenant cannot put one.',
  }),
  summary:
    'The trusted system extensions, one contribution per declared name, in the order the release declares them. Read for the whole deployment.',
})

/** The point system extensions are contributed at. A contribution leaves with the scope of its caller. */
export class SystemExtensionsRegistry extends Service {
  private readonly tree: DynamisService
  private readonly declared: readonly string[]

  constructor(ctx: Context, declared: readonly string[]) {
    super(ctx, SYSTEM_EXTENSIONS_KEY)
    this.tree = ctx.get(dynamisKey) as DynamisService
    this.tree.put([declare(systemExtensionsContract)])
    this.declared = declared
  }

  contribute(provider: SystemExtensionProvider): void {
    const { tree } = this
    const key = provider.name
    const placed = (by: Instance): Entry => ({
      point: SYSTEM_EXTENSIONS_POINT,
      key,
      id: '',
      scope: deployment,
      rank: 0,
      digest: `${key}@${by.fiber}#${by.generation}`,
      item: provider,
    })
    this.ctx.effect(() => tree.put(by => [placed(by)]), `system-extensions.${key}`)
  }

  /** The members in the declared order. A declared contribution that is away or put twice is a failure, never no member. */
  members(): Outcome<readonly EnabledExtension<ExtensionPosition>[], Failure> {
    const { held, twice } = this.read()
    const away = this.declared.find(name => !held.has(name))
    if (away === undefined)
      return succeed(this.declared.flatMap(name => held.get(name)?.members ?? []))
    return twice.has(away)
      ? unavailable(`the system extensions of ${away} are contributed twice`)
      : unavailable(`the system extensions of ${away} are away`)
  }

  /** The contribution a recorded member belongs to, by its declaration and its exact implementation. */
  find(member: EnabledExtension<ExtensionPosition>): SystemExtensionProvider | undefined {
    const { held } = this.read()
    return [...held.values()].find(provider => provider.members.some(own => same(own, member)))
  }

  private read(): Readonly<{ held: Map<string, SystemExtensionProvider>; twice: Set<string> }> {
    const listing = list<SystemExtensionProvider>(
      this.tree.registry(),
      SYSTEM_EXTENSIONS_POINT,
      null,
      deployment,
    )
    if (listing.kind !== 'read') return { held: new Map(), twice: new Set() }
    return {
      held: new Map(listing.items.map(({ entry }) => [entry.key, entry.item])),
      twice: new Set(
        listing.conflicts.flatMap(([entry]) => (entry === undefined ? [] : [entry.key])),
      ),
    }
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    [SYSTEM_EXTENSIONS_KEY]: SystemExtensionsRegistry
  }
}

/** The port of the system source for the Agent host: the registry is asked at each read. Without it there is no system source. */
export function systemExtensionsOf(ctx: Context): SystemExtensions<unknown> {
  const registry = () => ctx.get(SYSTEM_EXTENSIONS_KEY) as SystemExtensionsRegistry | undefined
  return {
    async read() {
      const members = registry()?.members() ?? succeed([])
      if ('failure' in members) return members
      return succeed(
        members.ok.filter(
          (member): member is EnabledExtension => !isLoopPointPosition(member.declaration.position),
        ),
      )
    },
    async readPoint({ point }) {
      const members = registry()?.members() ?? succeed([])
      if ('failure' in members) return members
      return succeed(
        members.ok.filter(
          (member): member is EnabledExtension<LoopPointPosition> =>
            member.declaration.position === point,
        ),
      )
    },
    async resolve({ passage, principal, tenant }) {
      const { declaration, implementation } = passage
      const member = { declaration, implementation }
      const provider = registry()?.find(member)
      if (provider === undefined) return unavailable(`no system extension is ${declaration.name}`)
      return succeed({
        implementation,
        invoke: (input, signal) => provider.invoke({ principal, tenant }, member, input, signal),
      })
    },
  }
}

const names = z.array(z.string().min(1))
/** `declared` comes before what the official Plugins bring, `last` after it. */
export const systemExtensionsConfig = z.strictObject({ declared: names, last: names })

/** The registry of the trusted system extensions, with the names this release declares. */
export const systemExtensionsRow = defineRow({
  row: 'system-extensions',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [SYSTEM_EXTENSIONS_KEY],
    injects: [dynamisKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'system-extensions',
    inject: [dynamisKey],
    Config: systemExtensionsConfig,
    apply(ctx: Context, config: z.infer<typeof systemExtensionsConfig>) {
      const official = listingOf(ctx).keysAt(SYSTEM_EXTENSIONS_POINT)
      new SystemExtensionsRegistry(ctx, [...config.declared, ...official, ...config.last])
    },
  },
})
