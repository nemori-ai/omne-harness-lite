// @module-tag slow
import { expect, it } from 'vitest'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import { onReleaseTree, pollUntil, historyOf } from '../support/release-tree.ts'

const sse = (events: readonly unknown[]) =>
  `${events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')}data: [DONE]\n\n`

const STEPS = 3

// Everything beside what was said must stay the same; the system prompt is the first thing said.
const rest = ({ model, tools, effort }: Asked) => ({ model, tools, effort })

it('a later request of a tool loop starts with the whole earlier request', async () => {
  const requests: Asked[] = []
  await onReleaseTree(
    {
      permission: 'bypass-permissions',
      collaboration: 'co-work',
      script: ({ asked }) => {
        requests.push(asked)
        const serving = { model: asked.model }
        const step = requests.length
        const events: unknown[] =
          step <= STEPS
            ? [
                { ...serving, choices: [{ delta: { content: `step ${step}` } }] },
                {
                  ...serving,
                  choices: [
                    {
                      delta: {
                        tool_calls: [
                          {
                            index: 0,
                            id: `call_${step}`,
                            type: 'function',
                            function: {
                              name: 'Ask',
                              arguments: JSON.stringify({ command: 'no-such-command', params: {} }),
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
                { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
              ]
            : [
                { ...serving, choices: [{ delta: { content: 'done' } }] },
                { choices: [{ delta: {}, finish_reason: 'stop' }] },
              ]
        return { status: 200, contentType: 'text/event-stream', body: sse(events) }
      },
    },
    async world => {
      const session = await world.startSession('Run the loop and finish.')
      await pollUntil(
        'the tool loop ends',
        () => historyOf(world, session),
        seen => seen.some(entry => entry.kind === 'run.terminal'),
      )
    },
  )
  expect(requests).toHaveLength(STEPS + 1)
  for (let at = 1; at < requests.length; at++) {
    const earlier = requests[at - 1]!
    const later = requests[at]!
    expect(rest(later), `request ${at + 1}: all beside what was said`).toEqual(rest(earlier))
    expect(later.said.length).toBeGreaterThan(earlier.said.length)
    expect(
      later.said.slice(0, earlier.said.length),
      `request ${at + 1} starts with request ${at}`,
    ).toEqual(earlier.said)
  }
})
