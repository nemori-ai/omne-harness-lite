// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import { memoryAccess, memoryOtherAccess } from '@omne-harness/session-contract/testing'
import {
  cancelTree,
  endCancelled,
  operation,
  read,
  requestCancel,
  type CancelTree,
} from './cancel-scene.ts'

const release: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const close of release.splice(0).reverse()) await close()
})

async function start(): Promise<CancelTree> {
  const scene = await cancelTree()
  release.push(() => scene.release())
  release.push(() => scene.tree.dispose())
  return scene
}

describe('the agent-journal row: cancelling a running Run', () => {
  it('the release row ends a running Run cancelled', { timeout: 60_000 }, async () => {
    const { journal, loops, openRun } = await start()
    const run = await openRun(memoryAccess('tester', 'cancel-run'))
    expect((await read(loops, run)).state.kind).toBe('advancing')
    expect('ok' in (await requestCancel(journal, run))).toBe(true)
    const ended = await endCancelled(loops, run)
    expect(ended).toMatchObject({ ok: { state: 'applied' } })
    const after = await read(loops, run)
    expect(after.state).toMatchObject({ kind: 'ended' })
    expect(JSON.stringify(after.state)).toContain('cancelled')
  })

  it(
    'another tenant cannot cancel the Run, and the Run is not changed by the attempt',
    { timeout: 60_000 },
    async () => {
      const { journal, loops, openRun } = await start()
      const run = await openRun(memoryAccess('tester', 'cancel-owner'))
      const intruder = memoryOtherAccess('intruder', 'cancel-intruder')
      await openRun(intruder)
      expect('ok' in (await requestCancel(journal, run))).toBe(true)
      const before = await read(loops, run)

      const control = await requestCancel(
        journal,
        { ...run, access: intruder },
        operation('foreign-control'),
      )
      expect(control).toMatchObject({ failure: { kind: 'denied' } })
      const ending = await endCancelled(loops, run, intruder)
      expect(ending).toMatchObject({ failure: { kind: 'denied' } })
      const after = await read(loops, run)
      expect(after.revision).toEqual(before.revision)
      expect(after.state).toEqual(before.state)
      expect(after.entries).toEqual(before.entries)

      expect(await endCancelled(loops, run)).toMatchObject({ ok: { state: 'applied' } })
    },
  )
})
