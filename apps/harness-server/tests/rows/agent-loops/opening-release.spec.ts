// @module-tag slow
// Starts the release tree: the opening of a live call is prepared by the Context the release assembles, on the
// conversation of a session that has had a tool round, as a live_open that writes conversation would ask for it.
import { describe, expect, it } from 'vitest'
import type { Opening, RequestPreparation } from '@omne-harness/agent-contract'
import { agentRequestsKey } from '@omne-harness/agent-cordis-contract/cordis'
import { setModelSwitches } from '../../support/model-switches.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsThenText,
} from '../../support/release-tree.ts'

const LIMITS = {
  instructionsTokens: '16384',
  historyMessages: '128',
  historyTokens: '8192',
  commandTokens: '500',
}
const TOOL = JSON.stringify({
  command: 'execute',
  intent: 'print a marker',
  params: { script: 'printf "opening-%s" tool-done' },
})

describe('the opening of a live call, on the release tree (AG-65, CX-50)', () => {
  it(
    'is prepared by the assembled Context from the conversation of the session: its words, and what it is doing now in words; no tool call or result',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const openings: Awaited<ReturnType<RequestPreparation<unknown>['prepareOpening']>>[] = []
      const script = toolCallsThenText(() => [
        { id: 'call_shell_1', tool: 'Shell', arguments: TOOL },
      ])
      const exitCode = await onReleaseTree(
        {
          permission: 'bypass-permissions',
          script,
          modelEndpoints: { openai: 'https://127.0.0.1:9/v1/live/sessions' },
        },
        async world => {
          await setModelSwitches(world, { 'gpt-live-1.1': true }, 'live', 'openai')
          const requests = world.scope.get(agentRequestsKey) as RequestPreparation<unknown>
          const prepare = requests.prepare.bind(requests)
          let calls = 0
          // At the second request the session holds a person's words, a tool call and its result.
          Reflect.set(requests, 'prepare', async (input: Parameters<typeof prepare>[0]) => {
            if (input.previous === null) calls += 1
            if (calls === 2 && input.previous === null && openings.length === 0)
              openings.push(
                await requests.prepareOpening({
                  principal: input.principal,
                  tenant: input.tenant,
                  advance: input.advance,
                  action: input.action,
                  position: input.position,
                  history: input.history,
                  inputs: input.inputs,
                  conditions: input.conditions,
                  recipient: {
                    route: 'gpt-live-1.1',
                    profile: { owner: 'release-test', name: 'live', revision: '1', digest: 'd' },
                    limits: LIMITS,
                  },
                  instructions: 'Answer briefly.',
                  ...(input.definition === undefined ? {} : { definition: input.definition }),
                }),
              )
            return prepare(input)
          })
          const session = await world.startSession('Print the marker, then say done.')
          await pollUntil(
            'the run ends',
            () => historyOf(world, session),
            seen => seen.some(entry => entry.kind === 'run.terminal'),
          )
        },
      )
      expect(exitCode).toBe(0)
      expect(openings).toHaveLength(1)
      const [answer] = openings
      if (answer === undefined || !('ok' in answer) || answer.ok.kind !== 'ready')
        throw new Error(JSON.stringify(answer))
      const ready: Extract<Opening, { kind: 'ready' }> = answer.ok
      expect(ready.instructions).not.toBe('')
      expect(ready.history.length).toBeGreaterThan(0)
      expect(ready.history.filter(turn => turn.role === 'user').map(turn => turn.text)).toContain(
        'Print the marker, then say done.',
      )
      const said = ready.history.filter(turn => !turn.text.startsWith('Runtime context:'))
      expect(said.at(-1)?.text).toContain('The agent is in the middle of work now.')
      expect(JSON.stringify(said)).not.toContain('opening-tool-done')
      expect(ready.coverage.history.dropped).toBe(0)
    },
  )
})
