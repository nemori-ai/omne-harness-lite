import { randomUUID } from 'node:crypto'
import { Service, type Context } from '@deepseek-ai/cordis'
import { declare, deployment, list, type Contract, type Scope } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { scopeOfLayer } from '@omne-harness/assets'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { WebSearchCodec } from '@omne-harness/tool-host-local/web'
import type { SearchEngineBinding } from './contracts.ts'
export type SearchEngineLease = Readonly<{
  binding: SearchEngineBinding
  release(): void | Promise<void>
}>
type HeldSearchEngine = SearchEngineBinding &
  Readonly<{
    lend?(): SearchEngineLease | undefined | Promise<SearchEngineLease | undefined>
    close?(): Promise<void>
  }>
export const WEB_SEARCH_ENGINES_POINT = 'web.search-engines'
const WEB_ENGINE_EXAMPLE = [
  '{"point":"web.search-engines","key":"notes-search","module":"engine.js","export":"engine"}',
  'engine.js:',
  'export function engine() {',
  '  return {',
  '    key: "notes-search",',
  '    generation: "notes-search/1",',
  '    codec: {',
  '      acceptsConfiguration: () => true,',
  '      encode: input => ({ ok: { method: "GET", headers: {}, query: { q: input.query } } }),',
  '      decode: () => ({ ok: [] }),',
  '    },',
  '    lend() { return { binding: this, release() {} } },',
  '  }',
  '}',
].join('\n')

const contract: Contract = {
  name: WEB_SEARCH_ENGINES_POINT,
  title: 'Web 搜索引擎',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the implementation key',
  gives: 'pure request encoding and response decoding',
  item: {
    kind: 'pure',
    fields: { codec: 'object', generation: 'string' },
    shape: {
      kind: 'object',
      says: 'one engine a web search is sent to',
      fields: {
        key: { shape: { kind: 'text' }, optional: true, says: 'the implementation key' },
        codec: { shape: { kind: 'json' }, says: 'how a search and its answer are written' },
        generation: {
          shape: { kind: 'text' },
          says: 'which generation of this engine is serving now',
        },
        lend: {
          shape: { kind: 'function', takes: [], gives: { kind: 'json' } },
          optional: true,
          says: 'lends a lease of this generation for one search',
        },
      },
    },
  },
  trial:
    'Publish one, create a web-search configuration naming its key as engine, and in a session run Web search.',
  resolve: 'conflict',
  binding: 'run',
  onError: 'conflict, absent or withdrawing engines reject new searches',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  summary:
    'Tenant scoped pure search protocol implementations; each binding retains its exact generation.',
  example: WEB_ENGINE_EXAMPLE,
}
export class WebSearchEnginesService extends Service {
  static readonly provide = 'webSearchEngines'
  private readonly incarnation = randomUUID()
  private readonly tree: DynamisService
  constructor(ctx: Context) {
    super(ctx, WebSearchEnginesService.provide)
    this.tree = ctx.get(dynamisKey) as DynamisService
    this.tree.put([declare(contract)])
  }
  register(key: string, codec: WebSearchCodec, scope: Scope = deployment): void {
    const { tree, incarnation } = this
    let close = () => Promise.resolve()
    tree.put(
      by => {
        let accepting = true
        let borrowers = 0
        const waiters: (() => void)[] = []
        const binding = { key, codec, generation: `${incarnation}/${by.fiber}#${by.generation}` }
        const held: HeldSearchEngine = {
          ...binding,
          lend() {
            if (!accepting) return undefined
            borrowers += 1
            let released = false
            return {
              binding,
              release() {
                if (released) return
                released = true
                borrowers -= 1
                if (borrowers === 0) for (const done of waiters.splice(0)) done()
              },
            }
          },
          close() {
            accepting = false
            return borrowers === 0
              ? Promise.resolve()
              : new Promise<void>(resolve => waiters.push(resolve))
          },
        }
        close = () => held.close!()
        return [
          {
            point: WEB_SEARCH_ENGINES_POINT,
            key,
            id: '',
            scope,
            rank: 0,
            digest: binding.generation,
            item: held,
          },
        ]
      },
      { drain: () => close() },
    )
  }
  async borrow(
    key: string,
    tenant: TenantId,
    generation: string,
  ): Promise<SearchEngineLease | undefined> {
    const encoded = tenantCodec.encode(tenant)
    if (!encoded.ok) return undefined
    const read = list<HeldSearchEngine>(
      this.tree.registry(),
      WEB_SEARCH_ENGINES_POINT,
      key,
      scopeOfLayer('tenant', encoded.value),
    )
    if (read.kind !== 'read' || read.conflicts.length !== 0 || read.items.length !== 1)
      return undefined
    const held = read.items[0]?.entry.item
    if (held?.generation !== generation) return undefined
    const binding = { key: held.key ?? key, generation: held.generation, codec: held.codec }
    if (typeof held.lend !== 'function') return { binding, release() {} }
    const lent = await Promise.resolve(held.lend()).catch(() => undefined)
    if (lent === undefined) return undefined
    return {
      binding: lent.binding ?? binding,
      release: () =>
        Promise.resolve(lent.release?.()).then(
          () => undefined,
          () => undefined,
        ),
    }
  }
  resolve(key: string, tenant: TenantId): SearchEngineBinding | undefined {
    const encoded = tenantCodec.encode(tenant)
    if (!encoded.ok) return undefined
    const read = list<HeldSearchEngine>(
      this.tree.registry(),
      WEB_SEARCH_ENGINES_POINT,
      key,
      scopeOfLayer('tenant', encoded.value),
    )
    if (read.kind !== 'read' || read.conflicts.length !== 0 || read.items.length !== 1)
      return undefined
    const held = read.items[0]?.entry.item
    return held === undefined
      ? undefined
      : { key: held.key ?? key, generation: held.generation, codec: held.codec }
  }
}
export const webSearchEnginesKey = WebSearchEnginesService.provide
