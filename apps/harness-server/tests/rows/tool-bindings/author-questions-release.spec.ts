// @module-tag slow
// An author outside asks what the tools of the agents answer, and gets the same bytes (card 2895: C1, C2, C3, C4, C12).
import { dirname, join } from 'node:path'
import { CATALOG, deployment, list, type Contract } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { readJsonText, type JsonValue } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/legal-identity'
import { pluginProtocol } from '@omne-harness/plugin-protocol'
import { createClient } from '@omne-harness/sdk/core'
import { describe, expect, it } from 'vitest'
import { runOmne, savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import {
  originOf,
  protocolTransport,
  savedClients,
  savedCredentials,
  tenantOf,
} from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsThenText,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'

type Points = 'help' | 'tree' | 'find' | 'show' | 'changes'
type Extensions = 'help' | 'categories' | 'list' | 'show' | 'impact' | 'result'
type Question =
  | readonly ['OmneExtensionPoints', Points, Readonly<Record<string, unknown>>]
  | readonly ['OmneExtensions', Extensions, Readonly<Record<string, unknown>>]

const QUESTIONS: readonly Question[] = [
  ['OmneExtensionPoints', 'help', {}],
  ['OmneExtensionPoints', 'help', { name: 'show' }],
  ['OmneExtensionPoints', 'tree', { side: 'server' }],
  ['OmneExtensionPoints', 'find', { query: 'a tool the agent can call' }],
  ['OmneExtensionPoints', 'show', { name: 'tool.entry-sources' }],
  ['OmneExtensionPoints', 'show', { name: 'plugin.ports' }],
  ['OmneExtensionPoints', 'show', { name: 'plugin.ports/storage' }],
  ['OmneExtensionPoints', 'show', { name: 'assets/v1' }],
  ['OmneExtensionPoints', 'show', { name: 'tool.tools' }],
  ['OmneExtensionPoints', 'show', { name: 'tool.toolz' }],
  ['OmneExtensionPoints', 'show', { nmae: 'tool.tools' }],
  ['OmneExtensionPoints', 'changes', {}],
  ['OmneExtensions', 'help', {}],
  ['OmneExtensions', 'help', { name: 'publish', category: 'skill' }],
  ['OmneExtensions', 'categories', {}],
  ['OmneExtensions', 'list', { category: 'plugin' }],
  ['OmneExtensions', 'list', { available: true }],
  ['OmneExtensions', 'show', { category: 'plugin', name: 'notes' }],
  ['OmneExtensions', 'show', { category: 'plugin', name: 'nothing' }],
  ['OmneExtensions', 'result', { id: 'never' }],
]

const LIMITS = {
  maxBytes: 65_536,
  maxDepth: 16,
  maxItems: 256,
  maxMembers: 64,
  maxStringLength: 4096,
  maxNumberLength: 32,
}
function treeOf(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), LIMITS)
  if (read.kind !== 'ok') throw new Error('not JSON')
  return read.value
}

function outsideOf(port: number, home: string) {
  const plugins = createClient(
    pluginProtocol,
    protocolTransport(originOf(port), savedCredentials(home)),
  )
  const { assets } = savedClients(port, home)
  const tenant = tenantOf(savedTenant(home))
  const points = (command: Points, params: unknown) =>
    plugins['ask-points']({ tenant, command, params: treeOf(params) })
  const extensions = (command: Extensions, params: unknown, upload?: string) =>
    assets['ask-extensions']({
      tenant,
      command,
      params: treeOf(params),
      ...(upload !== undefined && { upload }),
    })
  const wordsOf = (answer: Awaited<ReturnType<typeof points | typeof extensions>>): string => {
    if (answer.outcome !== 'succeeded' && answer.outcome !== 'invalid')
      throw new Error(JSON.stringify(answer))
    return answer.body.text
  }
  return { tenant, assets, points, extensions, wordsOf }
}

const NOTES = {
  'plugin.json': JSON.stringify({
    schema: 1,
    name: 'notes',
    summary: 'Keeps notes others may add to.',
    server: {
      members: [
        {
          point: 'dynamis.points',
          key: 'notes.shelves',
          data: {
            name: 'notes.shelves',
            title: '笔记架',
            tree: 'server',
            arity: 'keyed-one',
            keyFrom: null,
            key: 'the name of a shelf',
            keyShape: {
              kind: 'pattern',
              pattern: '^[a-z][a-z0-9-]*$',
              says: 'lower-case letters, digits and -',
            },
            gives: 'nothing: it is read as data',
            item: {
              kind: 'data',
              fields: { label: 'string' },
              shape: {
                kind: 'object',
                fields: { label: { shape: { kind: 'text' }, says: 'the name a person sees' } },
              },
            },
            trial: 'Publish it, then ask for the shelves: yours is among them.',
            example: '{ "point": "notes.shelves", "key": "work", "data": { "label": "Work" } }',
            resolve: 'conflict',
            binding: 'run',
            onError: 'the shelf is left out',
            version: 1,
            revision: 1,
            keys: 'private',
            conformance: null,
            summary: 'The shelves notes stand on.',
          },
        },
      ],
    },
  }),
}

async function anotherHome(tree: ReleaseTree, name: string): Promise<string> {
  const base = dirname(tree.home)
  const home = join(base, name)
  for (const command of ['register', 'login']) {
    const done = await runOmne({
      args: [command, '--login-identifier', name],
      home,
      server: originOf(tree.port),
      cwd: base,
      credential: `${name}-pw-3b7e90d1`,
    })
    expect(done.status, done.stderr).toBe(0)
  }
  return home
}

const encoder = new TextEncoder()

/** Sends a directory and leaves it uncommitted, as an author does before asking what it would change. */
async function stage(
  assets: ReturnType<typeof outsideOf>['assets'],
  tenant: TenantId,
  name: string,
  files: Readonly<Record<string, string>>,
  operation: string,
): Promise<string> {
  const manifest = Object.entries(files).map(([path, text]) => ({
    path,
    bytes: encoder.encode(text).length,
  }))
  const begun = await assets['begin-asset-upload']({
    tenant,
    operation,
    category: 'plugin',
    name,
    manifest,
  })
  expect(begun.outcome).toBe('succeeded')
  for (const [path, text] of Object.entries(files)) {
    const bytes = encoder.encode(text)
    const sent = await assets['append-asset-upload']({
      tenant,
      upload: operation,
      path,
      offset: 0,
      bytes,
    })
    expect(sent.outcome).toBe('succeeded')
  }
  return operation
}

const shelf = (data: unknown) => ({
  'plugin.json': JSON.stringify({
    schema: 1,
    name: 'my-shelf',
    summary: 'Adds one shelf.',
    server: { members: [{ point: 'notes.shelves', key: 'work', data }] },
  }),
})

describe('what an author outside asks, on the release tree', () => {
  it(
    'the answers are byte for byte those of the tools; every open point is shown; a point that came later is known at once, to its tenant alone; an impact names the wrong field',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const script = toolCallsThenText(() =>
        QUESTIONS.map(([tool, command, params], index) => ({
          id: `call_${String(index)}`,
          tool,
          arguments: JSON.stringify({ command, params }),
        })),
      )
      const exitCode = await onReleaseTree({ script }, async tree => {
        const mine = outsideOf(tree.port, tree.home)
        const { tenant, assets, points, extensions, wordsOf } = mine
        const made = await uploadPlugin(assets, tenant, 'notes', NOTES)
        expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
        const held = await pollUntil(
          'the plugin to be loaded or refused',
          async () => wordsOf(await extensions('show', { category: 'plugin', name: 'notes' })),
          text => !text.includes('[waiting]') && !text.includes('[not known]'),
        )
        expect(held).toContain('[in effect]')

        const session = await tree.startSession('ask them all')
        const entries = await pollUntil(
          'the Run to end',
          () => historyOf(tree, session),
          value => value.some(entry => entry.kind === 'run.terminal'),
        )
        // To a call that failed the loop adds lines of its own for the model; the words of the tool are the first line.
        const inside = toolResults(entries).map(text =>
          text.startsWith('done ') ? text : (text.split('\n')[0] ?? ''),
        )
        expect(inside).toHaveLength(QUESTIONS.length)
        const outside: string[] = []
        for (const question of QUESTIONS)
          outside.push(
            wordsOf(
              question[0] === 'OmneExtensionPoints'
                ? await points(question[1], question[2])
                : await extensions(question[1], question[2]),
            ),
          )
        expect(outside.toSorted()).toEqual(inside.toSorted())

        const registry = (tree.scope.get(dynamisKey) as DynamisService).registry()
        const catalog = list<Contract>(registry, CATALOG, null, deployment)
        if (catalog.kind !== 'read') throw new Error('the catalog cannot be read')
        const shown = await Promise.all(
          catalog.items.map(async ({ entry }) => ({
            name: entry.key,
            isOpen: entry.item.scopes === undefined || entry.item.scopes === 'all',
            answer: await points('show', { name: entry.key }),
          })),
        )
        expect(shown.length).toBeGreaterThan(50)
        for (const { name, isOpen, answer } of shown) {
          expect(answer.outcome, name).toBe('succeeded')
          expect(wordsOf(answer), name).toMatch(
            isOpen ? /a member, to copy:|plugins: closed\. \S/u : /plugins: closed\. \S/u,
          )
        }

        const other = outsideOf(tree.port, await anotherHome(tree, 'frank'))
        const unseen = other.wordsOf(await other.points('show', { name: 'notes.shelves' }))
        const never = other.wordsOf(await other.points('show', { name: 'notes.shelvez' }))
        expect(unseen).toBe(never.replaceAll('notes.shelvez', 'notes.shelves'))

        const ask = (upload: string) =>
          extensions('impact', { category: 'plugin', dir: 'my-shelf' }, upload)
        const wrong = await stage(assets, tenant, 'my-shelf', shelf({ lable: 'Work' }), 'shelf-1')
        const refused = wordsOf(await ask(wrong))
        expect(refused).toMatch(/^\s*!/mu)
        expect(refused).toContain('label: nothing; this place takes text')
        const right = await stage(assets, tenant, 'my-shelf', shelf({ label: 'Work' }), 'shelf-2')
        const accepted = wordsOf(await ask(right))
        expect(accepted).not.toMatch(/^\s*!/mu)
        const done = await assets['commit-asset-upload']({ tenant, upload: right })
        expect(done.outcome, JSON.stringify(done)).toBe('succeeded')
        await pollUntil(
          'the shelf to be in effect',
          async () => wordsOf(await extensions('show', { category: 'plugin', name: 'my-shelf' })),
          text => text.includes('[in effect]'),
        )
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'the files of an exemplar and of every skill about extending are read whole, and each category is tried under a category there is',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCode = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
        const { tenant, assets, points, extensions, wordsOf } = outsideOf(tree.port, tree.home)
        const filesOf = async (category: string, name: string) => {
          const listed = await assets['read-package']({ tenant, category, name })
          if (listed.outcome !== 'succeeded' || listed.body.kind !== 'files')
            throw new Error(`${name}: ${JSON.stringify(listed)}`)
          const files = new Map<string, number>()
          for (const { path, bytes } of listed.body.entries) {
            let offset: number | null = 0
            let size = 0
            while (offset !== null) {
              const part = await assets['read-package']({ tenant, category, name, path, offset })
              if (part.outcome !== 'succeeded' || part.body.kind !== 'part')
                throw new Error(`${name}/${path}: ${JSON.stringify(part)}`)
              size += part.body.part.byteLength
              offset = part.body.next
            }
            expect(size, path).toBe(bytes)
            files.set(path, size)
          }
          return files
        }
        for (const [name, extra] of [
          ['extending-the-app', 'examples/notes-page/plugin.json'],
          ['connect-service', 'plugins/google-workspace/plugin.json'],
          ['skill-authoring', 'references/format.md'],
          ['widget-authoring', 'examples/pomodoro/pomodoro.js'],
          ['skin-authoring', 'SKILL.md'],
          ['connect-source', 'SKILL.md'],
        ] as const) {
          const files = await filesOf('skill', name)
          expect([...files.keys()], name).toContain('SKILL.md')
          expect([...files.keys()], name).toContain(extra)
        }
        expect([...(await filesOf('plugin', 'notes-board')).keys()]).toContain('plugin.json')

        const categories = wordsOf(await extensions('categories', {}))
          .split('\n')
          .slice(1)
          .map(line => line.split(' ')[0] ?? '')
        for (const point of [
          'agent.definitions',
          'media.converters',
          'web.search-configurations',
        ]) {
          const text = wordsOf(await points('show', { name: point }))
          const category = /category (\S+?)\.?$/mu.exec(text)?.[1]
          expect(categories, `${point}: ${category ?? 'names none'}`).toContain(category)
          expect(text).toContain('OmneExtensions show with its category and its name')
        }
      })
      expect(exitCode).toBe(0)
    },
  )
})
