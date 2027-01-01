// @module-tag slow
import { expect, it } from 'vitest'
import { advance, until } from './gate.ts'
import { buildReadMaterials, readRequest } from './read-support.ts'
import { createProvider, makeWorkspace, recordingLeases, registration } from './support.ts'

const DEADLINE_MS = 300
const IDLE_MS = 1000
/** Time for threads with nothing to do to end by themselves; the main thread stands still over it. */
const STOOD_MS = 1500

it('real read Workers that ended while the process stood still over the deadline are not residual', async () => {
  const workspace = await makeWorkspace()
  const built = await buildReadMaterials(workspace)
  const leases = recordingLeases()
  const ended = (role: string) => leases.released.filter(name => name.includes(`/${role}/`)).length
  const config = { closeDeadlineMs: DEADLINE_MS, writerIdleMs: IDLE_MS }
  const provider = await createProvider(workspace, built, config, leases)
  const names = ['d0', 'd1']
  for (const name of names)
    await provider.storage.registerCombination(registration(built, { transactionDomain: name }))
  await Promise.all(
    names.flatMap(name => [0, 1].map(() => provider.storage.read(readRequest('rows', {}, name)))),
  )
  // A writer needs the main thread to end, so the writers end first.
  advance(IDLE_MS)
  await until(() => ended('writer') === 2)
  const before = ended('reader')
  const closing = provider.control.close({ initiator: 'assembly' })
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, STOOD_MS)
  expect(ended('reader')).toBe(before)
  advance(DEADLINE_MS)
  expect(await closing).toEqual({ kind: 'closed' })
  expect(leases.released).toHaveLength(leases.admitted.length)
  await workspace.remove()
})
