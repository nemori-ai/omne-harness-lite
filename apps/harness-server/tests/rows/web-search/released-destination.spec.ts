// @module-tag slow
import { expect, it } from 'vitest'
import { startExaStub } from '../../fixtures/exa-stub.ts'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { savedTenant } from '../../r9/support.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsThenText, toolResults } from '../../support/release-tree.ts'
import {
  answerCard,
  endedRuns,
  pendingCard,
  setGate,
} from '../authorization/release-flow-support.ts'

it(
  'binds a human release to the displayed search address even if the tenant edits it before answering',
  { timeout: 300_000 },
  async () => {
    const first = await startExaStub()
    const second = await startExaStub(() => ({
      status: 200,
      body: {
        results: [
          {
            url: 'https://result.example/second',
            title: 'Approved second endpoint',
            content: 'fixture excerpt',
          },
        ],
      },
    }))
    first.trustInProcess()
    second.trustInProcess()
    try {
      const script = toolCallsThenText(body => {
        const label = /probe-(before|after)/.exec(body)?.[1]
        return label
          ? [
              {
                id: 'query-' + label,
                tool: 'Web',
                arguments: JSON.stringify({
                  command: 'search',
                  params: { query: 'probe-' + label, limit: 1 },
                }),
              },
            ]
          : []
      })
      const status = await onReleaseTree({ script, permission: 'auto_permission' }, async tree => {
        await settledSession(tree, 'open the workspace')
        const tenant = savedTenant(tree.home)
        const described = await tree.clients.assets['describe-asset']({
          tenant: tenantOf(tenant),
          category: 'web-search',
          name: 'SearXNG',
        })
        if (described.outcome !== 'succeeded' || !described.body.item.settingsHolding)
          throw new Error('official SearXNG holding unavailable: ' + JSON.stringify(described))
        const set = async (asset: string, item: string, value: unknown) => {
          const reply = await tree.cli([
            'setting',
            'set',
            asset,
            item,
            '--value',
            JSON.stringify(value),
          ])
          expect(reply.status, reply.stderr).toBe(0)
        }
        await set('SearXNG', 'target', first.url)
        await set('Web', 'searchConfiguration', {
          tenant,
          asset: { category: 'web-search', name: 'SearXNG' },
          holding: described.body.item.settingsHolding,
          holdingRef: described.body.item.holding,
        })
        await setGate(
          tree,
          { kind: 'asset', category: 'tool', name: 'Web' },
          'fetch',
          'ask',
          'ask-for-search',
        )
        const session = await tree.startSession('probe-before')
        const seen = await pendingCard(tree, session, 'search on original address')
        expect(JSON.stringify(seen.question)).toContain(first.url)
        await set('SearXNG', 'target', second.url)
        await answerCard(tree, seen, ['--option', 'allow-once'], 'answer-for-first')
        const stopped = toolResults(await endedRuns(tree, session, 1))
        expect(stopped.length).toBeGreaterThan(0)
        expect([first.requests().length, second.requests().length]).toEqual([0, 0])

        const next = await tree.startSession('probe-after')
        const changed = await pendingCard(tree, next, 'search on edited address')
        expect(JSON.stringify(changed.question)).toContain(second.url)
        await answerCard(tree, changed, ['--option', 'allow-once'], 'answer-for-second')
        expect(toolResults(await endedRuns(tree, next, 1)).join('\n')).toContain(
          'Approved second endpoint',
        )
        expect([first.requests().length, second.requests().length]).toEqual([0, 1])
        expect(second.requests()[0]?.body).toMatchObject({ q: 'probe-after' })
      })
      expect(status).toBe(0)
    } finally {
      await second.close()
      await first.close()
    }
  },
)
