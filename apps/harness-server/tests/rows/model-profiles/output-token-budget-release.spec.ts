// @module-tag slow
import { describe, expect, it } from 'vitest'
import { setModelSwitches } from '../../support/model-switches.ts'
import { blockIn } from '../../support/reminder-blocks.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
} from '../../support/release-tree.ts'

const BEFORE = 'anthropic/claude-haiku-5.5'
const AFTER = 'minimax/minimax-m4'
const KEY = 'model.output-token-budget'

describe('model.output-token-budget on the release tree', () => {
  it(
    'tells the model the output token budget of the selected model, and the new one once the session selects another model',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const bodies: string[] = []
      const script = toolCallsByRequest(body => {
        bodies.push(body)
        return []
      })
      await onReleaseTree(
        { script, permission: 'bypass-permissions', model: BEFORE },
        async tree => {
          await setModelSwitches(tree, { [BEFORE]: true, [AFTER]: true })
          const ends = (count: number) =>
            pollUntil(
              `run ${String(count)} ends`,
              () => historyOf(tree, session),
              entries => entries.filter(entry => entry.kind === 'run.terminal').length >= count,
            )
          const cli = async (args: readonly string[]) => {
            const answer = await tree.cli([...args])
            expect(answer.status, `${answer.stdout}\n${answer.stderr}`).toBe(0)
          }
          const session = await tree.startSession('first words')
          await ends(1)
          expect(bodies).toHaveLength(1)
          expect(blockIn(bodies[0], KEY)).toEqual({ tokens: 128_000 })

          await cli(['send-input', '--session', session, '--text', 'second words'])
          await ends(2)
          const told = (body: string | undefined) =>
            [...(body ?? '').matchAll(/<block key=\\"model\.output-token-budget\\"/gu)].length
          expect(told(bodies[1])).toBe(1)

          await cli(['select-model', '--session', session, '--model', AFTER])
          await cli(['send-input', '--session', session, '--text', 'third words'])
          await ends(3)
          expect(bodies).toHaveLength(3)
          expect(blockIn(bodies[2], KEY)).toEqual({ tokens: 524_288 })
          expect(told(bodies[2])).toBe(2)
        },
      )
    },
  )
})
