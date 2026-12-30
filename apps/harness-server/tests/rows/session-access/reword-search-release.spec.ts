// @module-tag slow
// Starts the release tree: what was said in English is asked for in Chinese, and a small model gives the words it is found by.
import { expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { savedClients, tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  sse,
  toolCallsByRequest,
} from '../../support/release-tree.ts'

const ASKED = '压缩的触发线是几成'
const WORDS = ['threshold', 'compaction']
const TOLD = { language: 'English', words: [...WORDS, '触发线'], message: 'It is forty percent.' }

it(
  'finds in Chinese what was said in English, by the words a small model gives, asked as the person in the languages of their sessions',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const plain = toolCallsByRequest(() => [])
    const sent: { model: string; body: string; tools: number }[] = []
    const script: typeof plain = request => {
      const { asked } = request
      if (!asked.mentions('looked_for')) return plain(request)
      const { model, tools } = asked
      sent.push({ model, body: asked.transcript, tools: tools.length })
      return {
        status: 200,
        contentType: 'text/event-stream',
        body: sse([
          {
            model,
            provider: 'Anthropic',
            choices: [{ delta: { content: JSON.stringify({ by_language: [TOLD] }) } }],
          },
          { choices: [{ delta: {}, finish_reason: 'stop' }] },
          { choices: [], usage: { prompt_tokens: 9, completion_tokens: 4, total_tokens: 13 } },
        ]),
      }
    }
    const exitCode = await onReleaseTree({ script }, async tree => {
      const said = 'the threshold of the compaction is forty percent'
      const session = await tree.startSession(said)
      await pollUntil(
        'the Run to end',
        () => historyOf(tree, session),
        entries => entries.some(entry => entry.kind === 'run.terminal'),
      )
      const client = savedClients(tree.port, tree.home).session
      const tenant = tenantOf(savedTenant(tree.home))
      const content = { kind: 'literals', all: [ASKED], caseSensitive: false } as const
      const closest = (elsewhere: readonly string[]) =>
        client['search-history']({ tenant, content, closest: true, elsewhere, cursor: null })
      expect(await closest([])).toMatchObject({ outcome: 'succeeded', body: { hits: [] } })
      const reworded = await client['reword-search']({ tenant, text: ASKED })
      expect(reworded).toEqual({
        outcome: 'succeeded',
        body: { words: [...WORDS, '触发线'], said: ['It is forty percent.'] },
      })
      expect(sent).toHaveLength(1)
      expect(sent[0]).toMatchObject({ model: 'anthropic/claude-haiku-5.5', tools: 0 })
      expect(sent[0]!.body).toContain(ASKED)
      // The languages of the titles go out, the titles do not.
      expect(sent[0]!.body).toContain('English')
      expect(sent[0]!.body).not.toContain('the threshold of the compaction')
      expect(await closest([...WORDS, '触发线'])).toMatchObject({
        outcome: 'succeeded',
        body: { hits: [{ session, kind: 'message.user' }], nowhere: [ASKED] },
      })
    })
    expect(exitCode).toBe(0)
  },
)
