import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import { notificationStandingKey } from '@omne-harness/notification-cordis-contract/cordis'
import { runtimeContextTenantBlocksKey } from '@omne-harness/runtime-context-cordis-contract/cordis'
import {
  publishStandingItems,
  standingElsewhere,
  standingItemsBinding,
  type StandingWatch,
} from '../../../src/rows/notification/standing.ts'

import { slotPeers } from '../../support/slot-peers.ts'

const TENANT = (() => {
  const parsed = tenantCodec.parse(
    JSON.stringify({
      organization: 'org_00000000000000000000000000',
      account: 'acc_00000000000000000000000001',
    }),
  )
  const text = parsed.ok ? tenantCodec.encode(parsed.value) : undefined
  if (text === undefined || !text.ok) throw new Error('fixture: tenant')
  return text.value
})()

function world() {
  const registered: unknown[] = []
  const changed: (string | undefined)[] = []
  const effects: (() => void)[] = []
  const child = {
    [runtimeContextTenantBlocksKey]: { register: (given: unknown) => void registered.push(given) },
    [notificationStandingKey]: { changed: (tenant?: string) => void changed.push(tenant) },
    effect: (start: () => () => void) => void effects.push(start()),
    parallel: async () => undefined,
  }
  const ctx = {
    inject: (_keys: readonly string[], run: (given: typeof child) => void) => run(child),
  } as unknown as Context
  return { ctx, registered, changed, leave: () => effects.forEach(end => end()) }
}

describe('publishing standing items to Notification', () => {
  it('registers the contribution and hands each telling on: of the tenant named, and of every tenant when none is; leaving ends the telling', () => {
    const w = world()
    const contribution = { needs: [standingItemsBinding('probe.open-items')] }
    let tell: Parameters<StandingWatch>[0] = () => {}
    let ended = 0
    publishStandingItems(w.ctx, contribution, changed => {
      tell = changed
      return () => void (ended += 1)
    })
    expect(w.registered).toEqual([contribution])
    tell(TENANT)
    tell()
    expect(w.changed).toEqual([TENANT, undefined])
    w.leave()
    expect(ended).toBe(1)
  })

  it('what one worker is told of its items is heard by Notification in every worker, once in each', async () => {
    vi.useFakeTimers()
    try {
      const names = ['worker-1', 'worker-2', 'worker-3']
      const peers = slotPeers(names)
      const workers = names.map(name => {
        const ctx = new Context()
        const changed: (string | undefined)[] = []
        peers.seat(ctx, name)
        ctx.provide(notificationStandingKey)
        ctx.set(notificationStandingKey, {
          changed: (tenant?: string) => void changed.push(tenant),
        } as never)
        ctx.provide(runtimeContextTenantBlocksKey)
        ctx.set(runtimeContextTenantBlocksKey, { register: () => undefined } as never)
        standingElsewhere(ctx)
        let tell: Parameters<StandingWatch> = [() => {}, () => {}]
        const items = { needs: [standingItemsBinding('probe.open-items')] }
        publishStandingItems(ctx, items, (...told) => {
          tell = told
          return () => undefined
        })
        return {
          changed,
          tell: (tenant?: string) => tell[0](tenant),
          committed: (tenant?: string) => tell[1](tenant),
        }
      })
      await vi.advanceTimersByTimeAsync(0)
      workers[0]!.tell(TENANT)
      workers[0]!.tell()
      await vi.advanceTimersByTimeAsync(2_000)
      expect(workers.map(({ changed }) => changed)).toEqual([
        [TENANT, undefined],
        [TENANT, undefined],
        [TENANT, undefined],
      ])
      // What a commit did each process hears of by itself: it is not said once more.
      workers[1]!.committed(TENANT)
      await vi.advanceTimersByTimeAsync(2_000)
      expect(workers.map(({ changed }) => changed.length)).toEqual([2, 3, 2])
    } finally {
      vi.useRealTimers()
    }
  })

  it('no row binds a block to the standing need on its own: every publisher goes through publishStandingItems, which takes how its items change', () => {
    const rows = join(import.meta.dirname, '../../../src/rows')
    const files = (readdirSync(rows, { recursive: true }) as string[])
      .filter(name => name.endsWith('.ts') && !name.startsWith('notification/'))
      .map(name => [name, readFileSync(join(rows, name), 'utf8')] as const)
    const own = files
      .filter(([, text]) => text.includes("from '../notification/standing.ts'"))
      .filter(([, text]) => text.includes('runtimeContextTenantBlocksKey].register('))
    expect(own.map(([name]) => name)).toEqual([])
    const publishers = files.filter(([, text]) => text.includes('publishStandingItems('))
    expect(publishers.map(([name]) => name).sort()).toEqual([
      'calendar-notification/index.ts',
      'drb-notification/index.ts',
      'mcp-notification/index.ts',
      'plugin-notification/index.ts',
      'schedule-notification/index.ts',
    ])
  })
})
