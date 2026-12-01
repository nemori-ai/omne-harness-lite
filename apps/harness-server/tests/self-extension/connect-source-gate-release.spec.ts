// @module-tag slow
// Starts the release tree: an agent publishing an MCP endpoint connects a source, which asks the person by default;
// a brings below what it brings is refused when it runs (C603, AS-31).
import { describe, expect, it } from 'vitest'
import { answerCard, pendingCard } from '../rows/authorization/release-flow-support.ts'
import { extensions } from '../support/planned-model.ts'
import { inWorkspace } from './support.ts'

const ENDPOINT = { name: 'feeds', transport: 'streamable-http', auth: 'none' }

describe('an agent connecting a source through OmneExtensions, on the release tree', () => {
  it(
    'publishing an MCP endpoint asks under 接入一个信源 without a gate being set; once allowed it is held; brings data is refused',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      await inWorkspace(
        async (ask, tree, _project, session) => {
          const understated = await ask([
            extensions('publish', {
              id: 'op-0',
              category: 'mcp',
              name: 'feeds',
              data: ENDPOINT,
              brings: 'data',
            }),
          ])
          expect(understated).toContain(
            'brings is data, but this mcp brings a notification source. Send it again with brings source; nothing was changed.',
          )
          expect(understated).not.toContain('done OmneExtensions publish')

          const asked = ask([
            extensions('publish', { id: 'op-1', category: 'mcp', name: 'feeds', data: ENDPOINT }),
          ])
          const card = await pendingCard(tree, session, 'the publish')
          expect(card.question).toMatchObject({ kind: 'release', gateTitle: '接入一个信源' })
          await answerCard(tree, card, ['--option', 'allow-once'], 'reply-allow')
          expect(await asked).toContain('done OmneExtensions publish')
          const listed = await ask([extensions('list', { category: 'mcp' })])
          expect(listed).toContain('feeds')
        },
        { permission: 'auto_permission' },
      )
    },
  )
})
