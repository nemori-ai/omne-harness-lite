// @module-tag slow
// Slow: a whole release tree. A trusted tool of an external row, called through Tools execute, reads held assets as the
// principal of its call before and after Tools has answered the model pending; both answer alike (host card #2407).
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { externalRowDirectory } from '../../support/external-row.ts'
import { cliOk, plan, plannedModel, tools } from '../../support/planned-model.ts'
import { uploadAsset, uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { history, onReleaseTree, pollUntil, toolResults } from '../../support/release-tree.ts'

const TOOL_URL = new URL('../../../../../packages/tool/tool/dist/index.js', import.meta.url).href

/**
 * An external row that contributes three categories (a directory with PIECE.md, a directory with only ledger.json as
 * the plugin's ledgers are, and a data body) and a trusted tool source `bg__` whose one tool reads all three through
 * heldAssetReads/1 as the principal of its call, then again once the test has seen Tools answer the model.
 */
const ROW = `const text = value => ({ kind: 'string', value })
const objectSchema = { kind: 'object', entries: [{ key: 'type', value: text('object') }] }
const fields = (...pairs) => ({ kind: 'object', entries: pairs.map(([key, value]) => ({ key, value })) })
const ok = () => ({ ok: true })
const contract = category => ({
  category, schema: objectSchema, judge: ok, deriveDeclarations: () => ({ entries: [] }), references: () => [],
})
const MIB = 1024 * 1024
const directory = (category, file, files) => ({
  brings: 'data',
  contract: {
    ...contract(category),
    layout: {
      namespace: category,
      limits: { files, fileBytes: MIB, totalBytes: MIB },
      async inspect(pkg) {
        const listed = await pkg.manifest()
        if (!('ok' in listed)) return { failure: { kind: 'source-failed', failure: listed.failure } }
        const entry = listed.ok.entries.find(one => one.path === file)
        if (entry === undefined) return { failure: { kind: 'invalid-package', reason: 'no ' + file } }
        const opened = await pkg.open(entry.path, entry.digest)
        if (!('ok' in opened)) return { failure: { kind: 'source-failed', failure: opened.failure } }
        return { ok: fields(['file', text(file)]) }
      },
    },
  },
  display: { title: category, summary: 'A probe category.', creation: 'A directory with ' + file + '.' },
})
const CATEGORIES = [
  [directory('bg-reuse', 'PIECE.md', 4), 'bg.reuse'],
  [directory('bg-ledger', 'ledger.json', 1), 'bg.ledger'],
  [{ brings: 'data', contract: contract('bg-data'), display: { title: 'bg-data', summary: 'A probe body.', creation: 'An object.' } }, 'bg.data'],
]
const NAMES = CATEGORIES.map(([one]) => one.contract.category)
export async function row(kit) {
  const { heldPoint } = await kit.use('@omne-harness/assets-cordis-contract')
  const { tenantCodec } = await kit.use('@omne-harness/legal-identity')
  const { describedAdoption, judgeToolSourceListing, TOOL_ENTRY_SOURCES_POINT } = await kit.use('@omne-harness/tool-contract/provider')
  const { judgeContentBlock } = await kit.use('@omne-harness/content-block')
  const { readJsonText } = await kit.use('@omne-harness/json-text')
  const { createToolMessageResultCodec } = await import(${JSON.stringify(TOOL_URL)})
  const adoption = (name, facts = {}) => describedAdoption({ owner: 'bg-probe', name, revision: '1', ...facts })
  const json = value => {
    const read = readJsonText(JSON.stringify(value), { maxBytes: 65536, maxDepth: 64, maxItems: 4096, maxMembers: 4096, maxStringLength: 65536, maxNumberLength: 64 })
    if (read.kind !== 'ok') throw Error('json')
    return read.value
  }
  const vocabulary = adoption('json-schema', { revision: '2020-12', dialect: 'https://json-schema.org/draft/2020-12/schema' })
  const gate = { id: 'invoke', title: '调用', default: 'ask' }
  const commands = [{
    name: 'probe', summary: 'Reads three held categories now and after a wait.',
    parameters: { kind: 'declared', value: { schema: json({ type: 'object' }), vocabulary, descriptions: [] } },
    returns: {
      kind: 'structured',
      value: { kind: 'tool-result', contract: createToolMessageResultCodec(1).adoption },
      body: { kind: 'text', codec: adoption('utf8-text-body', { encoding: 'UTF-8' }) },
      offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
      program: { kind: 'none' },
    },
    release: { gate: 'invoke' },
  }]
  const definition = {
    kind: 'commands', name: 'bg__probe', description: 'Probe of held reads.', encoding: 'wrapped', commands,
    requiredCapabilities: [], backgroundAllowed: false,
    adoption: adoption('bg__probe', { commands: JSON.stringify(commands) }),
    declarations: {
      adoption: adoption('declarations'), environment: null, attachments: [],
      inputModalities: ['text'], outputModalities: ['text'], settings: null,
    },
    gates: [gate],
  }
  const entry = { capability: { category: 'plugin', name: 'bg-probe' }, definition, executor: adoption('probe'), availability: { kind: 'available' } }
  const listing = { entries: [entry], withheld: [] }
  const judged = judgeToolSourceListing('bg__', listing)
  if ('failure' in judged) throw Error(JSON.stringify(judged.failure))
  const render = value => {
    const block = judgeContentBlock({ kind: 'text', id: 'bg.result', visibility: { toHuman: true, toModel: true }, text: JSON.stringify(value) })
    if (!block.ok) throw Error('block')
    return { content: [block.ok], data: { kind: 'none' }, original: { kind: 'none' }, attachments: [] }
  }
  return {
    declaration: {
      row: 'ext-bg',
      provides: ['bgProbe'],
      requires: {
        heldAssetReads: 'heldAssetReads/1',
        assetCategoryContributions: 'assetCategoryContributions/1',
        deploymentContributions: 'deploymentContributions/1',
      },
    },
    plugin: {
      name: 'ext-bg',
      inject: ['heldAssetReads', 'assetCategoryContributions', 'deploymentContributions'],
      apply(ctx) {
        for (const [contribution, point] of CATEGORIES)
          ctx.assetCategoryContributions.contribute(contribution, heldPoint({ name: point, key: 'the name of a piece', summary: 'Pieces held.' }))
        const record = { before: [], after: [], aborted: null, done: false }
        let release = () => {}
        const answered = new Promise(resolve => { release = resolve })
        const reads = ctx.heldAssetReads
        const readAll = async access => {
          const seen = []
          for (const category of NAMES) {
            const page = await reads.list({ ...access, category, after: null, limit: 100 })
            const answer = await reads.open({ ...access, capability: { category, name: 'item' } })
            seen.push(category + ' list=' + page.kind + ' open=' + answer.kind)
          }
          return seen
        }
        const source = {
          prefix: 'bg__',
          list: async () => ({ ok: listing }),
          select: (_access, name) => (name === 'bg__probe' ? entry : undefined),
          async execute(call) {
            const access = { principal: call.principal, tenant: tenantCodec.encode(call.tenant).value }
            record.before = await readAll(access)
            await answered
            record.after = await readAll(access)
            record.aborted = call.signal.aborted
            record.done = true
            return render({ ok: true })
          },
        }
        ctx.deploymentContributions.put([{
          point: TOOL_ENTRY_SOURCES_POINT, major: 1, key: 'bg__', digest: 'bg@ext-bg', lock: true, item: source,
        }])
        ctx.provide('bgProbe', { record: () => record, answered: () => release() })
      },
    },
  }
}
`

const PLUGIN = JSON.stringify({
  schema: 1,
  name: 'bg-probe',
  summary: 'Gates only.',
  server: {
    members: [
      {
        point: 'governance.permission-declarations',
        key: 'plugin/bg-probe',
        data: { asset: { category: 'plugin', name: 'bg-probe' }, gates: [{ id: 'invoke' }] },
      },
    ],
  },
})

type Probe = Readonly<{
  record(): { before: string[]; after: string[]; aborted: boolean | null; done: boolean }
  answered(): void
}>

const ALL_READ = [
  'bg-reuse list=page open=files',
  'bg-ledger list=page open=files',
  'bg-data list=page open=body',
]

describe('a trusted tool of an external row reads held assets after Tools answered pending', () => {
  it(
    'reads every category as the principal of its call before and after the pending answer, alike',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'held-bg-')))
      try {
        const directory = externalRowDirectory(scratch, { 'row.mjs': ROW })
        const exitCode = await onReleaseTree(
          {
            script: plannedModel,
            permission: 'bypass-permissions',
            externalRows: [{ id: 'ext-bg', directory, config: {} }],
          },
          async tree => {
            const tenantText = savedTenant(tree.home)
            const tenant = tenantOf(tenantText)
            const assets = tree.clients.assets
            const piece = await uploadAsset(assets, tenant, 'bg-reuse', 'item', {
              'PIECE.md': 'a piece\n',
            })
            const ledger = await uploadAsset(assets, tenant, 'bg-ledger', 'item', {
              'ledger.json': JSON.stringify({ item: 'item', rights: [] }),
            })
            const data = await assets['create-asset']({
              tenant,
              operation: 'make-bg-data',
              category: 'bg-data',
              name: 'item',
              body: {
                kind: 'object',
                entries: [{ key: 'licence', value: { kind: 'string', value: 'cc-by' } }],
              },
            })
            expect([piece.outcome, ledger.outcome, data.outcome]).toEqual([
              'succeeded',
              'succeeded',
              'succeeded',
            ])
            const gates = await uploadPlugin(assets, tenant, 'bg-probe', { 'plugin.json': PLUGIN })
            expect(gates.outcome).toBe('succeeded')
            await pollUntil(
              'the plugin gates listed',
              async () => {
                const listed = await assets['list-settings']({
                  tenant,
                  scope: { kind: 'asset', asset: { category: 'plugin', name: 'bg-probe' } },
                  after: null,
                  limit: 50,
                })
                return listed.outcome === 'succeeded' ? listed.body.items.length : 0
              },
              count => count > 0,
            )
            const project = realpathSync(mkdtempSync(join(scratch, 'project-')))
            const { workspace, instance } = (await cliOk(tree, ['workspace', 'register', project]))
              .body
            const at = ['--workspace', String(workspace), '--instance', String(instance)]
            const created = await cliOk(tree, ['create-session', '--definition', 'coding', ...at])
            const session = String(created.body['session'])
            const probe = tree.scope.get('bgProbe') as Probe
            const call = tools('execute', { name: 'bg__probe', command: 'probe', arguments: {} })
            await cliOk(tree, ['send-input', '--session', session, '--text', plan([call])])
            // The model has the Tools answer while the call still waits: it was answered pending.
            const answered = toolResults(
              await pollUntil(
                'the Tools answer',
                () => history(tree.port, tree.home, session),
                entries => toolResults(entries).length > 0,
              ),
            )
            expect(answered).toEqual([expect.stringContaining('"state":"pending"')])
            expect(probe.record().done).toBe(false)
            probe.answered()
            // The test stays on the tree until the call has read again: a tree left early stops the reads it serves.
            await pollUntil(
              'the call to read again',
              () => probe.record(),
              record => record.done,
            )
            expect(probe.record()).toEqual({
              before: ALL_READ,
              after: ALL_READ,
              aborted: false,
              done: true,
            })
          },
        )
        expect(exitCode).toBe(0)
      } finally {
        rmSync(scratch, { recursive: true, force: true })
      }
    },
  )
})
