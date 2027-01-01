import { Context } from '@deepseek-ai/cordis'
import type { AccessContribution } from '@omne-harness/access-cordis-contract'
import { AccessRegistryService } from '@omne-harness/access-cordis-contract/cordis'
import { createImAccessPlugin } from '@omne-harness/im-access/cordis'
import { imProtocol } from '@omne-harness/im-protocol'
import { expect, it } from 'vitest'
import { bodyOf, SUBJECT, WHERE, world } from './world.ts'

class RecordingRegistry extends AccessRegistryService {
  readonly mounted: AccessContribution<typeof imProtocol>[] = []
  mount(contribution: never): void {
    this.mounted.push(contribution)
  }
}

it('mounts im/v1, and takes the register at each call: the protocol stays while it is away', async () => {
  const root = new Context()
  await root.plugin(RecordingRegistry)
  let isUp = false
  const { face } = world()
  await root.plugin(
    createImAccessPlugin({
      im: () => (isUp ? face : undefined),
      entrance: () => ({ admit: async () => ({ kind: 'admitted', subject: SUBJECT }) }),
      making: () => ({ make: async () => ({ kind: 'unavailable' }) }),
      showing: () => ({ mayShow: async () => ({ kind: 'unavailable' }), goesTo: async () => null }),
      changes: () => undefined,
    }),
  )
  const { mounted } = root.get('accessRegistry') as unknown as RecordingRegistry
  expect(mounted.map(one => one.protocol)).toEqual([imProtocol])
  const read = mounted[0]!.operations['read-accounts']
  const call = { principal: {}, messageId: 'm-1', signal: new AbortController().signal } as never
  expect(await read(call, bodyOf('read-accounts', WHERE))).toEqual({ outcome: 'basis-unavailable' })
  isUp = true
  expect(await read(call, bodyOf('read-accounts', WHERE))).toMatchObject({ outcome: 'succeeded' })
})
