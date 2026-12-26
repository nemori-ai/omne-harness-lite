// @module-tag slow
import { describe, expect, it } from 'vitest'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import { goalsOf } from '../rows/goal/journey.ts'
import { blockIn } from '../support/reminder-blocks.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsThenText,
  toolResults,
} from '../support/release-tree.ts'
import { partInput, sessionNamed, systemPart } from '../support/system-part.ts'
import { PROPOSE } from './goal-calls.ts'

const NOBODY = 'no person attends this session to confirm a goal'

describe('the release beside the eval assembly, where nobody attends', () => {
  it(
    'an agent is not given propose: it is told so, the call is closed, and no goal is set',
    { timeout: 240_000 },
    async () => {
      const asks: Asked[] = []
      const script = toolCallsThenText(asked => (asks.push(asked), [PROPOSE]))
      await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
        const part = await systemPart(tree)
        const session = sessionNamed('eval-goal-release')
        const created = await part.create(session, { attendance: 'unattended', initial: null })
        if (!('ok' in created)) throw new Error(JSON.stringify(created))
        const started = await part.accept(session, partInput('eval-goal-release', 'start'))
        expect(started).toHaveProperty('ok')
        const history = await pollUntil(
          'the Run to end',
          () => historyOf(tree, session),
          seen => seen.some(entry => entry.kind === 'run.terminal'),
        )
        expect(blockIn(asks[0], 'session.modes')['closed']).toContainEqual({
          tool: 'Goal',
          command: 'propose',
          reason: NOBODY,
        })
        expect(toolResults(history)).toEqual([
          `Goal: the command "propose" is not available here: ${NOBODY}. Continue without it, or stop and report what you need.`,
        ])
        const { agent, goals } = await goalsOf(tree, session)
        expect(await goals.read(agent, session)).toMatchObject({ kind: 'done', value: null })
      })
    },
  )
})
