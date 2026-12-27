// @module-tag slow
// Starts the release tree, has a person change how a session asks, and dispatches from it.
import { expect, it } from 'vitest'
import { cliOk, plannedModel } from '../../support/planned-model.ts'
import { onReleaseTree, pollUntil } from '../../support/release-tree.ts'
import { registryAs, settled } from '../dispatch/release-support.ts'

it(
  'a session whose person changed how it asks dispatches as before, and what it dispatched asks in the same way',
  { tags: ['slow'], timeout: 240_000 },
  async () => {
    const options = { script: plannedModel, permission: 'bypass-permissions' }
    const exitCode = await onReleaseTree(options, async tree => {
      const modeOf = async (session: string) =>
        (await cliOk(tree, ['read-permission-mode', '--session', session])).body as {
          mode: string
          revision: string
        }
      const parent = await tree.startSession('Say hello.')
      await settled(tree, parent)
      const { mode, revision } = await modeOf(parent)
      expect(mode).toBe('bypass-permissions')
      const change = ['--mode', 'auto_permission', '--expected-revision', revision]
      await cliOk(tree, ['change-permission-mode', '--session', parent, ...change])

      const registry = await registryAs(tree, parent)
      for (const how of ['delegate', 'spawn'] as const) {
        const asked = { mode: how, agent: 'coding', instruction: 'Say one word.', call: how }
        const accepted = await registry.dispatching.dispatch(registry.ctx, asked as never)
        if (accepted.kind !== 'done') throw new Error(JSON.stringify(accepted))
        const { id, session } = accepted.value
        const shown = await pollUntil(
          `the session of the ${how}`,
          () => registry.shown(id),
          ({ state }) => state !== 'accepted',
        )
        expect([how, shown.state]).not.toEqual([how, 'failed'])
        expect([how, (await modeOf(session)).mode]).toEqual([how, 'auto_permission'])
      }
    })
    expect(exitCode).toBe(0)
  },
)
