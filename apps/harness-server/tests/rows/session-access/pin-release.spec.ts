import { expect, it } from 'vitest'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { savedTenant } from '../../r9/support.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsThenText } from '../../support/release-tree.ts'

it(
  'pins a session over the release tree: it heads the list that asks for the pinned first, and only that one',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const exitCode = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
      const older = sessionRef(await settledSession(tree, '先说的一段'))
      const newer = sessionRef(await settledSession(tree, '后说的一段'))
      const tenant = tenantOf(savedTenant(tree.home))
      const { session: client } = tree.clients
      const rows = async (pinnedFirst?: true) => {
        const listed = await client['list-sessions']({
          tenant,
          cursor: null,
          ...(pinnedFirst === undefined ? {} : { pinnedFirst }),
        })
        if (listed.outcome !== 'succeeded') throw new Error(`list-sessions: ${listed.outcome}`)
        return listed.body.sessions.map(row => [row.session, row.pinned === true])
      }
      const pin = (pinned: boolean, controlId: string) =>
        client['pin-session']({ tenant, session: older, controlId, pinned })
      const plain = [
        [newer, false],
        [older, false],
      ]
      expect(await rows(true)).toEqual(plain)
      expect(await pin(true, 'c-1')).toEqual({
        outcome: 'succeeded',
        body: { controlId: 'c-1', pinned: true },
      })
      expect(await rows(true)).toEqual([
        [older, true],
        [newer, false],
      ])
      expect(await rows()).toEqual([
        [newer, false],
        [older, true],
      ])
      expect(await pin(false, 'c-2')).toMatchObject({ outcome: 'succeeded' })
      expect(await rows(true)).toEqual(plain)
    })
    expect(exitCode).toBe(0)
  },
)
