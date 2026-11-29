// @module-tag slow
// C18: a plugin's code keeps data and bytes through the port storage; another plugin reads none of it; a restart keeps it.
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ContentBlock } from '@omne-harness/content-block'
import { pluginProtocol } from '@omne-harness/plugin-protocol'
import { createClient } from '@omne-harness/sdk/core'
import {
  toolEntrySourcesKey,
  type ToolEntrySourcesService,
} from '@omne-harness/tool-cordis-contract/cordis'
import { expect, it } from 'vitest'
import { entrySourceScope } from '../../../src/entry/tool-entry-sources.ts'
import { savedTenant } from '../../r9/support.ts'
import { points, write } from '../../self-extension/support.ts'
import { cliOk, extensions, planner, plannedModel } from '../../support/planned-model.ts'
import {
  originOf,
  protocolTransport,
  savedCredentials,
  tenantOf,
} from '../../support/protocol-clients.ts'
import { onReleaseTreeRuns, pollUntil, type ReleaseTree } from '../../support/release-tree.ts'

const manifest = (name: string) => ({
  schema: 1,
  name,
  summary: 'Keeps things.',
  server: {
    needs: ['storage'],
    members: [
      { point: 'tool.entry-sources', key: `${name}__`, module: 'tools.js', export: 'tools' },
    ],
  },
})

const TOOLS = `export function tools() {
  return {
    tools: {
      do: {
        summary: 'Makes storage calls in order and answers each.',
        params: { type: 'object', properties: { calls: { type: 'array' } }, required: ['calls'] },
        effect: 'write',
        run: async (input, { ports }) => {
          const answers = []
          for (const [method, given] of input.calls) answers.push(await ports.storage[method](given))
          return answers
        },
      },
    },
  }
}
`

type Ask = (...steps: Parameters<ReturnType<typeof planner>>[1][]) => Promise<string>

let at: readonly string[] = []
/** A session in the project; the project is registered once, by the first run. */
async function session(tree: ReleaseTree, project: string): Promise<Ask> {
  if (at.length === 0) {
    const { workspace, instance } = (await cliOk(tree, ['workspace', 'register', project])).body
    at = ['--workspace', String(workspace), '--instance', String(instance)]
  }
  const created = await cliOk(tree, ['create-session', '--definition', 'coding', ...at])
  const send = planner(tree)
  return (...steps) => send(String(created.body['session']), ...steps)
}

async function inService(tree: ReleaseTree, prefixes: readonly string[]) {
  const sources = tree.scope.get(toolEntrySourcesKey) as ToolEntrySourcesService<
    unknown,
    ContentBlock
  >
  const scope = entrySourceScope({ principal: null, tenant: tree.registrar().tenant })
  await pollUntil(
    `the tools of ${prefixes.join(', ')} to be in service`,
    () => Promise.resolve(sources.sources(scope).map(source => source.prefix)),
    now => prefixes.every(prefix => now.includes(prefix)),
  )
}

const call = (name: string, calls: readonly (readonly [string, unknown])[]) => ({
  tool: 'Tools',
  arguments: {
    command: 'execute',
    params: { name: `${name}__do`, command: 'run', arguments: { calls } },
  },
})

/** Asks once, then reads on while Tools answers pending; the answers the tool gave, as the JSON after its name. */
async function answers(ask: Ask, name: string, calls: readonly (readonly [string, unknown])[]) {
  let said = await ask([call(name, calls)])
  for (let reads = 0; reads < 20; reads += 1) {
    let next: unknown
    try {
      const read = JSON.parse(said) as { state?: string; next?: unknown }
      next = read.state === 'pending' ? read.next : undefined
    } catch {
      next = undefined
    }
    if (next === undefined) break
    said = await ask([{ tool: 'Tools', arguments: next as Record<string, unknown> }])
  }
  const text = said.slice(said.indexOf(`done ${name}__do`))
  return JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1)) as unknown
}

it(
  'a plugin keeps a value and bytes, reads them back, another plugin reads nothing under the same key; after a restart they are there, show and describe-data tell how much, and clear-data deletes them',
  { tags: ['slow'], timeout: 420_000 },
  async () => {
    const project = realpathSync(mkdtempSync(join(tmpdir(), 'plugin-storage-')))
    const publish = (name: string) => [
      [
        write(`work/${name}/plugin.json`, JSON.stringify(manifest(name))),
        write(`work/${name}/tools.js`, TOOLS),
      ],
      [extensions('publish', { id: `op-${name}`, category: 'plugin', name, dir: `work/${name}` })],
    ]
    const exits = await onReleaseTreeRuns(
      { script: plannedModel, permission: 'bypass-permissions' },
      [
        async tree => {
          const ask = await session(tree, project)
          expect(await ask([points('show', { name: 'plugin.ports' })])).toContain('storage')
          expect(await ask(...publish('keeper'), ...publish('other'))).toContain(
            'done OmneExtensions publish',
          )
          await inService(tree, ['keeper__', 'other__'])
          const kept = await answers(ask, 'keeper', [
            ['put', { key: 'k', value: { n: 1 } }],
            ['write', { key: 'b', data: 'AQID' }],
            ['write', { key: 'b', data: 'BA==', append: true }],
            ['get', { key: 'k' }],
            ['read', { key: 'b' }],
            ['get', { key: 'b' }],
            ['get', { key: '' }],
          ])
          expect(kept).toEqual([
            { outcome: 'done', value: {} },
            { outcome: 'done', value: { bytes: 3 } },
            { outcome: 'done', value: { bytes: 4 } },
            { outcome: 'done', value: { found: true, value: { n: 1 } } },
            { outcome: 'done', value: { found: true, data: 'AQIDBA==', next: null, bytes: 4 } },
            { outcome: 'refused', reason: 'is-bytes: the key holds bytes; read them with read' },
            { outcome: 'refused', reason: 'invalid: key is a text that is not empty' },
          ])
          const theirs = await answers(ask, 'other', [['get', { key: 'k' }]])
          expect(theirs).toEqual([{ outcome: 'done', value: { found: false } }])
        },
        async tree => {
          const ask = await session(tree, project)
          await inService(tree, ['keeper__'])
          const after = await answers(ask, 'keeper', [
            ['get', { key: 'k' }],
            ['list', {}],
          ])
          expect(after).toEqual([
            { outcome: 'done', value: { found: true, value: { n: 1 } } },
            {
              outcome: 'done',
              value: {
                entries: [
                  { key: 'b', kind: 'bytes', bytes: 4, updated: expect.any(Number) },
                  { key: 'k', kind: 'data', bytes: 7, updated: expect.any(Number) },
                ],
                next: null,
              },
            },
          ])
          const client = createClient(
            pluginProtocol,
            protocolTransport(originOf(tree.port), savedCredentials(tree.home)),
          )
          const tenant = tenantOf(savedTenant(tree.home))
          expect(await client['describe-data']({ tenant, name: 'keeper' })).toEqual({
            outcome: 'succeeded',
            body: { entries: 2, bytes: 11, updated: expect.any(Number) },
          })
          const shown = await ask([extensions('show', { category: 'plugin', name: 'keeper' })])
          expect(shown).toContain('data: 2 keys, 11 bytes, last written')
          const cleared = await ask([
            extensions('clear-data', { category: 'plugin', name: 'keeper' }),
          ])
          expect(cleared).toContain('cleared: 2 keys that keeper kept in this tenant are gone')
          expect(await client['describe-data']({ tenant, name: 'keeper' })).toEqual({
            outcome: 'succeeded',
            body: { entries: 0, bytes: 0, updated: null },
          })
          expect(await client['clear-data']({ tenant, name: 'keeper' })).toEqual({
            outcome: 'succeeded',
            body: { deleted: 0 },
          })
          expect(await answers(ask, 'keeper', [['get', { key: 'k' }]])).toEqual([
            { outcome: 'done', value: { found: false } },
          ])
        },
      ],
    )
    expect(exits).toEqual([0, 0])
  },
)
