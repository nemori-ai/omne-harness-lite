// @module-tag slow
import { expect, it } from 'vitest'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import { historyOf, onReleaseTree, pollUntil, type Entry } from '../support/release-tree.ts'

const sse = (events: readonly unknown[]) =>
  `${events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')}data: [DONE]\n\n`

const OPENAI = 'openai/gpt-6.2-sol'
// Its reasoning is bound to the prefix it was made on.
const CLAUDE = 'anthropic/claude-sonnet-5.6'
const SIGNED = 'SIGNATURE-OF-THE-CLAUDE-THINKING'

type Sent = Readonly<{ asked: Asked; spoken: string }>

const terminals = (entries: readonly Entry[]) =>
  entries.filter(entry => entry.kind === 'run.terminal').length

it('C19: a session on a Claude model switches to OpenAI and back; the switch-out leaves the thinking behind, the switch-back carries it, and the history only grows', async () => {
  const sent: Sent[] = []
  const reads: (readonly Entry[])[] = []
  await onReleaseTree(
    {
      permission: 'bypass-permissions',
      collaboration: 'co-work',
      model: CLAUDE,
      script: ({ asked, spoken }) => {
        sent.push({ asked, spoken })
        const claude = asked.model.startsWith('anthropic/')
        const serving = { model: asked.model, provider: claude ? 'Anthropic' : 'OpenAI' }
        const thinking = claude
          ? [
              {
                ...serving,
                choices: [
                  {
                    delta: {
                      reasoning_details: [
                        { type: 'reasoning.encrypted', id: 'th', index: 0, data: SIGNED },
                      ],
                    },
                  },
                ],
              },
            ]
          : []
        const events = [
          ...thinking,
          { ...serving, choices: [{ delta: { content: `answer ${String(sent.length)}` } }] },
          {
            choices: [{ delta: {}, finish_reason: 'stop' }],
            usage: { prompt_tokens: 40, completion_tokens: 30, total_tokens: 70 },
          },
        ]
        return { status: 200, contentType: 'text/event-stream', body: sse(events) }
      },
    },
    async tree => {
      const turn = async (count: number) => {
        const entries = await pollUntil(
          `run ${String(count)} ends`,
          () => historyOf(tree, session),
          seen => terminals(seen) >= count,
        )
        reads.push(entries)
      }
      const select = async (model: string) => {
        const answer = await tree.cli(['select-model', '--session', session, '--model', model])
        expect(answer.status, `${answer.stdout}\n${answer.stderr}`).toBe(0)
        expect(JSON.parse(answer.stdout)).toMatchObject({ outcome: 'succeeded' })
      }
      const send = async (text: string) => {
        const answer = await tree.cli(['send-input', '--session', session, '--text', text])
        expect(answer.status, answer.stderr).toBe(0)
      }
      const session = await tree.startSession('first: think on Claude')
      await turn(1)
      await select(OPENAI)
      await send('second: answer on OpenAI')
      await turn(2)
      await select(CLAUDE)
      await send('third: back on Claude')
      await turn(3)
    },
  )
  expect(sent.map(item => [item.spoken, item.asked.model])).toEqual([
    ['/api/v1/messages', CLAUDE],
    ['/api/v1/responses', OPENAI],
    ['/api/v1/messages', CLAUDE],
  ])
  const [, out, back] = sent as [Sent, Sent, Sent]
  expect(out.asked.said.flatMap(each => each.carried)).toEqual([])
  expect(out.asked.carries(SIGNED)).toBe(false)
  expect(back.asked.said.find(each => each.from === 'assistant')?.carried).toContain(SIGNED)
  for (const [earlier, later] of [
    [reads[0], reads[1]],
    [reads[1], reads[2]],
  ] as const)
    expect(later?.slice(0, earlier?.length ?? 0)).toEqual(earlier)
})
