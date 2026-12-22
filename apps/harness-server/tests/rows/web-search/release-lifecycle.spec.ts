// @module-tag slow
import type { Context } from '@deepseek-ai/cordis'
import { scopeOfLayer } from '@omne-harness/assets'
import { searxngSearchCodec } from '@omne-harness/tool-host-local/web'
import { expect, it } from 'vitest'
import { startExaStub } from '../../fixtures/exa-stub.ts'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { savedTenant } from '../../r9/support.ts'
import { settled } from '../../support/tools-flow.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsThenText, toolResults } from '../../support/release-tree.ts'
import { answerCard, endedRuns, pendingCard } from '../authorization/release-flow-support.ts'
import { treeOf } from '../media-intake/support.ts'

it(
  'ends held search releases when the configuration is disabled or its engine conflicts, is removed, or changes generation',
  { timeout: 300000 },
  async () => {
    const first = await startExaStub()
    const other = await startExaStub()
    first.trustInProcess()
    other.trustInProcess()
    try {
      const script = toolCallsThenText(asked => {
        const query = /lifecycle-(disabled|conflict|removed|replaced|fresh)/.exec(
          asked.transcript,
        )?.[0]
        return query
          ? [
              {
                id: query,
                tool: 'Web',
                arguments: JSON.stringify({ command: 'search', params: { query } }),
              },
            ]
          : []
      })
      const code = await onReleaseTree({ script, permission: 'auto_permission' }, async tree => {
        await settledSession(tree, 'initialize tenant')
        const tenantText = savedTenant(tree.home)
        const tenant = tenantOf(tenantText)
        const key = 'private-search-test'
        const install = (name: string) =>
          tree.scope.plugin({
            name,
            inject: ['webSearchEngines'],
            apply(ctx: Context) {
              ctx.webSearchEngines.register(
                key,
                searxngSearchCodec,
                scopeOfLayer('tenant', tenantText),
              )
            },
          })
        let active = await install('direct-search-primary')
        const engines = tree.scope.get('webSearchEngines')
        const assets = tree.clients.assets
        const configuration = async (name: string, target: string, engine = key) => {
          const request = { tenant, category: 'web-search', name }
          const made = await assets['create-asset']({
            ...request,
            operation: 'create-' + name,
            body: treeOf({
              engine,
              protocolVersion: 1,
              target,
              options: {},
              credentials: [],
            }),
          })
          if (made.outcome !== 'succeeded') throw new Error('configuration creation failed')
          const row = await settled(
            tree,
            'read configuration holding ' + name,
            () => assets['describe-asset'](request),
            response => response.outcome !== 'basis-unavailable',
          )
          if (row.outcome !== 'succeeded' || !row.body.item.settingsHolding)
            throw new Error('search settings missing for ' + name + ': ' + JSON.stringify(row))
          expect(row.body.item.holding).toBe(made.body.holding)
          return {
            tenant: tenantText,
            asset: { category: 'web-search', name },
            holdingRef: made.body.holding,
            holding: row.body.item.settingsHolding,
          }
        }
        const a = await configuration('ControlledA', first.url)
        const b = await configuration('ControlledB', other.url)
        const select = async (selection: typeof a) => {
          const set = await tree.cli([
            'setting',
            'set',
            'Web',
            'searchConfiguration',
            '--value',
            JSON.stringify(selection),
          ])
          expect(set.status, set.stderr).toBe(0)
        }
        const enabled = async (value: boolean) => {
          expect(
            (
              await assets['set-asset-enabled']({
                tenant,
                holding: a.holdingRef,
                enabled: value,
                operation: 'enable-' + String(value),
              })
            ).outcome,
          ).toBe('succeeded')
        }
        await select(a)
        const cause = async (label: string, change: () => Promise<void>) => {
          const session = await tree.startSession('lifecycle-' + label)
          const card = await pendingCard(tree, session, label)
          expect(JSON.stringify(card.question)).toContain(first.url)
          await change()
          await answerCard(tree, card, ['--option', 'allow-once'], 'approve-' + label)
          const result = await endedRuns(tree, session, 1)
          expect(toolResults(result).length).toBeGreaterThan(0)
          expect([first.requests().length, other.requests().length]).toEqual([0, 0])
        }
        await cause('disabled', () => enabled(false))
        await enabled(true)
        let duplicate: Awaited<ReturnType<typeof install>> | undefined
        await cause('conflict', async () => {
          duplicate = await install('direct-search-conflict')
          expect(engines?.resolve(key, tenant)).toBeUndefined()
        })
        await duplicate?.dispose()
        await cause('removed', async () => {
          await active.dispose()
          expect(engines?.resolve(key, tenant)).toBeUndefined()
        })
        active = await install('direct-search-reopened')
        await cause('replaced', async () => {
          const prior = engines?.resolve(key, tenant)?.generation
          expect(prior).toBeDefined()
          await active.dispose()
          active = await install('direct-search-replacement')
          const next = engines?.resolve(key, tenant)?.generation
          expect(next).toBeDefined()
          expect(next).not.toBe(prior)
        })
        const brokenKey = 'invalid-options-reader'
        const broken = await tree.scope.plugin({
          name: brokenKey,
          inject: ['webSearchEngines'],
          apply(ctx: Context) {
            ctx.webSearchEngines.register(
              brokenKey,
              {
                ...searxngSearchCodec,
                acceptsConfiguration() {
                  throw new Error('provider-private-diagnostic')
                },
              },
              scopeOfLayer('tenant', tenantText),
            )
          },
        })
        await select(await configuration('BrokenEngine', first.url, brokenKey))
        const resolution = await tree.scope.get('webSearchConfigurations')?.resolve({ tenant })
        expect(resolution).toEqual({
          kind: 'unavailable',
          reason: 'search implementation could not validate options',
        })
        expect([first.requests().length, other.requests().length]).toEqual([0, 0])
        await broken.dispose()
        await select(b)
        const fresh = await tree.startSession('lifecycle-fresh')
        const card = await pendingCard(tree, fresh, 'fresh search')
        expect(JSON.stringify(card.question)).toContain(other.url)
        await answerCard(tree, card, ['--option', 'allow-once'], 'approve-fresh')
        expect(toolResults(await endedRuns(tree, fresh, 1)).join('\n')).toContain('done Web search')
        expect([first.requests().length, other.requests().length]).toEqual([0, 1])
        await active.dispose()
      })
      expect(code).toBe(0)
    } finally {
      await other.close()
      await first.close()
    }
  },
)
