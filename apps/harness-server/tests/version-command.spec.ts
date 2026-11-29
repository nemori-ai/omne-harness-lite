import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { versionCommand } from '../src/local/version-command.ts'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const IDENTITY = {
  product: '@omne-harness/harness-server',
  version: '0.4.0',
  commit: 'abc',
  build: 'b'.repeat(64),
  protocols: ['access/v1'],
}

function identityFile(content: string): URL {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'server-identity-')))
  made.push(dir)
  writeFileSync(join(dir, 'omne-identity.json'), content)
  return pathToFileURL(join(dir, 'omne-identity.json'))
}

function run(argv: readonly string[], file: URL) {
  const out: string[] = []
  const err: string[] = []
  const code = versionCommand(
    argv,
    line => out.push(line),
    line => err.push(line),
    file,
  )
  return { code, out, err }
}

describe('harness-server --version (C603)', () => {
  it('prints the version, or with --json the whole identity file', () => {
    const file = identityFile(JSON.stringify(IDENTITY))
    expect(run([], file)).toEqual({ code: 0, out: ['0.4.0'], err: [] })
    expect(run(['--json'], file)).toEqual({ code: 0, out: [JSON.stringify(IDENTITY)], err: [] })
  })

  it.each([
    ['is missing', undefined],
    ['is not JSON', '{'],
    ['has no build', JSON.stringify({ ...IDENTITY, build: undefined })],
  ])('answers 2 without a version when the identity file %s', (_, content) => {
    const file =
      content === undefined
        ? pathToFileURL(join(tmpdir(), 'no-such-dir', 'omne-identity.json'))
        : identityFile(content)
    expect(run([], file)).toEqual({
      code: 2,
      out: [],
      err: ['harness-server: the build identity is missing or invalid'],
    })
  })

  it('answers 2 on another argument', () => {
    expect(run(['--state-root', '/x'], identityFile(JSON.stringify(IDENTITY))).code).toBe(2)
  })

  it('the built server prints the identity its build wrote and touches no state directory', () => {
    const bin = new URL('../dist/bin.js', import.meta.url)
    const written = JSON.parse(
      readFileSync(new URL('../dist/omne-identity.json', import.meta.url), 'utf8'),
    ) as typeof IDENTITY
    const home = join(realpathSync(mkdtempSync(join(tmpdir(), 'server-home-'))), 'never')
    made.push(join(home, '..'))
    const done = spawnSync(process.execPath, [bin.pathname, '--version', '--json'], {
      env: { ...process.env, OMNE_SERVER_HOME: home, HOME: home },
      encoding: 'utf8',
    })
    expect([done.status, JSON.parse(done.stdout)]).toEqual([0, written])
    expect(written.product).toBe('@omne-harness/harness-server')
    expect(written.protocols).toContain('access/v1')
    expect(existsSync(home)).toBe(false)
  })
})
