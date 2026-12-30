// @module-tag slow
// A login a person gave to a coding agent extends this omne and does nothing else (card 2895: C5).
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { revisionOf, type ProtocolContract } from '@omne-harness/public-contract'
import { expect, it } from 'vitest'
import manifest from '../../../package.json' with { type: 'json' }
import { runOmne, savedLoginProof, savedTenant } from '../../r9/support.ts'
import { originOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, toolCallsThenText } from '../../support/release-tree.ts'

const DELEGABLE = [
  'assets/append-asset-upload',
  'assets/ask-extensions',
  'assets/begin-asset-upload',
  'assets/check-asset',
  'assets/commit-asset-upload',
  'assets/create-asset',
  'assets/describe-asset',
  'assets/describe-asset-portrait',
  'assets/describe-category',
  'assets/discard-asset-upload',
  'assets/list-assets',
  'assets/list-categories',
  'assets/query-asset-operation',
  'assets/read-asset-version',
  'assets/read-package',
  'assets/set-asset-enabled',
  'plugin/ask-points',
  'plugin/install-stock',
  'plugin/list-stock',
]

const isProtocol = (value: unknown): value is ProtocolContract =>
  typeof value === 'object' && value !== null && 'operations' in value && 'observations' in value

/** Every protocol this application depends on, from the packages that own them. */
async function protocols(): Promise<ProtocolContract[]> {
  const from = new URL('../../../node_modules/', import.meta.url)
  const names = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })
  const packages = names.filter(name => name.endsWith('-protocol'))
  const loaded = await Promise.all(
    packages.map(
      async name => (await import(new URL(`${name}/dist/index.js`, from).href)) as object,
    ),
  )
  return [...new Set(loaded.flatMap(module => Object.values(module)).filter(isProtocol))]
}

it(
  'it calls the operations of authoring and no other, publishes as the person through it, and ends when the person ends it',
  { tags: ['slow'], timeout: 180_000 },
  async () => {
    const every = await protocols()
    expect(every.length).toBeGreaterThan(20)
    const operations = every.flatMap(({ name: protocol, major, operations }) =>
      Object.entries(operations).map(([name, operation]) => ({
        protocol,
        major,
        name,
        ...operation,
      })),
    )
    const revisions = new Map(every.map(each => [each.name, revisionOf(each)]))
    const may = operations.filter(operation => operation.delegable === true)
    expect(may.map(({ protocol, name }) => `${protocol}/${name}`).sort()).toEqual(DELEGABLE)

    const exitCode = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
      const cwd = dirname(tree.home)
      const given = join(cwd, 'given')
      const server = originOf(tree.port)
      const omne = (home: string, ...args: readonly string[]) =>
        runOmne({ args, home, server, cwd })
      const made = await omne(tree.home, 'delegate-login', '--name', 'Codex', '--into', given)
      expect(made.status, made.stderr).toBe(0)
      const proof = savedLoginProof(given)
      expect(made.stdout).not.toContain(proof)

      const status = async (
        path: Readonly<{ protocol: string; major: number; name: string }>,
        bearer: string,
      ) => {
        const answer = await fetch(`${server}/api/${path.protocol}/v${path.major}/${path.name}`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${bearer}`,
            'omne-acting-tenant': savedTenant(given),
            'omne-message-id': randomUUID(),
            'omne-contract-revision': String(revisions.get(path.protocol)),
            'content-type': 'application/json',
          },
          body: '{}',
        })
        await answer.arrayBuffer()
        return answer.status
      }
      const refused = operations.filter(
        ({ identity, delegable }) => identity !== 'none' && delegable !== true,
      )
      const observed = every.flatMap(({ name: protocol, major, observations }) =>
        Object.entries(observations)
          .filter(([, observation]) => observation.identity !== 'none')
          .map(([name]) => ({ protocol, major, name })),
      )
      const passed: string[] = []
      let served = 0
      for (const path of [...refused, ...observed]) {
        const got = await status(path, proof)
        if (got === 404) continue
        served += 1
        if (got !== 403) passed.push(`${path.protocol}/${path.name}: ${got}`)
      }
      expect(passed).toEqual([])
      expect(served).toBeGreaterThan(200)
      for (const path of may) expect(await status(path, proof), path.name).not.toBe(403)
      const [label = '', , random = ''] = proof.split('.')
      const renamed = [label, Buffer.from('me').toString('base64url'), random].join('.')
      expect(await status({ protocol: 'plugin', major: 1, name: 'list-stock' }, renamed)).toBe(403)

      const dir = join(cwd, 'their-notes')
      const out = await omne(given, 'ext', 'export', 'plugin:notes-board', '--dir', dir)
      expect(out.status, out.stderr).toBe(0)
      const file = join(dir, 'plugin.json')
      writeFileSync(file, readFileSync(file, 'utf8').replaceAll('notes-board', 'their-notes'))
      const put = await omne(given, 'ext', 'publish', 'plugin:their-notes', '--dir', dir)
      expect(put.status, `${put.stdout}${put.stderr}`).toBe(0)
      const shown = await omne(tree.home, 'ext', 'show', 'plugin:their-notes')
      expect(shown.stdout).toContain('published by a person through Codex')

      const denied = await omne(given, 'ext', 'clear-data', 'plugin:their-notes', '--yes')
      expect(denied.status).not.toBe(0)
      const loginId = (made.result as { body: { loginId: string } }).body.loginId
      const ended = await omne(tree.home, 'revoke-login', '--target-login', loginId)
      expect(ended.status, ended.stderr).toBe(0)
      expect((await omne(given, 'ext', 'tree')).status).not.toBe(0)
      expect((await omne(tree.home, 'ext', 'tree')).status).toBe(0)
    })
    expect(exitCode).toBe(0)
  },
)
