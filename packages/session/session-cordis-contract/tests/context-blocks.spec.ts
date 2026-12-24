import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { standingOf } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import {
  SESSION_CONTEXT_BLOCKS_POINT,
  SessionContextBlocksService,
  sessionContextBlocksKey,
  type SessionContextBlock,
} from '@omne-harness/session-cordis-contract/cordis'

const T1 = 't1' as never
const T2 = 't2' as never
const scopeOf = (tenant: unknown) => ['tenant', String(tenant)]
const block = (): SessionContextBlock => ({ read: async () => null })
const born = (key: 'goal.examining'): SessionContextBlock => ({
  read: async () => null,
  born: { key, producer: { producer: 'release' }, declaration: {} as never },
})

const host = {
  name: 'host',
  inject: ['dynamis'],
  apply: (ctx: Context) => void new SessionContextBlocksService(ctx, scopeOf),
}
const official = (key: 'goal.examining', item: SessionContextBlock) => ({
  name: 'official',
  inject: [sessionContextBlocksKey],
  apply: (ctx: Context) => ctx.sessionContextBlocks.register(key, item),
})
const tenantPuts = (name: string, key: string, item: object, tenant = 't1') => ({
  name,
  inject: ['dynamis'],
  apply(ctx: Context) {
    ctx.dynamis.put(by => [
      {
        point: SESSION_CONTEXT_BLOCKS_POINT,
        key,
        id: '',
        scope: scopeOf(tenant),
        rank: 0,
        digest: `${key}@${by.fiber}`,
        item,
      },
    ])
  },
})

async function tree(run: (root: Context) => Promise<void>) {
  const root = new Context()
  try {
    await root.plugin({ name: 'dynamis', apply: ctx => void new DynamisService(ctx) })
    await root.plugin(host)
    await run(root)
  } finally {
    await root.fiber.dispose()
  }
}
const seen = (root: Context, tenant = T1) =>
  (root.sessionContextBlocks.current(tenant) ?? []).map(({ key, block: item }) => [
    key,
    item === 'conflict' ? 'conflict' : 'block',
  ])

describe('the registration point session.context-blocks (SE-58)', () => {
  it('declares an open point with the bytes, the member to copy and how to try one', () =>
    tree(async root => {
      const standing = standingOf(root.dynamis.registry(), SESSION_CONTEXT_BLOCKS_POINT, [])
      expect(standing.kind).toBe('declared')
      if (standing.kind !== 'declared') return
      expect(standing.contract.scopes).toBeUndefined()
      expect(JSON.stringify(standing.contract.item.shape)).toContain('8192 bytes')
      expect(JSON.parse(standing.contract.example)).toEqual({
        point: SESSION_CONTEXT_BLOCKS_POINT,
        key: 'notes.focus',
        data: { from: 'focus' },
      })
    }))

  it('gives a tenant the blocks of the deployment and its own, and none of another tenant', () =>
    tree(async root => {
      await root.plugin(official('goal.examining', born('goal.examining')))
      const mine = await root.plugin(tenantPuts('mine', 'notes.focus', block()))
      expect(seen(root)).toEqual([
        ['goal.examining', 'block'],
        ['notes.focus', 'block'],
      ])
      expect(seen(root, T2)).toEqual([['goal.examining', 'block']])
      await mine.dispose()
      expect(seen(root)).toEqual([['goal.examining', 'block']])
    }))

  it('answers a conflict for two contents under one key, whichever came first, until one leaves', () =>
    tree(async root => {
      const first = await root.plugin(tenantPuts('one', 'notes.focus', block()))
      await root.plugin(tenantPuts('two', 'notes.focus', block()))
      expect(seen(root)).toEqual([['notes.focus', 'conflict']])
      await first.dispose()
      expect(seen(root)).toEqual([['notes.focus', 'block']])
    }))

  it('counts no item of a tenant that reads nothing, says how it is declared, or has no block key, and keeps the block of the release', () =>
    tree(async root => {
      const release = born('goal.examining')
      await root.plugin(official('goal.examining', release))
      await root.plugin(tenantPuts('declares', 'notes.a', born('goal.examining')))
      await root.plugin(tenantPuts('bare', 'notes', block()))
      await root.plugin(tenantPuts('over', 'goal.examining', block()))
      expect(root.sessionContextBlocks.current(T1)).toEqual([
        { key: 'goal.examining', block: release },
      ])
    }))
})
