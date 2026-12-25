// @module-tag slow
// The same journey on a model of each interface: a test that reads the conversation comes to the same conclusion, whichever
// model the release starts a session on.
import { describe, expect, it } from 'vitest'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../fixtures/model-gateway.ts'
import {
  agents,
  cliOk,
  command,
  files,
  plan,
  plannedModel,
  planner,
} from '../support/planned-model.ts'
import { historyOf, onReleaseTree, pollUntil } from '../support/release-tree.ts'

const WORD = 'the word is HERON'
const HANDED = plan(
  [files('read', { path: 'note.md' })],
  [agents('report', { text: `the note says: ${WORD}` })],
)
const ECHO = 'echo the-shell-is-done'

/** Who spoke, in order, without the reminders: how many of those have come by a turn depends on when it is taken. */
const speakers = (asked: Asked | undefined) =>
  asked?.said.filter(said => said.from !== 'reminder').map(said => said.from)

/** The outcomes of background calls that came back. */
const outcomesOf = (asked: Asked | undefined): readonly string[] =>
  (asked?.by('reminder') ?? [])
    .map(said => said.text)
    .filter(text => text.startsWith('This is background call'))

describe('one journey on the interface of each model', () => {
  it.each([
    ['anthropic/claude-sonnet-5.6', '/api/v1/messages', 'OpenAI'],
    ['openai/gpt-6.2-sol', '/api/v1/responses', 'OpenAI'],
    ['google/gemini-4-neon', '/api/v1/chat/completions', 'Google'],
  ])(
    '%s: the calls, the result of a command in the background, and the work and the report of another agent are read alike',
    { tags: ['slow'], timeout: 420_000 },
    async (model, spoken, upstream) => {
      const requests: Parameters<GatewayScript>[0][] = []
      const script: GatewayScript = async request => {
        requests.push(request)
        // A model takes an answer only from the upstream its record pins, where the interface names one.
        const answer = await plannedModel(request)
        return { ...answer, body: answer.body.replaceAll('"OpenAI"', `"${upstream}"`) }
      }
      const exitCode = await onReleaseTree(
        { model, script, permission: 'bypass-permissions', unacknowledgedResults: 8 },
        async tree => {
          const created = await cliOk(tree, [
            'create-session',
            '--definition',
            'general-purpose',
            '--model',
            model,
          ])
          const session = String(created.body['session'])
          const results = await planner(tree)(
            session,
            [files('write', { path: 'note.md', text: WORD, mode: 'create' })],
            [
              command('Shell', 'execute', { script: ECHO, run_in_background: true }, 'say it'),
              agents('dispatch', { mode: 'delegate', agent: 'coding', model, instruction: HANDED }),
            ],
          )
          expect(results).toMatch(/^done request=/u)
          await pollUntil(
            'both outcomes and the report to be answered',
            () => historyOf(tree, session),
            () =>
              requests.some(
                ({ asked }) => asked.by('work').length > 0 && asked.by('tool').length === 2,
              ) &&
              requests.some(
                ({ asked }) => asked.by('work').length === 0 && outcomesOf(asked).length === 2,
              ),
          )
        },
      )
      expect(exitCode).toBe(0)
      expect(new Set(requests.map(request => request.asked.model))).toEqual(new Set([model]))
      expect(new Set(requests.map(request => request.spoken))).toEqual(new Set([spoken]))

      const child = requests.map(request => request.asked).filter(asked => asked.by('work').length)
      expect(speakers(child.at(-1))).toEqual([
        'system',
        'work',
        'assistant',
        'tool',
        'assistant',
        'tool',
      ])
      expect(child.at(-1)?.by('tool')[0]?.text).toContain(WORD)

      const own = requests.map(request => request.asked).filter(asked => !asked.by('work').length)
      expect(speakers(own[2])).toEqual([
        'system',
        'person',
        'assistant',
        'tool',
        'assistant',
        'tool',
        'tool',
      ])
      const outcomes = outcomesOf(own.at(-1))
      expect(outcomes.filter(text => text.includes('the-shell-is-done'))).toHaveLength(1)
      expect(outcomes.filter(text => text.includes(WORD))).toHaveLength(1)
    },
  )
})
