// @module-tag slow
// Slow: a whole release tree with an external row, a tenant's plugin and two logins.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import { externalRowDirectory } from '../../support/external-row.ts'
import { until } from '../../support/listening.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsThenText } from '../../support/release-tree.ts'
import { person, post } from './support.ts'

/**
 * The external row lends the port `lender`: each call has the entry keep its caller as a token, asks identity/v1 on
 * the token, and once more on the token with one character changed.
 */
const LENDER = `import { randomUUID } from 'node:crypto'
export function row() {
  return {
    declaration: {
      row: 'ext-lender',
      provides: [],
      requires: { protocolCalls: 'protocolCalls/2', deploymentContributions: 'deploymentContributions/1' },
    },
    plugin: {
      name: 'ext-lender',
      inject: ['protocolCalls', 'deploymentContributions'],
      apply(ctx) {
        const ask = (token, tenant) => ctx.protocolCalls.call({
          protocol: { name: 'identity', major: 1 },
          operation: 'query-current-tenant',
          body: {},
          token,
          tenant,
          id: randomUUID(),
        })
        const make = caller => ({
          async tenant() {
            const kept = await ctx.protocolCalls.keep({ principal: caller.principal, tenant: caller.tenant })
            if (kept.outcome !== 'kept') return { outcome: 'unavailable', reason: JSON.stringify(kept) }
            const answer = await ask(kept.token, caller.tenant)
            if (answer.kind !== 'answered' || answer.outcome !== 'succeeded')
              return { outcome: 'unavailable', reason: JSON.stringify(answer) }
            const changed = kept.token.slice(0, -1) + (kept.token.endsWith('A') ? 'B' : 'A')
            const forged = await ask(changed, caller.tenant)
            return { outcome: 'done', value: { caller: { tenant: caller.tenant, plugin: caller.plugin }, current: answer.body,
              forged: forged.kind === 'answered' ? forged.outcome : forged.reason,
              ownToken: JSON.stringify(answer).includes(kept.token) } }
          },
        })
        ctx.deploymentContributions.put([{
          point: 'plugin.ports',
          major: 1,
          key: 'lender',
          digest: 'lender@ext-lender',
          item: { make, methods: { tenant: { takes: '{}', answers: 'done with the caller and the tenant its kept token acts for' } } },
        }])
      },
    },
  }
}
`

const MANIFEST = JSON.stringify({
  schema: 1,
  name: 'asker',
  summary: 'Asks the lender whom it acts for.',
  server: {
    needs: ['lender'],
    members: [
      { point: 'access.protocols', key: 'asker/v1', module: 'protocol.js', export: 'make' },
    ],
  },
})

const PROTOCOL = `export function make() {
  return {
    contract: {
      name: 'asker',
      major: 1,
      operations: { who: { effect: 'read', limit: 'small', body: { kind: 'object', fields: {} }, result: { kind: 'text' } } },
    },
    handlers: {
      async who(_input, { ports }) {
        return { outcome: 'succeeded', body: JSON.stringify(await ports.lender.tenant({})) }
      },
    },
  }
}
`

describe('an external row lends a port to the plugin of a tenant, on the release tree', () => {
  it(
    "the plugin's protocol reaches the external row through the port, the row keeps its caller as a token and reads identity/v1 on it as that caller; a changed token is denied; another tenant's login finds the protocol not mounted",
    { timeout: 300_000 },
    async () => {
      const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'external-e2e-')))
      try {
        const directory = externalRowDirectory(scratch, { 'row.mjs': LENDER })
        const exitCode = await onReleaseTree(
          {
            script: toolCallsThenText(() => []),
            externalRows: [{ id: 'ext-lender', directory, config: {} }],
          },
          async tree => {
            await settledSession(tree, 'hello')
            const alice = { proof: savedLoginProof(tree.home), tenant: savedTenant(tree.home) }
            const frankHome = (await person(tree, 'frank')).home
            const frank = { proof: savedLoginProof(frankHome), tenant: savedTenant(frankHome) }
            const made = await uploadPlugin(tree.clients.assets, tenantOf(alice.tenant), 'asker', {
              'plugin.json': MANIFEST,
              'protocol.js': PROTOCOL,
            })
            if (made.outcome !== 'succeeded') throw new Error(JSON.stringify(made))
            await until(
              async () => (await post(tree, '/api/asker/v1/who', alice)).status === 200,
              'the protocol of the plugin to be mounted for its tenant',
              30_000,
            )

            const asked = await post(tree, '/api/asker/v1/who', alice)
            const own = JSON.parse(alice.tenant) as { account: string; organization: string }
            expect(JSON.parse(JSON.parse(asked.text).body)).toEqual({
              outcome: 'done',
              value: {
                caller: { tenant: alice.tenant, plugin: 'asker' },
                forged: 'denied',
                ownToken: false,
                current: {
                  tenantId: {
                    name: 'TenantId',
                    account: { name: 'AccountId', text: own.account },
                    organization: { name: 'OrganizationId', text: own.organization },
                  },
                },
              },
            })

            const nothing = await post(tree, '/api/nothing/v1/who', frank)
            expect([nothing.status, nothing.text]).toEqual([
              404,
              '{"kind":"not-executed","reason":"not-mounted"}',
            ])
            for (const as of [frank, { proof: frank.proof, tenant: alice.tenant }])
              expect(await post(tree, '/api/asker/v1/who', as)).toEqual(nothing)
          },
        )
        expect(exitCode).toBe(0)
      } finally {
        rmSync(scratch, { recursive: true, force: true })
      }
    },
  )
})
