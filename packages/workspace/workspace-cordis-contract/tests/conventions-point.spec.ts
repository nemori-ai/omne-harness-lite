import { Context } from '@deepseek-ai/cordis'
import { standingOf } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { misfit, type Shape } from '@omne-harness/shape'
import { conventionName, type Interpretation } from '@omne-harness/workspace-contract'
import {
  CONVENTION_EXAMPLE,
  WORKSPACE_CONVENTIONS_POINT,
  conventionsOnPoint,
  WorkspaceConventionsService,
} from '@omne-harness/workspace-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'

const VAULT = conventionName('obsidian-vault')!
const CODE = conventionName('code')!
const vault = (title: string): Interpretation => ({ title, says: 'Notes.', signs: ['.obsidian'] })
const ALICE = ['tenant', 'alice']
const BOB = ['tenant', 'bob']

/** What the loader of a tenant's plugin puts. */
function puts(name: string, item: Interpretation, { scope = ALICE, key = VAULT as string } = {}) {
  return {
    name,
    inject: ['dynamis'],
    apply(ctx: Context) {
      ctx.dynamis.put([
        {
          point: WORKSPACE_CONVENTIONS_POINT,
          key,
          id: '',
          scope,
          rank: 0,
          digest: JSON.stringify(item),
          item,
        },
      ])
    },
  }
}

const nothing = async () => ({ kind: 'not-permitted' }) as const
class Conventions extends WorkspaceConventionsService {
  readonly read = nothing
  readonly declare = nothing
  readonly fate = nothing
}

async function tree() {
  const root = new Context()
  await root.plugin(DynamisService)
  const service = await root.plugin(Conventions)
  return { root, service, point: conventionsOnPoint(root) }
}

async function contractHere() {
  const { root } = await tree()
  const standing = standingOf(root.dynamis.registry(), WORKSPACE_CONVENTIONS_POINT, [])
  if (standing.kind !== 'declared') throw new Error(standing.kind)
  return standing.contract
}

describe('the point workspace.conventions', () => {
  it('is on the server tree, one item of data for a name, open to tenants, its keys told to clients', async () => {
    expect(await contractHere()).toMatchObject({
      title: '内容约定',
      tree: 'server',
      arity: 'keyed-one',
      item: { kind: 'data' },
      keys: 'public',
      version: 1,
      revision: 1,
    })
    expect((await contractHere()).scopes).toBeUndefined()
  })

  it('takes the member it gives to copy, and says where another one is wrong', async () => {
    const { item, keyShape } = await contractHere()
    const { key, data } = JSON.parse(CONVENTION_EXAMPLE) as { key: string; data: object }
    expect(misfit(keyShape as Shape, key)).toBeNull()
    expect(misfit(item.shape as Shape, data)).toBeNull()
    const wrong = (over: object) => misfit(item.shape as Shape, { ...data, ...over })?.at
    expect(wrong({ title: 3 })).toEqual(['title'])
    expect(wrong({ signs: ['a/b'] })).toEqual(['signs', 0])
    expect(wrong({ signs: ['..'] })).toEqual(['signs', 0])
    expect(wrong({ nothing: 1 })).toEqual(['nothing'])
    expect(wrong({ operations: [{ name: 'x' }] })).toEqual(['operations', 0, expect.any(String)])
    expect(misfit(keyShape as Shape, 'Vault')).not.toBeNull()
  })

  it('has code for every tenant, and none can put another in its place', async () => {
    const { root, point } = await tree()
    await root.plugin(puts('plugin:mine', vault('我的代码'), { key: 'code' }))
    for (const scope of [ALICE, BOB, []])
      expect(point.presentFor(scope, CODE)).toMatchObject({
        kind: 'one',
        interpretation: { title: '代码' },
      })
  })

  it('is read for the tenant who asks, and gone with whoever put it', async () => {
    const { root, point } = await tree()
    expect(point.presentFor(ALICE, VAULT)).toEqual({ kind: 'none' })
    const fiber = await root.plugin(puts('plugin:obsidian-vault', vault('库')))
    expect(point.presentFor(ALICE, VAULT)).toEqual({ kind: 'one', interpretation: vault('库') })
    expect([...point.all(ALICE)!.keys()]).toEqual(['code', 'obsidian-vault'])
    expect(point.presentFor(BOB, VAULT)).toEqual({ kind: 'none' })
    expect([...point.all(BOB)!.keys()]).toEqual(['code'])
    await fiber.dispose()
    expect(point.presentFor(ALICE, VAULT)).toEqual({ kind: 'none' })
  })

  it('names both who differ, whichever came first, and the other stands once one is gone', async () => {
    for (const order of [
      ['plugin:a', 'plugin:b'],
      ['plugin:b', 'plugin:a'],
    ]) {
      const { root, point } = await tree()
      const [first] = [
        await root.plugin(puts(order[0]!, vault(order[0]!))),
        await root.plugin(puts(order[1]!, vault(order[1]!))),
      ]
      const now = point.presentFor(ALICE, VAULT)
      if (now.kind !== 'conflict') throw new Error(now.kind)
      expect([...now.by].sort()).toEqual(['plugin:a', 'plugin:b'])
      expect(point.all(ALICE)!.has(VAULT)).toBe(false)
      await first.dispose()
      expect(point.presentFor(ALICE, VAULT)).toMatchObject({ kind: 'one' })
    }
  })

  it('tells of a change to those whose reading it changes, and to nobody after they left', async () => {
    const { root, point } = await tree()
    const heard: string[] = []
    const stop = point.watch(ALICE, () => void heard.push('alice'))
    point.watch(BOB, () => void heard.push('bob'))
    const fiber = await root.plugin(puts('plugin:obsidian-vault', vault('库')))
    expect(heard).toEqual(['alice'])
    stop()
    await fiber.dispose()
    expect(heard).toEqual(['alice'])
  })
  it('cannot be read once the service that owns it is gone, which is not that nothing is there', async () => {
    const { service, point } = await tree()
    await service.dispose()
    expect(point.presentFor(ALICE, VAULT)).toEqual({
      kind: 'unreadable',
      reason: expect.any(String),
    })
    expect(point.all(ALICE)).toBeNull()
  })
})
