// @module-tag slow
// When a tenant plugin brings a DRB resource kind whose methods answer shapes the resource protocol does not take,
// showing the DRB still succeeds: healthy members answer as usual, and only the broken member is marked
// unavailable/unsupported with a reason naming that kind (C206).
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DrbServices } from '@omne-harness/drb-contract'
import { drbKey } from '@omne-harness/drb-cordis-contract/cordis'
import { expect, it } from 'vitest'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import {
  pluginServerKey,
  type PluginServerService,
} from '../../../src/rows/plugin-server/service.ts'
import { bodyOf, savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, pollUntil, toolCallsByRequest } from '../../support/release-tree.ts'

it(
  'a DRB holding both a healthy workspace member and a plugin-provided resource kind that answers wrong shapes still shows cleanly, isolating the fault to that one member (C206)',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const workdir = realpathSync(mkdtempSync(join(tmpdir(), 'drb-guest-misfit-')))
    mkdirSync(join(workdir, 'docs'), { recursive: true })

    const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
      const tenantRef = savedTenant(tree.home)
      const { tenant, principal } = tree.registrar()
      const pluginServer = tree.scope.get(pluginServerKey) as PluginServerService
      const drb = tree.scope.get(drbKey) as DrbServices

      // Register a real workspace so the DRB has a healthy official member alongside the misbehaving guest kind.
      const wsReg = await tree.cli(['workspace', 'register', workdir])
      expect(wsReg.status, wsReg.stderr).toBe(0)
      const wsBody = bodyOf(wsReg)
      const workspaceId = String(wsBody['workspace'])
      const instanceId = String(wsBody['instance'])

      // Publish a tenant plugin registering `misfit.ticket` on `drb.resources`.
      // `resolve` succeeds so the DRB can be created, while `availability`, `operations`, `changes`, and `contributes`
      // all return malformed shapes that violate the resource protocol.
      const uploaded = await uploadPlugin(tree.clients.assets, tenantOf(tenantRef), 'misfit', {
        'plugin.json': JSON.stringify({
          schema: 1,
          name: 'misfit',
          summary: 'Registers a DRB resource kind that answers wrong shapes at runtime.',
          server: {
            members: [
              {
                point: 'drb.resources',
                key: 'misfit.ticket',
                module: 'kind.js',
                export: 'kind',
              },
            ],
          },
        }),
        'kind.js': [
          'export const kind = () => ({',
          '  title: "坏形状工单",',
          '  reference: "ticket id such as T-1",',
          '  resolve: async ref => ({ state: "found", title: `Ticket ${ref.identity}`, describe: "resolved once" }),',
          '  availability: async () => ({ state: "not-a-valid-availability-state" }),',
          '  operations: async () => ({ state: "supported", value: "not-an-array" }),',
          '  changes: async () => ({ state: 999 }),',
          '  contributes: async () => ({ roots: "not-an-array" }),',
          '  settle: async () => ({ state: "done" }),',
          '})',
        ].join('\n'),
      })
      expect(uploaded.outcome).toBe('succeeded')

      const settled = await pollUntil(
        'misfit plugin to settle on server',
        async () => pluginServer.states(tenantRef)?.get('misfit'),
        state => state !== undefined && state.kind !== 'loading',
      )
      expect(settled, JSON.stringify(settled)).toMatchObject({ kind: 'loaded' })

      const asker = { tenant: drbTenantOf(tenant)!, principal }
      const actor = { kind: 'person' as const, principal: 'registrar' }
      const created = await drb.manage.create(asker, actor, {
        title: 'Mixed DRB',
        purpose: 'Verify C206 isolation when one guest resource kind answers wrong shapes',
        scope: '',
        members: [
          {
            ref: { kind: 'workspace', identity: workspaceId, scope: { instance: instanceId } },
            role: { name: 'repo', purpose: 'healthy workspace' },
          },
          {
            ref: { kind: 'misfit.ticket', identity: 'T-42' },
            role: { name: 'ticket', purpose: 'misbehaving guest kind' },
          },
        ],
        request: 'create-mixed-drb',
      })
      expect(created.kind, JSON.stringify(created)).toBe('done')
      if (created.kind !== 'done') return

      const shown = await drb.manage.show(asker, created.value.drb.id)
      expect(shown.kind, JSON.stringify(shown)).toBe('done')
      if (shown.kind !== 'done') return

      const members = shown.value.members ?? []
      expect(members).toHaveLength(2)
      const healthy = members.find(m => m.member.role.name === 'repo')
      const broken = members.find(m => m.member.role.name === 'ticket')

      // The healthy workspace member is completely unaffected and ready.
      expect(healthy?.availability).toEqual({ state: 'ready' })

      // Only the misbehaving guest kind member is marked unavailable with a clear reason naming `misfit.ticket`.
      expect(shown.value.standing).toBe('awake')
      expect(broken?.availability.state).toBe('basis-unavailable')
      expect(JSON.stringify(broken?.availability)).toContain('misfit.ticket')
      expect(JSON.stringify(broken?.availability)).toContain('only this member is affected')
      expect(broken?.operations).toMatchObject({
        unsupported: expect.stringContaining('misfit.ticket'),
      })
    })
    expect(exitCode).toBe(0)
  },
)
