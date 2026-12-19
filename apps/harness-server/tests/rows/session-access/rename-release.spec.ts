import { expect, it } from 'vitest'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { savedTenant } from '../../r9/support.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsThenText } from '../../support/release-tree.ts'

it(
  'names a session over the release tree: the list and the place say the name, and the default title once it is taken away',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const exitCode = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
      const said = `${'构建为什么变慢了'.repeat(5)}`
      const session = await settledSession(tree, said)
      const tenant = tenantOf(savedTenant(tree.home))
      const target = { tenant, session: sessionRef(session) }
      const { session: client } = tree.clients
      const titles = async () => {
        const listed = await client['list-sessions']({ tenant, cursor: null })
        if (listed.outcome !== 'succeeded') throw new Error(`list-sessions: ${listed.outcome}`)
        const placed = await client['read-session-place'](target)
        if (placed.outcome !== 'succeeded') throw new Error(`read-session-place: ${placed.outcome}`)
        return [listed.body.sessions.map(row => row.title), placed.body.title]
      }
      const first = [...said].slice(0, 32).join('')
      expect(await titles()).toEqual([[first], first])

      expect(
        await client['rename-session']({ ...target, controlId: 'c-1', title: '  构建 \n 排查 ' }),
      ).toEqual({ outcome: 'succeeded', body: { controlId: 'c-1', title: '构建 排查' } })
      expect(await titles()).toEqual([['构建 排查'], '构建 排查'])

      expect(
        await client['rename-session']({ ...target, controlId: 'c-2', title: '字'.repeat(81) }),
      ).toEqual({ outcome: 'invalid', body: {} })
      expect(await titles()).toEqual([['构建 排查'], '构建 排查'])

      expect(await client['rename-session']({ ...target, controlId: 'c-3', title: null })).toEqual({
        outcome: 'succeeded',
        body: { controlId: 'c-3', title: null },
      })
      expect(await titles()).toEqual([[first], first])
    })
    expect(exitCode).toBe(0)
  },
)
