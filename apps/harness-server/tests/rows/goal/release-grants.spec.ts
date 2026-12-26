// @module-tag slow
import type { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import { officialPrincipalsKey } from '../../../src/entry/official-principals.ts'
import { OFFICIAL_PLUGINS, type ListedPlugin } from '../../../src/official-plugins.ts'
import { goal } from '../../../src/official-plugins/goal.ts'
import { officialRow } from '../../../src/official-rows.ts'
import { onReleaseTree, toolCallsByRequest } from '../../support/release-tree.ts'

// The deployment writes the plugin of goals a purpose that plugin never asked for.
vi.mock('../../../src/official-plugins.ts', async importOriginal => {
  const original = await importOriginal<typeof import('../../../src/official-plugins.ts')>()
  const listed = original.OFFICIAL_PLUGINS['goal'] as ListedPlugin
  const grants = { goal: [...(listed.grants?.['goal'] ?? []), 'session-directory'] }
  const goals = { ...listed, grants }
  return { ...original, OFFICIAL_PLUGINS: { ...original.OFFICIAL_PLUGINS, goal: goals } }
})

/** The plugin of goals, which tells the principal it acts as. */
function telling() {
  const told: { principal?: unknown } = {}
  const { plugin } = goal
  const apply = (ctx: Context, config: unknown) => {
    told.principal = ctx.get(officialPrincipalsKey)?.of('goal')
    return plugin.apply?.(ctx, config as never)
  }
  const row = officialRow({ ...goal, plugin: { ...plugin, apply } }, OFFICIAL_PLUGINS['goal'])
  return { told, plugins: () => ({ goal: row }) }
}

it(
  'a purpose the deployment writes and the plugin does not ask for is not granted: goals may send input, and not list the sessions of a tenant (C10)',
  { timeout: 300_000 },
  async () => {
    const { told, plugins } = telling()
    const script = toolCallsByRequest(() => [])
    const exit = await onReleaseTree({ script, plugins }, async tree => {
      const { tenant } = tree.registrar()
      const access = { principal: told.principal, tenant }
      const { sessionAccessCheck } = tree.scope
      const session = 'session-1'
      const command = { kind: 'accept', input: { tenant, session, value: { kind: 'ordinary' } } }
      const sends = { access, operation: 'accept', target: { kind: 'session', session, command } }
      const lists = { access, operation: 'directory.list', target: { kind: 'tenant', tenant } }
      expect(await sessionAccessCheck.check(sends as never)).toMatchObject({
        kind: 'allowed',
        subject: { kind: 'system', component: 'goal' },
      })
      expect(await sessionAccessCheck.check(lists as never)).toEqual({ kind: 'denied' })
    })
    expect(exit).toBe(0)
  },
)
