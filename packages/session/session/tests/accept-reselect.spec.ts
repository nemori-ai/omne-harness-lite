import { afterEach, describe, expect, it } from 'vitest'
import { loopSelection, type WorkSnapshot } from '@omne-harness/session-contract'
import {
  evidence,
  operationId,
  ordinaryInput,
  refused,
  succeeded,
} from '@omne-harness/session-contract/testing'
import { memoryBackend } from './fixtures/backends.ts'
import { harness, type Harness } from './fixtures/harness.ts'

const open: Harness[] = []
afterEach(async () => {
  for (const h of open.splice(0)) await h.close()
})

async function service(): Promise<Harness> {
  const h = await harness({ backend: memoryBackend })
  open.push(h)
  await h.create()
  return h
}
const read = async (h: Harness): Promise<WorkSnapshot> =>
  succeeded(await h.backend.transactions.readWork(h.access()), 'read')
const acceptWith = (h: Harness, input: string, loop: string) =>
  h.faces('intake').work.accept({
    ...h.access(),
    operation: operationId(`accept-${input}`),
    value: ordinaryInput(input),
    reselect: { loop, authorization: evidence('loop') },
  })

describe('an accept that reselects the loop, through the real commit (SE-49)', () => {
  it('commits the reselection and the input together', async () => {
    const h = await service()
    succeeded(await acceptWith(h, 'leg', 'live'), 'accept')
    const after = await read(h)
    expect(loopSelection(after)).toEqual({ kind: 'named', name: 'live' })
    expect(after.pending).toEqual([ordinaryInput('leg').input])
  })

  it('a refused reselection leaves both the loop and the waiting inputs as they were', async () => {
    const h = await service()
    const before = await read(h)
    refused(await acceptWith(h, 'leg', ''), 'empty loop')
    const after = await read(h)
    expect(loopSelection(after)).toEqual(loopSelection(before))
    expect(loopSelection(after)).toEqual({ kind: 'none' })
    expect(after.pending).toEqual(before.pending)
    expect(after.revision).toBe(before.revision)
  })
})
