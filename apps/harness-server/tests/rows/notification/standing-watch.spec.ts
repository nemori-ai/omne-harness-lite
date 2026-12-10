import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { tenantCodec } from '@omne-harness/legal-identity'
import { notificationStandingKey } from '@omne-harness/notification-cordis-contract/cordis'
import { runtimeContextTenantBlocksKey } from '@omne-harness/runtime-context-cordis-contract/cordis'
import {
  publishStandingItems,
  standingItemsBinding,
  type StandingWatch,
} from '../../../src/rows/notification/standing.ts'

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
