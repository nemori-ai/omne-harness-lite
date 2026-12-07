// @module-tag slow
// Slow: a whole release tree with an external row that does the four things RSI needs through public forms only.
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assetsProtocol } from '@omne-harness/assets-protocol'
import { createClient } from '@omne-harness/sdk/core'
import { describe, expect, it } from 'vitest'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { bodyOf, savedLoginProof, savedTenant } from '../../r9/support.ts'
import { externalRowDirectory } from '../../support/external-row.ts'
import { until } from '../../support/listening.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import {
  originOf,
  protocolTransport,
  savedCredentials,
  tenantOf,
} from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsThenText, type ReleaseTree } from '../../support/release-tree.ts'
import { noisePng } from '../media-access/support.ts'
import { omne, person, post } from './support.ts'

/**
 * The external row lends the port `rsi`. Each method does one of the four things through a
 * credentialed call on the token the entry kept for its caller, or asks `principalStanding` about its caller.
 */
const RSI = `import { readFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
const LIMITS = { maxBytes: 100000, maxDepth: 32, maxItems: 1000, maxMembers: 100, maxStringLength: 100000, maxNumberLength: 100 }
const sha = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex')
const AGENT = (name, says) => '---\\nname: ' + name + '\\nsummary: ' + says + '\\nreferences:\\n  - { category: tool, name: Files, resident: true }\\n---\\n' + says + '\\n'
const pause = ms => new Promise(done => setTimeout(done, ms))
const done = value => ({ outcome: 'done', value: JSON.parse(JSON.stringify(value)) })
export async function row(kit) {
  const { tenantCodec } = await kit.use('@omne-harness/legal-identity')
  return {
    declaration: {
      row: 'ext-rsi',
      provides: [],
      requires: {
        protocolCalls: 'protocolCalls/2',
        deploymentContributions: 'deploymentContributions/1',
        principalStanding: 'principalStanding/1',
      },
    },
    plugin: {
      name: 'ext-rsi',
      inject: ['protocolCalls', 'deploymentContributions', 'principalStanding'],
      apply(ctx, config) {
        let kept
        const make = caller => {
          const parsed = tenantCodec.parse(caller.tenant)
          if (!parsed.ok) throw new Error('the caller has no tenant')
          const tenant = parsed.value
          const keeping = ctx.protocolCalls.keep({ principal: caller.principal, tenant: caller.tenant })
          const call = async (name, operation, body) => {
            const kept = await keeping
            if (kept.outcome !== 'kept') return { kind: 'not-kept', reason: kept.outcome }
            const answer = await ctx.protocolCalls.call({
              protocol: { name, major: 1 },
              operation,
              body: { tenant, ...body },
              token: kept.token,
              tenant: caller.tenant,
              id: randomUUID(),
            })
            return answer.kind === 'answered' ? { outcome: answer.outcome, body: answer.body } : answer
          }
          const upload = async (upload, name, text, expect) => {
            const bytes = new TextEncoder().encode(text)
            const begun = await call('assets', 'begin-asset-upload', {
              operation: upload, category: 'AgentDefinition', name,
              manifest: [{ path: 'AGENT.md', bytes: bytes.length }],
              ...(expect ? { expect } : {}),
            })
            const sent = await call('assets', 'append-asset-upload', { upload, path: 'AGENT.md', offset: 0, bytes })
            return { begun: begun.outcome, sent: sent.outcome }
          }
          const media = async (upload, held, file) => {
            const bytes = new Uint8Array(readFileSync(file))
            await call('media', 'begin-upload', { upload, mediaType: 'image/png', bytes: bytes.length })
            await call('media', 'append-upload-part', { upload, sequence: 0, part: bytes })
            const committed = await call('media', 'commit-upload', { upload, digest: sha(bytes) })
            if (committed.outcome !== 'succeeded') return { committed }
            const ref = committed.body.ref
            const hold = held
              ? await call('media', 'hold-media', { ref, holder: { work: 'rsi-job-1', position: 'input', purpose: 'source' } })
              : undefined
            return { ref, hold: hold?.outcome ?? null }
          }
          return {
            async ping() {
              return done('here')
            },
            async media() {
              const held = await media('rsi-held', true, config.pngFile)
              const staged = await media('rsi-staged', false, config.otherPngFile)
              let swept
              for (let tries = 0; tries < 40; tries += 1) {
                swept = await call('media', 'describe-media', { ref: staged.ref })
                if (swept.outcome === 'not-found') break
                await pause(500)
              }
              const now = await call('media', 'describe-media', { ref: held.ref })
              return done({ hold: held.hold, held: now.outcome, state: now.body?.state, staged: swept.outcome })
            },
            async assets() {
              const first = AGENT('rsi-a', 'Reviews what it is given.')
              const made = await upload('rsi-a-1', 'rsi-a', first, 'absent')
              const checked = await call('assets', 'check-asset', {
                category: 'AgentDefinition', name: 'rsi-a', expect: 'absent', content: { kind: 'upload', upload: 'rsi-a-1' },
              })
              const published = await call('assets', 'commit-asset-upload', { upload: 'rsi-a-1' })
              const again = await upload('rsi-a-2', 'rsi-a', AGENT('rsi-a', 'Another one.'), 'absent')
              const conflict = await call('assets', 'commit-asset-upload', { upload: 'rsi-a-2' })
              await upload('rsi-a-3', 'rsi-a', AGENT('rsi-a', 'A newer one.'))
              const newer = await call('assets', 'commit-asset-upload', { upload: 'rsi-a-3' })
              const version = published.body?.version
              const listed = await call('assets', 'read-asset-version', { category: 'AgentDefinition', name: 'rsi-a', version })
              const entries = listed.body?.entries ?? []
              const digest = 'sha256:' + createHash('sha256').update(
                [...entries].sort((a, b) => (a.path < b.path ? -1 : 1)).map(e => e.path + '\\0' + e.digest + '\\n').join(''),
              ).digest('hex')
              const page = await call('assets', 'read-asset-version', { category: 'AgentDefinition', name: 'rsi-a', version, path: 'AGENT.md' })
              const text = page.body?.part === undefined ? undefined : new TextDecoder().decode(page.body.part)
              return done({
                  made, checked, published: published.outcome, version, conflict: conflict.outcome,
                  newer: newer.body?.version, listed: listed.body?.kind, digest, same: text === first,
              })
            },
            async agent() {
              const read = name => call('agent', 'read-agent-definition', { name })
              const [coding, again, held, others] = [await read('coding'), await read('coding'), await read('rsi-a'), await read('rsi-f')]
              return done({
                  coding: coding.body?.source, runtime: Object.keys(coding.body?.runtime ?? {}).sort(),
                  digest: coding.body?.digest, again: again.body?.digest,
                  held: held.body?.source, others: others.outcome,
              })
            },
            async standing() {
              kept = caller
              return done(await ctx.principalStanding.read({ principal: caller.principal, tenant: caller.tenant }))
            },
            async recheck() {
              return done(await ctx.principalStanding.read({ principal: kept.principal, tenant: kept.tenant }))
            },
          }
        }
        const said = { takes: '{}', answers: 'done with what the external row saw' }
        ctx.deploymentContributions.put([{
          point: 'plugin.ports', major: 1, key: 'rsi', digest: 'rsi@ext-rsi',
          item: { make, methods: { ping: said, media: said, assets: said, agent: said, standing: said, recheck: said } },
        }])
      },
    },
  }
}
`

const MANIFEST = JSON.stringify({
  schema: 1,
  name: 'rsi-probe',
  summary: 'Runs one step of the external row it needs.',
  server: {
    needs: ['rsi'],
    members: [{ point: 'access.protocols', key: 'rsi/v1', module: 'protocol.js', export: 'make' }],
  },
})

const PROTOCOL = `export function make() {
  return {
    contract: {
      name: 'rsi',
      major: 1,
      operations: { run: { effect: 'commit', limit: 'small', body: { kind: 'object', fields: { step: { rule: { kind: 'text' } } } }, result: { kind: 'text' } } },
    },
    handlers: {
      async run(input, { ports }) {
        return { outcome: 'succeeded', body: JSON.stringify(await ports.rsi[input.step]({})) }
      },
    },
  }
}
`

const AGENT_F = `---
name: rsi-f
summary: Held by another tenant.
---
Held by another tenant.
`

type As = Readonly<{ proof: string; tenant: string }>

const run = (tree: ReleaseTree, name: string, as: As) =>
  post(tree, '/api/rsi/v1/run', as, { step: name })

/** What the step answered: the value the external row gave, read through the plugin's text result. */
async function step(tree: ReleaseTree, name: string, as: As): Promise<any> {
  const reply = await run(tree, name, as)
  expect(reply.status, reply.text).toBe(200)
  const answer = JSON.parse(JSON.parse(reply.text).body) as { outcome: string; value: unknown }
  expect(answer.outcome, reply.text).toBe('done')
  return answer.value
}

async function holdDefinition(port: number, home: string, tenant: string) {
  const assets = createClient(
    assetsProtocol,
    protocolTransport(originOf(port), savedCredentials(home)),
  )
  const bytes = new TextEncoder().encode(AGENT_F)
  const at = tenantOf(tenant)
  const upload = 'rsi-f-1'
  const begun = await assets['begin-asset-upload']({
    tenant: at,
    operation: upload,
    category: 'AgentDefinition',
    name: 'rsi-f',
    manifest: [{ path: 'AGENT.md', bytes: bytes.length }],
  })
  expect(begun.outcome).toBe('succeeded')
  await assets['append-asset-upload']({ tenant: at, upload, path: 'AGENT.md', offset: 0, bytes })
  expect((await assets['commit-asset-upload']({ tenant: at, upload })).outcome).toBe('succeeded')
}

async function mounted(tree: ReleaseTree, as: As) {
  await until(
    async () => (await run(tree, 'ping', as)).status === 200,
    'the protocol of the plugin to be mounted for its tenant',
    30_000,
  )
}

describe('an external row does what RSI needs through public forms only, on the release tree (C17)', () => {
  it(
    'it holds a media past its staging, publishes create only, checks before and reads back after, reads the definitions a tenant sees, and asks whether its caller is still a member',
    { timeout: 600_000 },
    async () => {
      const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'external-e2e-2-')))
      const pngFile = join(scratch, 'picture.png')
      const otherPngFile = join(scratch, 'other.png')
      writeFileSync(pngFile, noisePng(24, 16))
      writeFileSync(otherPngFile, noisePng(16, 24))
      try {
        const directory = externalRowDirectory(scratch, { 'row.mjs': RSI })
        const exitCode = await onReleaseTree(
          {
            script: toolCallsThenText(() => []),
            externalRows: [{ id: 'ext-rsi', directory, config: { pngFile, otherPngFile } }],
            rowConfig: { media: { stagingTtlMs: 2000 }, 'media-sweep': { intervalMs: 1000 } },
          },
          async tree => {
            await settledSession(tree, 'hello')
            const alice: As = { proof: savedLoginProof(tree.home), tenant: savedTenant(tree.home) }
            const made = await uploadPlugin(
              tree.clients.assets,
              tenantOf(alice.tenant),
              'rsi-probe',
              {
                'plugin.json': MANIFEST,
                'protocol.js': PROTOCOL,
              },
            )
            if (made.outcome !== 'succeeded') throw new Error(JSON.stringify(made))
            await mounted(tree, alice)

            // A media it holds is read past its staging and a sweep; one it did not hold is swept.
            const media = await step(tree, 'media', alice)
            expect(media, JSON.stringify(media)).toEqual({
              hold: 'succeeded',
              held: 'succeeded',
              state: 'held',
              staged: 'not-found',
            })

            // Create only, the check before and the read back after.
            const frank = await person(tree, 'frank')
            await holdDefinition(tree.port, frank.home, savedTenant(frank.home))
            const assets = await step(tree, 'assets', alice)
            expect(assets, JSON.stringify(assets)).toMatchObject({
              made: { begun: 'succeeded', sent: 'succeeded' },
              checked: {
                outcome: 'succeeded',
                body: { references: [{ category: 'tool', name: 'Files' }] },
              },
              published: 'succeeded',
              conflict: 'conflict',
              listed: 'directory',
              same: true,
            })
            expect(assets.checked.body.version).toBe(assets.version)
            expect(assets.digest).toBe(assets.version)
            expect(assets.newer).not.toBe(assets.version)

            // The definitions the tenant sees: the release's, its own, never another tenant's.
            const agent = await step(tree, 'agent', alice)
            expect(agent, JSON.stringify(agent)).toMatchObject({
              coding: 'official',
              held: 'held',
              others: 'not-found',
            })
            expect(agent.runtime).toEqual(
              expect.arrayContaining([
                'entryContract',
                'execution',
                'extensions',
                'modes',
                'requiredIdentities',
              ]),
            )
            expect(agent.runtime).not.toContain('residentReferences')
            const read = await step(tree, 'agent', alice)
            expect(read.digest).toBe(read.again)

            // A member of the team calls the port; once removed, the kept caller is not a member.
            const created = await omne(tree, tree.home, [
              'create-organization',
              '--name',
              'rsi team',
              '--governance-model-id',
              'default-team',
            ])
            const team = String(bodyOf(created)['organizationId'])
            const teamTenant = String(bodyOf(created)['tenantId'])
            await omne(tree, tree.home, ['switch-current-tenant', '--tenant-id', teamTenant])
            await omne(tree, tree.home, [
              'issue-member-invitation',
              '--invited-login-identifier',
              'frank',
            ])
            const received = await omne(tree, frank.home, ['query-received-invitations'])
            const invitations = bodyOf(received)['invitations'] as { invitationId: string }[]
            await omne(tree, frank.home, [
              'accept-member-invitation',
              '--invitation-id',
              invitations[0]!.invitationId,
            ])
            const memberships = bodyOf(await omne(tree, frank.home, ['query-own-memberships']))[
              'memberships'
            ] as { organizationId: string; tenantId: string }[]
            const frankInTeam: As = {
              proof: savedLoginProof(frank.home),
              tenant: memberships.find(m => m.organizationId === team)!.tenantId,
            }
            const teamPlugin = await uploadPlugin(
              createClient(
                assetsProtocol,
                protocolTransport(originOf(tree.port), savedCredentials(frank.home)),
              ),
              tenantOf(frankInTeam.tenant),
              'rsi-probe',
              { 'plugin.json': MANIFEST, 'protocol.js': PROTOCOL },
            )
            if (teamPlugin.outcome !== 'succeeded') throw new Error(JSON.stringify(teamPlugin))
            await mounted(tree, frankInTeam)
            expect(await step(tree, 'standing', frankInTeam)).toEqual({ kind: 'member' })
            await omne(tree, tree.home, [
              'remove-member',
              '--organization-id',
              team,
              '--account-id',
              frank.account,
              '--expected-role',
              'member',
            ])
            expect(await step(tree, 'recheck', alice)).toEqual({ kind: 'not-member' })
          },
        )
        expect(exitCode).toBe(0)
      } finally {
        rmSync(scratch, { recursive: true, force: true })
      }
    },
  )
})
