import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildOf, IDENTITY_FILE, protocolsIn, writeIdentity } from '../src/identity.ts'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** An app with one built file, a protocol contract it depends on, and one it reaches through a helper. */
function app(): Readonly<{ root: string; dist: string }> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'identity-app-')))
  made.push(root)
  const write = (path: string, text: string) => {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  const protocolPackage = (at: string, name: string, major: number) => {
    write(
      `${at}/package.json`,
      JSON.stringify({ type: 'module', exports: { '.': { import: './index.js' } } }),
    )
    write(
      `${at}/index.js`,
      `export const p = { name: '${name}', major: ${String(major)}, operations: {} }\nexport const other = { name: 'x' }\n`,
    )
  }
  write(
    'package.json',
    JSON.stringify({
      name: '@x/app',
      version: '1.2.3',
      dependencies: { '@omne-harness/one-protocol': '1', '@omne-harness/helper': '1', zod: '1' },
    }),
  )
  protocolPackage('node_modules/@omne-harness/one-protocol', 'one', 2)
  write(
    'node_modules/@omne-harness/helper/package.json',
    JSON.stringify({ dependencies: { '@omne-harness/two-protocol': '1' } }),
  )
  protocolPackage(
    'node_modules/@omne-harness/helper/node_modules/@omne-harness/two-protocol',
    'two',
    1,
  )
  write('dist/main.js', 'export {}\n')
  return { root, dist: join(root, 'dist') }
}

describe('the identity of a built artifact', () => {
  it('finds the protocols among exports by their shape, each once, sorted', () => {
    const protocol = (name: string, major: number) => ({ name, major, operations: {} })
    expect(
      protocolsIn([
        { b: protocol('b', 2), noise: { name: 'n' }, text: 'access', none: null },
        { noMajor: { name: 'm', operations: {} }, noOperations: { name: 'o', major: 1 } },
        {
          noName: { major: 1, operations: {} },
          textMajor: { name: 't', major: '1', operations: {} },
        },
        { a: protocol('a', 1), again: protocol('b', 2) },
      ]),
    ).toEqual(['a/v1', 'b/v2'])
  })

  it('writes product, version, commit, build and the protocols the app depends on', async () => {
    const { root, dist } = app()
    const written = await writeIdentity({ app: root, dist, commit: 'abc' })
    expect(written).toEqual({
      product: '@x/app',
      version: '1.2.3',
      commit: 'abc',
      build: expect.stringMatching(/^[0-9a-f]{64}$/u),
      protocols: ['one/v2', 'two/v1'],
    })
    expect(JSON.parse(readFileSync(join(dist, IDENTITY_FILE), 'utf8'))).toEqual(written)
  })

  it('the build number follows the content and not the identity file', async () => {
    const { root, dist } = app()
    const first = await writeIdentity({ app: root, dist, commit: 'abc' })
    expect(await buildOf(dist)).toBe(first.build)
    writeFileSync(join(dist, 'main.js'), 'export const changed = 1\n')
    expect(await buildOf(dist)).not.toBe(first.build)
  })
})
