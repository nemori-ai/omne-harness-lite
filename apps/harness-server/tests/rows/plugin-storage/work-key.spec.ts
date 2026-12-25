import { Context } from '@deepseek-ai/cordis'
import { scopeOfLayer } from '@omne-harness/assets'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { SessionLineId } from '@omne-harness/session-contract'
import type { NamedWork } from '../../../src/rows/session-provider/work-port.ts'
import {
  SESSION_CONTEXT_BLOCKS_POINT,
  SessionContextBlocksService,
} from '@omne-harness/session-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'
import { blocksOf, keptKey } from '../../../src/rows/plugin-storage/work-key.ts'
import { sessionBlockForm } from '../../../src/rows/plugin-storage/block-form.ts'
import { tenantScope, tenantText } from '../../../src/entry/tenant-scope.ts'
import { fixtureTenant } from '../../entry/support.ts'

const caller = { tenant: tenantText(fixtureTenant('a')), plugin: 'seats' }
describe('the key the data of a plugin has for a key the plugin names', () => {
  const asked: string[] = []
  const lines: Pick<NamedWork, 'lineOf'> = {
    async lineOf(_tenant, session) {
      asked.push(session)
      if (session === 'ses-lost') return { kind: 'unavailable' }
      const known = session === 'ses-1' || session === 'ses-2'
      return known ? { kind: 'line', line: 'ses-1' as SessionLineId } : { kind: 'none' }
    },
  }
  const kept = keptKey(() => new Set(['focus', 'day/plan']), lines)

  it.each([
    ['the session the work began in', 'focus/ses-1', 'focus/ses-1'],
    ['a session that goes on with it', 'focus/ses-2', 'focus/ses-1'],
    ['a from of two parts', 'day/plan/ses-2', 'day/plan/ses-1'],
    ['a name that is no session', 'focus/default', 'focus/default'],
    ['a session whose record cannot be read', 'focus/ses-lost', undefined],
  ])('of a session block, for %s', async (_name, key, expected) => {
    expect(await kept(caller, key)).toBe(expected)
  })

  it('is the key itself outside the session blocks of the plugin, and no session is read for it', async () => {
    asked.length = 0
    for (const key of ['notes/ses-2', 'focus', 'focus/', '/ses-2', 'day/ses-2'])
      expect(await kept(caller, key)).toBe(key)
    expect(asked).toEqual([])
  })

  it('cannot be told while the blocks of the plugin cannot be read: a value is not put where nobody reads it', async () => {
    const alone = keptKey(() => undefined, lines)
    expect(await alone(caller, 'focus/ses-2')).toBeUndefined()
    expect(await alone(caller, 'focus')).toBe('focus')
  })
})

/** What a plugin of this name puts on the point for the tenant. */
const puts = (plugin: string, name: string, item: unknown) => ({
  name: `plugin:${plugin}`,
  inject: ['dynamis'],
  apply(ctx: Context) {
    ctx.dynamis.put([
      {
        point: SESSION_CONTEXT_BLOCKS_POINT,
        key: `${plugin}.${name}`,
        id: '',
        scope: scopeOfLayer('tenant', caller.tenant),
        rank: 0,
        digest: `${plugin}.${name}`,
        item,
      },
    ])
  },
})
const placedBy = (plugin: string, from: string) =>
  puts(
    plugin,
    'focus',
    sessionBlockForm(async () => ({ kind: 'none' }))(
      { from },
      { key: `${plugin}.focus`, plugin, bind: () => ({ ports: {}, close: () => undefined }) },
    ),
  )

describe('the session blocks of a plugin', () => {
  it('are those it put for the tenant that asks, by where it keeps their values', async () => {
    const root = new Context()
    try {
      await root.plugin({ name: 'dynamis', apply: ctx => void new DynamisService(ctx) })
      await root.plugin({
        name: 'host',
        inject: ['dynamis'],
        apply: ctx => void new SessionContextBlocksService(ctx, tenantScope),
      })
      await root.plugin(placedBy('seats', 'focus'))
      await root.plugin(placedBy('notes', 'pinned'))
      const registry = root.dynamis.registry()
      expect([...blocksOf(registry, caller)!]).toEqual(['focus'])
      expect([...blocksOf(registry, { ...caller, plugin: 'notes' })!]).toEqual(['pinned'])
      const other = tenantText(fixtureTenant('b'))
      expect([...blocksOf(registry, { ...caller, tenant: other })!]).toEqual([])
      expect(blocksOf(undefined, caller)).toBeUndefined()
    } finally {
      await root.fiber.dispose()
    }
  })
})
