import {
  targetKey,
  NO_CONTRIBUTION,
  type DrbId,
  type ResourceKind,
  type ResourceRef,
  type Target,
} from '@omne-harness/drb-contract'
import { AGENT, ASKER, dir, TENANT, valueOf, world } from './world.ts'

export const thread = (identity: string): ResourceRef => ({ kind: 'mail', identity })
export const entryOf = (identity: string) => ({
  type: 'reply.received',
  scope: { kind: 'all' } as const,
  filter: { thread: { equals: identity } },
})
export const target = (identity: string): Target => ({
  kind: 'member',
  source: 'mcp.mail',
  entry: entryOf(identity),
})
export const whole = (drb: DrbId): Target => ({ kind: 'drb', drb })
/** A kind of mail threads: each is followed by one event type of one source; the thread `mute` cannot be. */
export const mailKind: ResourceKind = {
  title: 'Mail thread',
  reference: 'a thread by its id: {"kind":"mail","identity":"t1"}',
  resolve: async ref => ({ state: 'found', title: ref.identity, describe: 'a thread' }),
  availability: async () => ({ state: 'ready' }),
  operations: async () => ({ state: 'unsupported', reason: 'threads are only read here' }),
  changes: async ref =>
    ref.identity === 'mute'
      ? { state: 'unsupported', reason: 'this thread reports nothing' }
      : {
          state: 'observable',
          source: 'mcp.mail',
          filter: {},
          subscriptions: [entryOf(ref.identity)],
          standing: { state: 'watching' },
        },
  contributes: async () => NO_CONTRIBUTION,
  settle: async () => ({ state: 'done' }),
}
export const SESSION = { kind: 'session', consumer: 'session-1' } as const
export const ME = { kind: 'person' } as const

export async function campaign(kind: ResourceKind = mailKind) {
  const w = world(['/hidden'], { kinds: { mail: kind } })
  const id = await w.make('Spring', [
    ['zhang', thread('t1')],
    ['drafts', dir('/drafts')],
    ['li', thread('t2')],
    ['quiet', thread('mute')],
  ])
  valueOf(await w.services.use.use(ASKER, AGENT, 'session-1', id, 'u1'))
  /** What stands in the notification double for a recipient, as target keys. */
  const stands = (recipient: string) =>
    [...w.ports.notified.keys()]
      .filter(key => key.startsWith(`${recipient}\n`))
      .map(key => key.slice(recipient.length + 1))
      .sort()
  const keys = (...targets: readonly Target[]) => targets.map(targetKey).sort()
  const rows = async () => {
    const read = await w.store.following(TENANT)
    if (read.kind !== 'read') throw new Error('not read')
    return read.value
  }
  return { ...w, id, stands, keys, rows }
}
