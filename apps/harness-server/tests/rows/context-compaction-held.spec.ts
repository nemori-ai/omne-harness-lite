import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { localityKey } from '../../src/locality/index.ts'
import { heldTenants } from '../../src/rows/context-compaction/index.ts'
import { TENANT_A } from './storage/fixtures/tree.ts'

const tick = () => new Promise(done => setTimeout(done, 0))

function treeOf(self: string | undefined) {
  const ctx = new Context()
  const holding = heldTenants(ctx)
  let retire: (() => unknown) | undefined
  const seen = { owned: false, withdrawn: 0, run: undefined as (() => void) | undefined }
  return {
    holding,
    seen,
    async arrive() {
      retire = ctx.provide(localityKey)
      ctx.set(localityKey, {
        selfSlot: () => self,
        ownsTenant: async () => seen.owned,
        job: (_key: string, run: () => void) => {
          seen.run = run
          return { withdraw: () => void (seen.withdrawn += 1) }
        },
      } as never)
      await tick()
    },
    async leave() {
      await retire?.()
      await tick()
    },
  }
}

describe('a compaction task is reconciled by the process that holds its tenant', () => {
  it('takes every task while no locality runs, and only held tenants once it does', async () => {
    const tree = treeOf('worker-1')
    const mine = () => tree.holding.mine({ tenant: TENANT_A })
    expect(await mine()).toBe(true)
    await tree.arrive()
    expect(await mine()).toBe(false)
    tree.seen.owned = true
    expect(await mine()).toBe(true)
    tree.seen.owned = false
    await tree.leave()
    expect([await mine(), tree.seen.withdrawn]).toEqual([true, 1])
  })

  it('looks again each time the job of a held tenant fires, until the follower leaves', async () => {
    const tree = treeOf('worker-1')
    await tree.arrive()
    const woken: string[] = []
    const stop = tree.holding.follow(() => woken.push('pump'))
    tree.seen.run?.()
    stop()
    tree.seen.run?.()
    expect(woken).toEqual(['pump'])
  })

  it('one process alone neither registers a job nor asks who holds the tenant', async () => {
    const tree = treeOf(undefined)
    await tree.arrive()
    expect([await tree.holding.mine({ tenant: TENANT_A }), tree.seen.run]).toEqual([
      true,
      undefined,
    ])
  })
})
