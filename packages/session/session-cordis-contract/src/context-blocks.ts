import type { Context } from '@deepseek-ai/cordis'
import { list, type Contract } from '@omne-harness/dynamis'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  decodeContextBlockKey,
  type ContextBlockKey,
  type ProducerRef,
  type SuppliedBlockDescriptor,
} from '@omne-harness/runtime-context-contract'
import type { SessionAccess, WorkSnapshot } from '@omne-harness/session-contract'
import { PointService, type ScopeOf } from './point-service.ts'

export const SESSION_CONTEXT_BLOCKS_POINT = 'session.context-blocks'

/** The most bytes the value of one contributed block may have, written as JSON. */
export const SESSION_BLOCK_BYTES = 8192

export type SessionBlockWork = Pick<
  WorkSnapshot,
  | 'residents'
  | 'contextScopes'
  | 'segment'
  | 'creation'
  | 'definition'
  | 'relation'
  | 'backgroundCalls'
  | 'changes'
  | 'run'
  | 'revisions'
>

/** A block every session of the release is born with: its own declaration, and who produces it. */
export type BornSessionBlock = Readonly<{
  key: ContextBlockKey
  producer: ProducerRef
  declaration: SuppliedBlockDescriptor<ContextBlockKey, unknown>
}>

export type SessionContextBlock = Readonly<{
  /** Asked before each step, as the coordinator of the session. null: no value for it; undefined: it cannot be read now. */
  read(access: SessionAccess<unknown>, work: SessionBlockWork): Promise<unknown>
  born?: BornSessionBlock
}>

/** A conflict is two contents under one key: neither counts. */
export type StandingSessionBlock = Readonly<{
  key: ContextBlockKey
  block: SessionContextBlock | 'conflict'
}>

export const SESSION_CONTEXT_BLOCKS_EXAMPLE =
  '{"point":"session.context-blocks","key":"notes.focus","data":{"from":"focus"}}'

export const SESSION_CONTEXT_BLOCKS_TRIAL =
  'Publish it, keep a value under <from>/<session> in the port storage, then send words to that session: the model is told the block. Change the value and send again: one change is told.'

const contract: Contract = Object.freeze({
  name: SESSION_CONTEXT_BLOCKS_POINT,
  title: '会话贡献块',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the key of the block, <plugin>.<name>; the model sees the block under it',
  gives:
    'before each step of a session: its access (the tenant, the session and its coordinator) and its work',
  item: Object.freeze({
    kind: 'pure',
    fields: Object.freeze({ read: 'function' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one thing the model of a session is kept told',
      fields: Object.freeze({
        read: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: Object.freeze([
              Object.freeze({ name: 'access', shape: Object.freeze({ kind: 'json' }) }),
              Object.freeze({ name: 'work', shape: Object.freeze({ kind: 'json' }) }),
            ]),
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: `the value for that session now, at most ${SESSION_BLOCK_BYTES} bytes of JSON; null when it has none`,
        }),
      }),
    } as const),
  }),
  trial: SESSION_CONTEXT_BLOCKS_TRIAL,
  resolve: 'conflict',
  binding: 'run',
  onError:
    'a block that cannot be read, is over its bytes or is put twice differently is told as unavailable with the reason; the step goes on',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  summary:
    'What the model of a session is kept told by other domains and plugins: in full once and again after a compaction, then only what changed. Read in the scope of the tenant of the session; a block of the deployment is locked.',
  example: SESSION_CONTEXT_BLOCKS_EXAMPLE,
})

const isKey = (key: string): key is ContextBlockKey => 'ok' in decodeContextBlockKey(key)

const counts = (scope: readonly string[], item: SessionContextBlock): boolean =>
  scope.length === 0 || (typeof item?.read === 'function' && item.born === undefined)

/**
 * The registration point `session.context-blocks`. A contribution grants nothing: the holder of the
 * session scopes registers a block in a scope and says who may read it.
 * @owner packages/session/session-cordis-contract
 */
export class SessionContextBlocksService extends PointService {
  static readonly provide = 'sessionContextBlocks'
  constructor(ctx: Context, scopeOf: ScopeOf) {
    super(ctx, SessionContextBlocksService.provide, contract, scopeOf)
  }

  register(key: ContextBlockKey, block: SessionContextBlock): void {
    this.putItem(SESSION_CONTEXT_BLOCKS_POINT, key, block)
  }

  current(tenant: TenantId): readonly StandingSessionBlock[] | null {
    const listing = list<SessionContextBlock>(
      this.tree.registry(),
      SESSION_CONTEXT_BLOCKS_POINT,
      null,
      this.scopeOf(tenant),
    )
    if (listing.kind !== 'read') return null
    const blocks = new Map<ContextBlockKey, StandingSessionBlock['block']>()
    for (const { entry } of listing.items)
      if (isKey(entry.key) && counts(entry.scope, entry.item)) blocks.set(entry.key, entry.item)
    for (const [entry] of listing.conflicts)
      if (entry !== undefined && isKey(entry.key)) blocks.set(entry.key, 'conflict')
    return [...blocks]
      .map(([key, block]) => ({ key, block }))
      .sort((a, b) => (a.key < b.key ? -1 : 1))
  }
}
export const sessionContextBlocksKey = SessionContextBlocksService.provide
