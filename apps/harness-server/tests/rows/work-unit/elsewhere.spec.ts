// The change feeds the access rows hand their observations: a write of this process, and a commit another process made
// in the tenant, both tell an observer 'may have changed'.
import { Context } from '@deepseek-ai/cordis'
import { canvasChangesKey } from '@omne-harness/canvas-cordis-contract/cordis'
import { drbChangesKey } from '@omne-harness/drb-cordis-contract/cordis'
import { notificationChangesKey } from '@omne-harness/notification-cordis-contract/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { FileNewsListener, InstanceId } from '@omne-harness/workspace-contract'
import { workspaceContentsKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { workspaceStorageDomain } from '@omne-harness/workspace-local'
import { describe, expect, it, vi } from 'vitest'
import { localityKey } from '../../../src/locality/index.ts'
import { canvasChangesOf } from '../../../src/rows/canvas-access/index.ts'
import { mcpStatusOf } from '../../../src/rows/mcp-access/index.ts'
import { drbChangesOf, drbMovesElsewhere } from '../../../src/rows/drb-access/index.ts'
import { notificationChangesOf } from '../../../src/rows/notification-access/index.ts'
import { sessionListChangesOf } from '../../../src/rows/session-access/index.ts'
import { sessionListChangesKey } from '../../../src/rows/session-list-changes.ts'
import { workspaceFileChangesOf } from '../../../src/rows/workspace-access/index.ts'
import { HEEDED } from '../../../src/rows/work-unit/heeded.ts'
import { fixtureTenant } from '../../entry/support.ts'
import { slotPeers } from '../../support/slot-peers.ts'

const encoded = tenantCodec.encode(fixtureTenant('a'))
if (!encoded.ok) throw new Error('fixture tenant')
const TENANT_TEXT = encoded.value
const A = JSON.stringify({ organization: 'org_a', account: 'acc_a' })
const B = JSON.stringify({ organization: 'org_b', account: 'acc_b' })

type Told = (tenant: string) => void

/** A tree with one change feed of its own and, unless `alone`, tenant units that tell of other processes' commits. */
function tree(key: string, feed: object, alone = false) {
  const ctx = new Context()
  const elsewhere = new Set<Told>()
  const sources: unknown[] = []
  ctx.provide(key)
  ctx.set(key, feed as never)
  if (!alone) {
    ctx.provide(localityKey)
    ctx.set(localityKey, {
      signal: (_name: string, source: unknown) => (
        sources.push(source),
        {
          emit: (tenant: string) => elsewhere.forEach(told => told(tenant)),
          subscribe: (told: Told) => {
            elsewhere.add(told)
            return () => void elsewhere.delete(told)
          },
          withdraw: () => undefined,
        }
      ),
    } as never)
  }
  return {
    ctx,
    committedElsewhere: (tenant: string) => elsewhere.forEach(told => told(tenant)),
    elsewhere,
    sources,
  }
}

/** A feed of one listener at a time, and whether it was ended. */
function ownFeed<L>() {
  const state: { listener: L | undefined; ended: boolean } = { listener: undefined, ended: false }
  const subscribe = (...args: unknown[]) => {
    state.listener = args[args.length - 1] as L
    return () => void (state.ended = true)
  }
  return { state, subscribe }
}

describe('the change feeds of the access rows', () => {
  it('tell an observer of files what this process heard of the instance, and of a commit to the facts of workspaces elsewhere', () => {
    const own = ownFeed<FileNewsListener>()
    const heard: unknown[] = []
    const recordedElsewhere = () => void heard.push('reads on')
    const t = tree(workspaceContentsKey, { news: { subscribe: own.subscribe, recordedElsewhere } })
    const at = { tenant: fixtureTenant('a'), instance: 'wsi_a' as InstanceId }
    const listener = {
      changed: (change: unknown) => void heard.push(change),
      closed: () => void heard.push('closed'),
    }
    const stop = workspaceFileChangesOf(t.ctx).subscribe(at, listener)
    const change = { files: [], moved: [], by: null }
    own.state.listener?.changed(change)
    t.committedElsewhere(TENANT_TEXT)
    own.state.listener?.closed()
    expect(heard).toEqual([change, 'reads on', 'closed'])
    expect(t.sources).toEqual([{ domain: workspaceStorageDomain }])
    stop?.()
    const changes = workspaceFileChangesOf(t.ctx)
    const both = [changes.subscribe(at, listener), changes.subscribe(at, listener)]
    expect([t.sources.length, t.elsewhere.size]).toEqual([2, 1])
    t.committedElsewhere(TENANT_TEXT)
    both[0]?.()
    t.committedElsewhere(TENANT_TEXT)
    expect(heard.splice(3)).toEqual(['reads on', 'reads on', 'reads on'])
    both[1]?.()
    expect([own.state.ended, t.elsewhere.size]).toEqual([true, 0])
    expect(workspaceFileChangesOf(new Context()).subscribe(at, listener)).toBeUndefined()
  })

  it('tell an observer of canvases of a write here and of a commit of its tenant elsewhere, of no other tenant', () => {
    const own = ownFeed<{ changed(): void }>()
    const t = tree(canvasChangesKey, { subscribe: own.subscribe })
    const heard: string[] = []
    const stop = canvasChangesOf(t.ctx)?.subscribe(A as never, {
      changed: () => heard.push('changed'),
      closed: () => heard.push('closed'),
    })
    own.state.listener?.changed()
    t.committedElsewhere(B)
    t.committedElsewhere(A)
    expect(heard).toEqual(['changed', 'changed'])
    stop?.()
    expect([own.state.ended, t.elsewhere.size]).toEqual([true, 0])
  })

  it('tell an observer of the sessions of a tenant what a session did here and what one did in another worker, of no other tenant', () => {
    const own = ownFeed<{ changed(): void }>()
    const t = tree(sessionListChangesKey, { subscribe: own.subscribe })
    const heard: string[] = []
    const stop = sessionListChangesOf(t.ctx)?.subscribe(A, {
      changed: () => heard.push('changed'),
      closed: () => heard.push('closed'),
    })
    own.state.listener?.changed()
    t.committedElsewhere(B)
    t.committedElsewhere(A)
    expect(heard).toEqual(['changed', 'changed'])
    expect(t.sources).toEqual([{ participants: HEEDED.SESSIONS }])
    stop?.()
    expect([own.state.ended, t.elsewhere.size]).toEqual([true, 0])
    expect(sessionListChangesOf(new Context())).toBeUndefined()
  })

  it('tell an observer of DRBs the tenant another process committed in', () => {
    const own = ownFeed<(tenant: string) => void>()
    const t = tree(drbChangesKey, { subscribe: own.subscribe })
    const heard: string[] = []
    const stop = drbChangesOf(t.ctx)?.subscribe(tenant => heard.push(tenant))
    own.state.listener?.(B)
    t.committedElsewhere(A)
    expect(heard).toEqual([B, A])
    stop?.()
    expect([own.state.ended, t.elsewhere.size]).toEqual([true, 0])
  })

  it('tell an observer of DRBs that a session of the tenant selected something else, a workspace by itself too, and not that one turned busy', async () => {
    const own = ownFeed<(tenant: string) => void>()
    const t = tree(drbChangesKey, { subscribe: own.subscribe })
    const heard: string[] = []
    const stop = drbChangesOf(t.ctx)?.subscribe(tenant => heard.push(tenant))
    const told = (how: 'moved' | 'busy') =>
      t.ctx.parallel('drb-cordis-contract/users-changed', A as never, how)
    await told('busy')
    await told('moved')
    expect(heard).toEqual([A])
    stop?.()
    await told('moved')
    expect(heard).toEqual([A])
  })

  it('tell an observer of DRBs that a session another worker runs turned to something else', async () => {
    vi.useFakeTimers()
    try {
      const names = ['worker-1', 'worker-2']
      const peers = slotPeers(names)
      const [one, two] = names.map(name => {
        const t = tree(drbChangesKey, { subscribe: ownFeed().subscribe }, true)
        peers.seat(t.ctx, name)
        const listen = drbMovesElsewhere(t.ctx)
        const heard: string[] = []
        listen(tenant => heard.push(tenant))
        return { ctx: t.ctx, heard }
      })
      await vi.advanceTimersByTimeAsync(0)
      await one!.ctx.parallel('drb-cordis-contract/users-changed', A as never, 'busy')
      await vi.advanceTimersByTimeAsync(1_000)
      expect(two!.heard).toEqual([])
      await one!.ctx.parallel('drb-cordis-contract/users-changed', A as never, 'moved')
      await vi.advanceTimersByTimeAsync(1_000)
      expect([one!.heard, two!.heard]).toEqual([[], [A]])
    } finally {
      vi.useRealTimers()
    }
  })

  it('tell an observer of notifications that the inbox of the tenant another process delivered to may have changed', () => {
    const own = ownFeed<{ changed(change: unknown): void }>()
    const t = tree(notificationChangesKey, { subscribe: own.subscribe })
    const heard: unknown[] = []
    notificationChangesOf(t.ctx)?.subscribe({
      changed: change => heard.push(change),
      closed: () => heard.push('closed'),
    })
    own.state.listener?.changed({ kind: 'catalog' })
    t.committedElsewhere(A)
    expect(heard).toEqual([{ kind: 'catalog' }, { kind: 'inbox', tenant: A }])
  })

  it('tell an observer of MCP endpoints that the endpoints and the events of the tenant may have changed', () => {
    const own = ownFeed<{ changed(tenant: unknown, about: string): void }>()
    const t = tree('unused', {})
    const status = mcpStatusOf(
      { inspect: async () => undefined as never, subscribe: own.subscribe },
      t.ctx,
    )
    const heard: unknown[] = []
    status.subscribe({
      changed: (tenant, about) => heard.push([tenant, about]),
      closed: () => undefined,
    })
    t.committedElsewhere('not a tenant')
    t.committedElsewhere(TENANT_TEXT)
    expect(heard.map(each => (each as unknown[])[1])).toEqual(['endpoints', 'events'])
  })

  it('pass only their own writes in a tree without tenant units, and nothing while the feed is absent', () => {
    const own = ownFeed<(tenant: string) => void>()
    const t = tree(drbChangesKey, { subscribe: own.subscribe }, true)
    const heard: string[] = []
    drbChangesOf(t.ctx)?.subscribe(tenant => heard.push(tenant))
    own.state.listener?.(A)
    expect(heard).toEqual([A])
    expect(canvasChangesOf(new Context())).toBeUndefined()
  })
})
