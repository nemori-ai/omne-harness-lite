import { createHash } from 'node:crypto'
import { open, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { assetsProtocol } from '@omne-harness/assets-protocol'
import { createClient } from '@omne-harness/sdk/core'
import { expect } from 'vitest'
import { sessionWorkIssuerOf } from '../../../src/entry/principals.ts'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import { externalRowDirectory } from '../../support/external-row.ts'
import {
  originOf,
  protocolTransport,
  savedCredentials,
  tenantOf,
  type ProtocolClients,
} from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsThenText, type ReleaseTree } from '../../support/release-tree.ts'
import { until } from '../../support/listening.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { person, post } from './support.ts'

/**
 * An external row that knows only the two narrow contracts: it puts a directory category and a data category, and
 * lends `probeLibrary`, which lists, opens and streams what a tenant holds as the principal it is given.
 */
const PROBE = `import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
const text = value => ({ kind: 'string', value })
const objectSchema = { kind: 'object', entries: [{ key: 'type', value: text('object') }] }
const fields = (...pairs) => ({ kind: 'object', entries: pairs.map(([key, value]) => ({ key, value })) })
const ok = () => ({ ok: true })
const contract = category => ({
  category, schema: objectSchema, judge: ok, deriveDeclarations: () => ({ entries: [] }), references: () => [],
})
const GIB2 = 2 * 1024 * 1024 * 1024
const reuse = {
  contract: {
    ...contract('probe-reuse'),
    layout: {
      namespace: 'probe-reuse',
      limits: { files: 4, fileBytes: GIB2, totalBytes: GIB2 },
      async inspect(pkg) {
        const listed = await pkg.manifest()
        if (!('ok' in listed)) return { failure: { kind: 'source-failed', failure: listed.failure } }
        const piece = listed.ok.entries.find(entry => entry.path === 'PIECE.md')
        if (piece === undefined) return { failure: { kind: 'invalid-package', reason: 'no PIECE.md' } }
        const opened = await pkg.open(piece.path, piece.digest)
        if (!('ok' in opened)) return { failure: { kind: 'source-failed', failure: opened.failure } }
        return { ok: fields(['title', text(new TextDecoder().decode(opened.ok).trim())]) }
      },
    },
  },
  display: { title: '复用库', summary: 'Pieces a tenant keeps to use again.', creation: 'A directory with PIECE.md.' },
}
const ledger = {
  contract: contract('probe-ledger'),
  display: { title: '复用库的账', summary: 'What a piece may be used for.', creation: 'An object.' },
}
export async function row(kit) {
  const { heldPoint } = await kit.use('@omne-harness/assets-cordis-contract')
  return {
    declaration: {
      row: 'ext-probe',
      provides: ['probeLibrary'],
      requires: {
        heldAssetReads: 'heldAssetReads/1',
        assetCategoryContributions: 'assetCategoryContributions/1',
        deploymentContributions: 'deploymentContributions/1',
      },
    },
    plugin: {
      name: 'ext-probe',
      inject: ['heldAssetReads', 'assetCategoryContributions', 'deploymentContributions'],
      apply(ctx) {
        const point = name => heldPoint({ name, key: 'the name of a piece', summary: 'Pieces held.' })
        ctx.assetCategoryContributions.contribute(reuse, point('probe.reuse'))
        ctx.assetCategoryContributions.contribute(ledger, point('probe.ledger'))
        const reads = ctx.heldAssetReads
        const list = async caller => {
          const listed = {}
          for (const category of ['probe-reuse', 'probe-ledger']) {
            const page = await reads.list({ ...caller, category, after: null, limit: 100 })
            listed[category] = page.kind !== 'page' ? page.kind
              : page.items.map(row => ({ name: row.capability.name, version: row.version, enabled: row.enabled }))
          }
          return listed
        }
        // A protocol of a tenant's plugin reaches the row through this port, with the principal of that call.
        const make = caller => ({
          async list() {
            return { outcome: 'done', value: await list({ principal: caller.principal, tenant: caller.tenant }) }
          },
        })
        ctx.deploymentContributions.put([{
          point: 'plugin.ports', major: 1, key: 'probe', digest: 'probe@ext-probe',
          item: { make, methods: { list: { takes: '{}', answers: 'done with what the tenant holds of the two categories' } } },
        }])
        ctx.provide('probeLibrary', {
          list,
          async open(caller, category, name, version) {
            const opened = await reads.open({ ...caller, capability: { category, name }, ...(version ? { version } : {}) })
            if (opened.kind === 'body') return { kind: 'body', version: opened.version, body: opened.body }
            if (opened.kind !== 'files') return { kind: opened.kind }
            const listed = await opened.from.manifest()
            return { kind: 'files', version: opened.version, entries: 'ok' in listed ? listed.ok.entries : listed.failure }
          },
          async stream(caller, name, path, out, note) {
            const opened = await reads.open({ ...caller, capability: { category: 'probe-reuse', name } })
            if (opened.kind !== 'files') return { kind: opened.kind }
            const listed = await opened.from.manifest()
            const entry = listed.ok.entries.find(one => one.path === path)
            const hash = createHash('sha256')
            let bytes = 0
            let parts = 0
            let largest = 0
            note('read-start')
            const file = await open(out, 'w')
            try {
              for await (const part of opened.from.stream(entry.path, entry.digest)) {
                hash.update(part)
                bytes += part.byteLength
                parts += 1
                largest = Math.max(largest, part.byteLength)
                await file.write(part)
              }
            } finally {
              await file.close()
              note('read-end')
            }
            return { kind: 'written', bytes, parts, largest, digest: 'sha256:' + hash.digest('hex'), listed: entry.digest }
          },
        })
      },
    },
  }
}
`

/** A plugin of the tenant whose protocol asks the row, through its port, what the tenant holds. */
const ASKER = JSON.stringify({
  schema: 1,
  name: 'asker',
  summary: 'Asks the probe what the tenant holds.',
  server: {
    needs: ['probe'],
    members: [
      { point: 'access.protocols', key: 'asker/v1', module: 'protocol.js', export: 'make' },
    ],
  },
})

const ASKER_PROTOCOL = `export function make() {
  return {
    contract: {
      name: 'asker',
      major: 1,
      operations: { list: { effect: 'read', limit: 'small', body: { kind: 'object', fields: {} }, result: { kind: 'text' } } },
    },
    handlers: {
      async list(_input, { ports }) {
        return { outcome: 'succeeded', body: JSON.stringify(await ports.probe.list({})) }
      },
    },
  }
}
`

type Assets = ProtocolClients['assets']
type Caller = Readonly<{ principal: unknown; tenant: string }>
type Library = Readonly<{
  list(caller: Caller): Promise<Record<string, unknown>>
  open(caller: Caller, category: string, name: string, version?: string): Promise<unknown>
  stream(
    caller: Caller,
    name: string,
    path: string,
    out: string,
    note: (phase: string) => void,
  ): Promise<Record<string, unknown>>
}>

const MIB = 1024 * 1024

/** A file of `bytes` that is not all one byte: a block of random bytes again and again. */
async function sourceFile(path: string, bytes: number): Promise<string> {
  const block = createHash('sha512').update(String(bytes)).digest()
  const part = new Uint8Array(MIB)
  for (let at = 0; at < MIB; at += block.byteLength) part.set(block.subarray(0, MIB - at), at)
  const hash = createHash('sha256')
  const file = await open(path, 'w')
  try {
    for (let at = 0; at < bytes; at += MIB) {
      const piece = part.subarray(0, Math.min(MIB, bytes - at))
      hash.update(piece)
      await file.write(piece)
    }
  } finally {
    await file.close()
  }
  return `sha256:${hash.digest('hex')}`
}

/** A directory published through assets/v1: begin, every file in parts of the size the server gives, commit. */
async function uploadFiles(
  assets: Assets,
  tenant: ReturnType<typeof tenantOf>,
  name: string,
  files: Readonly<Record<string, string>>,
  operation: string,
) {
  const sizes = await Promise.all(
    Object.entries(files).map(async ([path, from]) => {
      const file = await open(from, 'r')
      try {
        return { path, bytes: (await file.stat()).size }
      } finally {
        await file.close()
      }
    }),
  )
  const begun = await assets['begin-asset-upload']({
    tenant,
    operation,
    category: 'probe-reuse',
    name,
    manifest: sizes,
  })
  if (begun.outcome !== 'succeeded') throw new Error(`begin: ${JSON.stringify(begun)}`)
  const partBytes = begun.body.partBytes
  for (const { path, bytes } of sizes) {
    const file = await open(files[path] ?? '', 'r')
    try {
      for (let offset = 0; offset < bytes; offset += partBytes) {
        const part = new Uint8Array(Math.min(partBytes, bytes - offset))
        await file.read(part, 0, part.byteLength, offset)
        const sent = await assets['append-asset-upload']({
          tenant,
          upload: operation,
          path,
          offset,
          bytes: part,
        })
        if (sent.outcome !== 'succeeded') throw new Error(`append ${path}: ${sent.outcome}`)
      }
    } finally {
      await file.close()
    }
  }
  const committed = await assets['commit-asset-upload']({ tenant, upload: operation })
  if (committed.outcome !== 'succeeded') throw new Error(`commit: ${JSON.stringify(committed)}`)
  return committed.body
}

/** What a caller is told of the read; `settled` runs after it while the tree is still up. */
export type Phases = Readonly<{ note(phase: string): void; settled?(): Promise<void> }>

/**
 * The journey of C6 on the release tree: the external row puts its two categories, a person publishes a directory with
 * a file of `bytes` and a data body through assets/v1, and the row, given a session work principal identity issues,
 * lists both categories, opens both pieces and streams the big file to disk.
 */
export async function heldReadsJourney(
  options: Readonly<{ scratch: string; bytes: number; phases?: Phases }>,
): Promise<Record<string, unknown>> {
  const { scratch, bytes } = options
  const directory = externalRowDirectory(scratch, { 'row.mjs': PROBE })
  const report: Record<string, unknown> = {}
  const exitCode = await onReleaseTree(
    {
      script: toolCallsThenText(() => []),
      externalRows: [{ id: 'ext-probe', directory, config: {} }],
    },
    async (tree: ReleaseTree) => {
      const session = await settledSession(tree, 'hello')
      const tenantText = savedTenant(tree.home)
      const tenant = tenantOf(tenantText)
      const assets = tree.clients.assets
      const issued = sessionWorkIssuerOf(tree.env)({ tenant, session })
      if (!('ok' in issued)) throw new Error('no session work principal')
      const work: Caller = { principal: issued.ok, tenant: tenantText }
      const library = tree.scope.get('probeLibrary') as Library

      // C5: the categories are the deployment's, so every tenant lists them.
      const frankHome = (await person(tree, 'frank')).home
      const frank = savedTenant(frankHome)
      const frankAssets = createClient(
        assetsProtocol,
        protocolTransport(originOf(tree.port), savedCredentials(frankHome)),
      )
      for (const [client, who] of [
        [assets, tenant],
        [frankAssets, tenantOf(frank)],
      ] as const) {
        const listed = await client['list-categories']({ tenant: who, after: null, limit: 100 })
        if (listed.outcome !== 'succeeded') throw new Error(JSON.stringify(listed))
        const names = listed.body.items.map(item => item.category)
        expect(names).toEqual(expect.arrayContaining(['probe-reuse', 'probe-ledger']))
      }

      // A person publishes a directory with a big file, a spare one, and a data body.
      const big = join(scratch, 'reel.bin')
      const piece = join(scratch, 'PIECE.md')
      await writeFile(piece, 'A reel to use again\n')
      const source = await sourceFile(big, bytes)
      const reel = await uploadFiles(
        assets,
        tenant,
        'reel',
        { 'PIECE.md': piece, 'reel.bin': big },
        'up-reel',
      )
      await rm(big)
      const spare = await uploadFiles(assets, tenant, 'spare', { 'PIECE.md': piece }, 'up-spare')
      const made = await assets['create-asset']({
        tenant,
        operation: 'make-ledger',
        category: 'probe-ledger',
        name: 'reel',
        body: {
          kind: 'object',
          entries: [{ key: 'licence', value: { kind: 'string', value: 'cc-by' } }],
        },
      })
      if (made.outcome !== 'succeeded') throw new Error(JSON.stringify(made))

      // I-4: what the row lists is what the management view lists, row by row; disabled stays, removed goes.
      await assets['set-asset-enabled']({
        tenant,
        operation: 'disable-spare',
        holding: spare.holding,
        enabled: false,
      })
      const managed = await assets['list-assets']({
        tenant,
        category: 'probe-reuse',
        after: null,
        limit: 100,
      })
      if (managed.outcome !== 'succeeded') throw new Error(JSON.stringify(managed))
      const seen = await library.list(work)
      expect(seen['probe-reuse']).toEqual(
        managed.body.items.map(item => ({
          name: item.name,
          version: item.version,
          enabled: item.enabled,
        })),
      )
      expect(seen['probe-reuse']).toEqual([
        { name: 'reel', version: reel.version, enabled: true },
        { name: 'spare', version: spare.version, enabled: false },
      ])
      await assets['remove-asset']({ tenant, operation: 'remove-spare', holding: spare.holding })
      expect((await library.list(work))['probe-reuse']).toEqual([
        { name: 'reel', version: reel.version, enabled: true },
      ])

      // I-2: a protocol call of the person reads the same through a plugin of the tenant; another tenant is denied,
      // whether the piece is there or not.
      const asker = await uploadPlugin(assets, tenant, 'asker', {
        'plugin.json': ASKER,
        'protocol.js': ASKER_PROTOCOL,
      })
      if (asker.outcome !== 'succeeded') throw new Error(JSON.stringify(asker))
      const alice = { proof: savedLoginProof(tree.home), tenant: tenantText }
      await until(
        async () => (await post(tree, '/api/asker/v1/list', alice)).status === 200,
        'the protocol of the plugin to be mounted for its tenant',
        30_000,
      )
      const asked = await post(tree, '/api/asker/v1/list', alice)
      expect(JSON.parse(JSON.parse(asked.text).body)).toEqual({
        outcome: 'done',
        value: await library.list(work),
      })
      const elsewhere = { principal: issued.ok, tenant: frank }
      expect(await library.open(elsewhere, 'probe-reuse', 'reel')).toEqual({ kind: 'denied' })
      expect(await library.open(elsewhere, 'probe-reuse', 'nothing')).toEqual({ kind: 'denied' })
      expect(await library.list(elsewhere)).toEqual({
        'probe-reuse': 'denied',
        'probe-ledger': 'denied',
      })

      // Open by capability, and by version; data answers its body.
      expect(await library.open(work, 'probe-reuse', 'reel')).toMatchObject({
        kind: 'files',
        version: reel.version,
      })
      expect(await library.open(work, 'probe-reuse', 'reel', reel.version)).toMatchObject({
        kind: 'files',
        version: reel.version,
      })
      expect(await library.open(work, 'probe-reuse', 'reel', 'sha256:00')).toEqual({
        kind: 'absent',
      })
      expect(await library.open(work, 'probe-ledger', 'reel')).toMatchObject({
        kind: 'body',
        body: { kind: 'object', entries: [{ key: 'licence' }] },
      })

      // I-5, I-6: the big file streamed to disk as the session work principal.
      const out = join(scratch, 'reel.out')
      const written = await library.stream(work, 'reel', 'reel.bin', out, phase =>
        options.phases?.note(phase),
      )
      expect(written).toMatchObject({ kind: 'written', bytes, digest: source, listed: source })
      expect(written['largest']).toBeLessThanOrEqual(4 * MIB)
      await options.phases?.settled?.()
      Object.assign(report, { out, source, version: reel.version, written })
    },
  )
  expect(exitCode).toBe(0)
  return report
}
