// @module-tag slow
// Starts the release tree: what was said in English is asked for in Chinese, and a small model gives the words it is found by.
import { expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { turn } from '../../support/independent-setting.ts'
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

it(
  'puts the first hits in the order a rerank model gives, only for a person who turned that on',
  { timeout: 300_000 },
  async () => {
    const plain = toolCallsByRequest(() => [])
    const asked: unknown[] = []
    const script: typeof plain = request => {
      if (request.posted?.['model'] !== 'mongodb/rerank-3') return plain(request)
      asked.push(request.posted)
      const results = [
        { index: 1, relevance_score: 0.9 },
        { index: 0, relevance_score: 0.2 },
      ]
      const body = JSON.stringify({ results, usage: { total_tokens: 9, cost: 0.000001 } })
      return { status: 200, contentType: 'application/json', body }
    }
    await onReleaseTree({ script }, async tree => {
      const said = ['the kernel kernel of the matter', 'the kernel is loaded first, then its rows']
      for (const text of said) {
        const session = await tree.startSession(text)
        await pollUntil(
          'the Run to end',
          () => historyOf(tree, session),
          entries => entries.some(entry => entry.kind === 'run.terminal'),
        )
      }
      const client = savedClients(tree.port, tree.home).session
      const tenant = tenantOf(savedTenant(tree.home))
      const content = { kind: 'literals', all: ['kernel'], caseSensitive: false } as const
      const search = async (reread: boolean) => {
        const found = await client['search-history']({
          tenant,
          content,
          closest: true,
          kinds: ['message.user'],
          cursor: null,
          ...(reread ? { reread } : {}),
        })
        if (found.outcome !== 'succeeded') throw new Error(JSON.stringify(found))
        return { reread: found.body.reread, order: found.body.hits.map(hit => hit.session) }
      }
      const before = await search(true)
      expect(before).toMatchObject({ reread: undefined })
      expect(before.order).toHaveLength(2)
      expect(asked).toEqual([])
      await turn(tree, { definition: 'search-page', item: 'reread' }, true)
      expect(await search(false)).toEqual({ ...before, reread: 'offered' })
      expect(await search(true)).toEqual({ reread: 'done', order: before.order.toReversed() })
      expect(asked).toEqual([
        {
          model: 'mongodb/rerank-3',
          query: 'kernel',
          documents: expect.toSatisfy(
            (given: string[]) => given.toSorted().join() === said.toSorted().join(),
          ),
        },
      ])
    })
  },
)
