// A call whose start is recorded and whose authority cannot say whether it may start: an end that comes then excludes the start.
import { expect, it } from 'vitest'
import type { ToolControl } from '@omne-harness/tool-contract'
import { accepted, fixture, unbox } from './fixture.ts'

const WITHDRAWN = { kind: 'withdraw', reach: 'foreground-and-unadmitted' } as const
const STOPPED = { kind: 'stop' } as const

it.each([
  ['withdrawn', WITHDRAWN, true],
  ['stopped', STOPPED, false],
] as const)(
  '%s while it is starting, it ends and never runs',
  async (_, intent: ToolControl, withdrawn) => {
    let checks = 0
    const world = await fixture(undefined, undefined, 2, false, {
      qualify: async () => {
        checks += 1
        return checks < 3
          ? { kind: 'allowed' }
          : { kind: 'unavailable', diagnostic: 'the view of the session cannot be read' }
      },
    })
    try {
      const reference = accepted(await world.api.invoke(world.invocation('starting')))
      const state = async () => {
        const found = unbox(await world.api.queries.lookup(world.query(reference)))
        return found.kind === 'found' ? found.state : undefined
      }
      await expect.poll(async () => (await state())?.phase).toBe('starting')
      expect(await world.api.commands.control({ ...world.query(reference), intent })).toMatchObject(
        {
          kind: 'committed',
        },
      )
      const ended = await world.settledState(reference)
      expect(ended).toMatchObject({
        terminal: { kind: 'interrupted', cause: { kind: 'control', withdrawn } },
        effect: { kind: 'not-occurred' },
        execution: { kind: 'not-started' },
        controls: [{ intent, progress: { kind: 'stopped' } }],
      })
      await expect.poll(() => world.plugins.diagnostics().executor?.knownCalls).toBe(0)
      expect(world.launches()).toBe(0)
      expect(world.deliveries).toHaveLength(1)
    } finally {
      await world.close()
    }
  },
)
