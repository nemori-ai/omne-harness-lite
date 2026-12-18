import { type Context, type Plugin, Service } from '@deepseek-ai/cordis'
import { type Contract, declare, deployment, list, type Scope } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import {
  type CommandCatalog,
  ENTRY_SOURCES_POINT,
  type EntrySource,
  type EntrySourceSlot,
  isName,
} from '@omne-harness/slash-command-contract'

const entrySourcesContract: Contract = Object.freeze({
  name: ENTRY_SOURCES_POINT,
  title: '斜杠命令的来源',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name the source registers under; it also declares one namespace',
  gives: 'the asking tenant, subject and session; the named entry when one is taken',
  caller: Object.freeze({ argument: 0, field: 'principal' }),
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({
      name: 'string',
      space: 'string',
      official: 'boolean',
      list: 'function',
      take: 'function',
    }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one source of the slash commands a person can type',
      fields: Object.freeze({
        name: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'the name of this source; it is the key too',
        }),
        space: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'the namespace its commands are typed under',
        }),
        official: Object.freeze({
          shape: Object.freeze({ kind: 'boolean' }),
          says: 'whether it comes with the release rather than from a tenant',
        }),
        list: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'asking', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'the commands it has for this asker now',
        }),
        take: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [
              Object.freeze({ name: 'asking', shape: Object.freeze({ kind: 'json' }) }),
              Object.freeze({ name: 'call', shape: Object.freeze({ kind: 'json' }) }),
            ],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'runs one of its commands and answers what it made',
        }),
      }),
    } as const),
  }),
  trial: 'Publish it, then type a slash in its namespace: its commands are among the ones offered.',
  resolve: 'conflict',
  binding: 'run',
  onError:
    "a source whose listing throws, times out or names an entry outside its namespace is marked missing; the other sources answer as usual. A tenant's source whose name is not its key, or whose name or namespace is not a name, is not in service",
  version: 1,
  revision: 3,
  keys: 'public',
  conformance: null,
  summary:
    'The sources of command entries: each lists and hands over the entries of one namespace. Read in the scope of the tenant who asks; an official source is locked, and only one put for the whole deployment is official.',
  example: [
    '{"point":"slash-command.entry-sources","key":"notes","module":"commands.js","export":"commands"}',
    'commands.js:',
    'const origin = { name: "notes:weekly", layer: "plugin", version: "1", digest: "notes-weekly-1" }',
    'export function commands() {',
    '  return {',
    '    name: "notes",',
    '    space: "notes",',
    '    official: false,',
    '    list: async () => ({ ok: [{ space: "notes", name: "weekly", kind: "prompt", title: "Write the weekly notes" }] }),',
    '    take: async (asker, naming) =>',
    '      naming.name === "weekly" ? { ok: { kind: "text", text: "Write the weekly notes.", origin } } : { failure: "not-listed" },',
    '  }',
    '}',
  ].join('\n'),
})

type Item<P> = EntrySource<P> & Readonly<{ official: boolean }>

const OPTIONAL = ['candidates', 'watch'] as const

/** A tenant's source is taken when its name is its key, its name and namespace are names, and what it may answer is a function. */
const tenantSource = <P>(key: string, item: Item<P>): boolean =>
  item.name === key &&
  isName(item.name) &&
  isName(item.space) &&
  OPTIONAL.every(name => item[name] === undefined || typeof item[name] === 'function')

/** @owner packages/slash-command/slash-command-cordis-contract */
export class CommandEntrySourcesService<P> extends Service {
  static readonly provide = 'commandEntrySources'
  protected readonly tree: DynamisService
  private readonly inflight = new Map<string, Set<symbol>>()
  private readonly idle = new Map<string, (() => void)[]>()
  constructor(ctx: Context) {
    super(ctx, CommandEntrySourcesService.provide)
    const tree = ctx.get(dynamisKey) as DynamisService
    tree.put([declare(entrySourcesContract)])
    this.tree = tree
  }

  /** The sources in service for the one who asks. A name with two sources has none; a point that cannot be read gives none. */
  sources(asker: Scope): readonly EntrySourceSlot<P>[] {
    const read = list<Item<P>>(this.tree.registry(), ENTRY_SOURCES_POINT, null, asker)
    if (read.kind !== 'read') return []
    return read.items.flatMap(({ entry }) =>
      entry.scope.length === 0 || tenantSource(entry.key, entry.item)
        ? [
            {
              source: entry.item,
              official: entry.item.official === true && entry.scope.length === 0,
            },
          ]
        : [],
    )
  }

  /** One taking from this source is in flight until the returned function is called. */
  hold(name: string): () => void {
    const held = this.inflight.get(name) ?? new Set<symbol>()
    this.inflight.set(name, held)
    const mark = Symbol('source-take')
    held.add(mark)
    return () => {
      held.delete(mark)
      if (held.size > 0) return
      for (const wake of this.idle.get(name) ?? []) wake()
      this.idle.delete(name)
    }
  }

  /** A source goes on the point as the one who contributes; it is taken off once its takings in flight have ended. */
  contribute(
    source: EntrySource<P>,
    options: Readonly<{ official: boolean }> = { official: false },
  ): void {
    if (!isName(source.name) || !isName(source.space))
      throw new TypeError(
        `${JSON.stringify(source.name)} or ${JSON.stringify(source.space)} is not a source name`,
      )
    const { tree } = this
    const item: Item<P> = Object.freeze({ ...source, official: options.official })
    const drained = (): Promise<void> =>
      (this.inflight.get(source.name)?.size ?? 0) === 0
        ? Promise.resolve()
        : new Promise(resolve => {
            this.idle.set(source.name, [...(this.idle.get(source.name) ?? []), resolve])
          })
    this.ctx.effect(
      () =>
        tree.put(
          by => [
            {
              point: ENTRY_SOURCES_POINT,
              key: source.name,
              id: '',
              scope: deployment,
              rank: 0,
              digest: `${source.name}@${by.fiber}#${by.generation}`,
              item,
              ...(options.official && { lock: true as const }),
            },
          ],
          { drain: drained },
        ),
      'commandEntrySources.contribute',
    )
  }
}
export const commandEntrySourcesKey = CommandEntrySourcesService.provide

export const commandEntrySourcesPlugin: Plugin.Object = {
  name: 'command-entry-sources',
  inject: [dynamisKey],
  apply(ctx: Context) {
    new CommandEntrySourcesService(ctx)
  },
}

/** @owner packages/slash-command/slash-command-cordis-contract */
export abstract class CommandCatalogService<P> extends Service implements CommandCatalog<P> {
  static readonly provide = 'commandCatalog'
  constructor(ctx: Context) {
    super(ctx, CommandCatalogService.provide)
  }
  abstract readonly read: CommandCatalog<P>['read']
  abstract readonly take: CommandCatalog<P>['take']
  abstract readonly candidates: CommandCatalog<P>['candidates']
}
export const commandCatalogKey = CommandCatalogService.provide
