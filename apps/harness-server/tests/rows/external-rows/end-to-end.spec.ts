// @module-tag slow
// Slow: a whole release tree with an external row, a tenant's plugin and two logins.
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { runOmne, savedLoginProof, savedTenant } from '../../r9/support.ts'
import { externalRowDirectory } from '../../support/external-row.ts'
import { until } from '../../support/listening.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { originOf, tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsThenText, type ReleaseTree } from '../../support/release-tree.ts'

/** The external row lends the port `lender`; each call reads the operator's login proof and asks identity/v1 through it. */
const LENDER = `import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
export function row() {
  return {
    declaration: {
      row: 'ext-lender',
      provides: [],
      requires: { protocolCalls: 'protocolCalls/1', deploymentContributions: 'deploymentContributions/1' },
    },
    plugin: {
      name: 'ext-lender',
      inject: ['protocolCalls', 'deploymentContributions'],
      apply(ctx, config) {
        const make = caller => ({
          async tenant() {
            const answer = await ctx.protocolCalls.call({
              protocol: { name: 'identity', major: 1 },
              operation: 'query-current-tenant',
              body: {},
              proof: readFileSync(config.proofFile, 'utf8').trim(),
              tenant: caller.tenant,
              id: randomUUID(),
            })
            if (answer.kind !== 'answered' || answer.outcome !== 'succeeded')
              return { outcome: 'unavailable', reason: JSON.stringify(answer) }
            const signed = caller.principal !== undefined && caller.principal !== null
            return { outcome: 'done', value: { caller: { tenant: caller.tenant, plugin: caller.plugin, signed }, current: answer.body } }
          },
        })
        ctx.deploymentContributions.put([{
          point: 'plugin.ports',
          major: 1,
          key: 'lender',
          digest: 'lender@ext-lender',
          item: { make, methods: { tenant: { takes: '{}', answers: 'done with the caller and the tenant the operator login acts for' } } },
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

type Reply = Readonly<{ status: number; text: string }>

function post(
  tree: ReleaseTree,
  path: string,
  as: Readonly<{ proof?: string; tenant?: string }>,
): Promise<Reply> {
  const text = '{}'
  const headers: Record<string, string> = {
    host: `127.0.0.1:${tree.port}`,
    'content-type': 'application/json',
    'content-length': String(Buffer.byteLength(text)),
    'omne-message-id': `m-${Math.random()}`,
  }
  if (as.proof !== undefined) headers['authorization'] = `Bearer ${as.proof}`
  if (as.tenant !== undefined) headers['omne-acting-tenant'] = as.tenant
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port: tree.port, method: 'POST', path, headers },
      res => {
        let reply = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => (reply += chunk))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text: reply }))
      },
    )
    req.on('error', reject)
    req.end(text)
  })
}

async function another(tree: ReleaseTree, name: string): Promise<string> {
  const base = dirname(tree.home)
  const home = join(base, name)
  for (const command of ['register', 'login']) {
    const args = [command, '--login-identifier', name]
    const server = originOf(tree.port)
    const done = await runOmne({ args, home, server, cwd: base, credential: `${name}-pw-3b7e90d1` })
    expect(done.status, done.stderr).toBe(0)
  }
  return home
}

describe('an external row lends a port to the plugin of a tenant, on the release tree', () => {
  it(
    "the plugin's protocol reaches the external row through the port, the row reads identity/v1 with the operator's login, the caller is the tenant that holds the plugin; another tenant's login finds the protocol not mounted",
    { timeout: 300_000 },
    async () => {
      const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'external-e2e-')))
      const proofFile = join(scratch, 'operator-login-proof')
      writeFileSync(proofFile, '')
      try {
        const directory = externalRowDirectory(scratch, { 'row.mjs': LENDER })
        const exitCode = await onReleaseTree(
          {
            script: toolCallsThenText(() => []),
            externalRows: [{ id: 'ext-lender', directory, config: { proofFile } }],
          },
          async tree => {
            await settledSession(tree, 'hello')
            const alice = { proof: savedLoginProof(tree.home), tenant: savedTenant(tree.home) }
            writeFileSync(proofFile, alice.proof)
            const frankHome = await another(tree, 'frank')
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
                caller: { tenant: alice.tenant, plugin: 'asker', signed: true },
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
