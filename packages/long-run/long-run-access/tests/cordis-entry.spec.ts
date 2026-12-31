import { Context } from '@deepseek-ai/cordis'
import type { AccessContribution } from '@omne-harness/access-cordis-contract'
import { AccessRegistryService } from '@omne-harness/access-cordis-contract/cordis'
import { createLongRunAccessPlugin } from '@omne-harness/long-run-access/cordis'
import { longRunProtocol } from '@omne-harness/long-run-protocol'
import { expect, it } from 'vitest'
import { bodyOf, SUBJECT, WHERE } from './world.ts'

class RecordingRegistry extends AccessRegistryService {
  readonly mounted: AccessContribution<typeof longRunProtocol>[] = []
  mount(contribution: never): void {
    this.mounted.push(contribution)
  }
}

it('mounts long-run/v1, and takes the books at each call: the protocol stays while they are away', async () => {
  const root = new Context()
  await root.plugin(RecordingRegistry)
  let isUp = false
  const none = async () => ({ kind: 'refused', reason: { kind: 'not-open' } }) as const
  await root.plugin(
    createLongRunAccessPlugin({
      longRuns: () => (isUp ? { open: none, page: none, said: none } : undefined),
      entrance: () => ({ admit: async () => ({ kind: 'admitted', subject: SUBJECT }) }),
      changes: () => undefined,
    }),
  )
  const { mounted } = root.get('accessRegistry') as unknown as RecordingRegistry
  expect(mounted.map(one => one.protocol)).toEqual([longRunProtocol])
  const read = mounted[0]!.operations['read-line']
  const call = { principal: {}, messageId: 'm-1', signal: new AbortController().signal } as never
  expect(await read(call, bodyOf('read-line', WHERE))).toEqual({ outcome: 'basis-unavailable' })
  isUp = true
  expect(await read(call, bodyOf('read-line', WHERE))).toEqual({
    outcome: 'succeeded',
    body: { line: null },
  })
})
