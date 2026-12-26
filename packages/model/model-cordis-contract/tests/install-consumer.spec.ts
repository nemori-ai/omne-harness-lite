// @module-tag slow
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import type { Report } from './install/consumer.ts'
import { removeAfterAll } from './install-tree.ts'

const packageDirectory = fileURLToPath(new URL('..', import.meta.url))
const workspaceRoot = join(packageDirectory, '..', '..', '..')
const temporary = realpathSync(mkdtempSync(join(tmpdir(), 'install-consumer-')))
const consumers = join(workspaceRoot, 'tmp/install-closure')
const workDirectories = ['model-cordis-contract-spec', 'model-cordis-contract-transitive']
removeAfterAll(() => [temporary, ...workDirectories.map(name => join(consumers, name))])

const { NODE_PATH: _path, OMNE_INSTALL_ALLOW_NETWORK: _network, ...environment } = process.env

const closureMembers = [
  '@omne-harness/model-cordis-contract',
  '@omne-harness/assets',
  '@omne-harness/kernel-basis',
  '@omne-harness/legal-identity',
  '@omne-harness/modality',
  '@omne-harness/model-contract',
  '@omne-harness/operation-result',
  '@omne-harness/json-text',
  '@omne-harness/settings',
  '@omne-harness/shape',
  '@omne-harness/canonical-json',
  '@omne-harness/call-account',
  '@omne-harness/content-block',
  '@omne-harness/exchange-refs',
  '@omne-harness/json-shape',
  '@omne-harness/message',
  '@omne-harness/runtime-context-contract',
  '@omne-harness/stream-arrival',
  '@omne-harness/utc-instant',
]

function run(workDirectory: string, policy?: string) {
  const result = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      join(packageDirectory, 'tests/install/cli.ts'),
      '--member',
      packageDirectory,
      '--work-dir',
      join(consumers, workDirectory),
      ...(policy === undefined ? [] : ['--policy', policy]),
    ],
    { encoding: 'utf8', env: environment },
  )
  return { status: result.status, report: JSON.parse(result.stdout) as Report }
}

it('installs only the packed closure and every entry resolves inside the consumer', () => {
  const { status, report } = run(workDirectories[0] as string)
  expect(report.checks.filter(check => !check.ok)).toEqual([])
  expect(report.checks.map(check => check.id)).toEqual([
    'node-path-unset',
    'forbidden-declared',
    'members-built',
    ...closureMembers.flatMap(member => [
      `pack:${member}`,
      `tarball-no-source:${member}`,
      `tarball-no-workspace-protocol:${member}`,
    ]),
    'install',
    'consumer-lock-no-workspace',
    'installed-listed',
    'forbidden-installed',
    'probe-run',
    'resolution-inside-consumer',
    'resolution-no-source',
    'type-check',
    'type-resolution-inside-consumer',
  ])
  expect(report.typeCheck.files).toBeGreaterThan(0)
  expect(report.forbidden).toEqual([])
  expect(report.probe.map(entry => entry.specifier)).toEqual([
    '@omne-harness/model-cordis-contract',
    '@omne-harness/model-cordis-contract/cordis',
    '@omne-harness/model-cordis-contract/testing',
  ])
  // The consumer was installed by the pnpm that runs this test (npm_execpath): the root devEngines version.
  const root = JSON.parse(readFileSync(join(workspaceRoot, 'package.json'), 'utf8')) as {
    devEngines: { packageManager: { version: string } }
  }
  expect(report.install).toEqual({
    mode: 'offline',
    allowNetwork: false,
    pnpm: root.devEngines.packageManager.version,
  })
  expect(status).toBe(0)
})

it('finds a forbidden package that only arrives as a transitive third-party dependency', () => {
  const policy = join(temporary, 'policy.json')
  writeFileSync(
    policy,
    JSON.stringify({
      profile: 'probe',
      forbidden: [{ category: 'transitive-probe', names: ['@deepseek-ai/cosmokit'] }],
    }),
  )
  const { status, report } = run(workDirectories[1] as string, policy)
  expect(status).toBe(1)
  expect(report.forbidden.map(item => item.name)).toEqual(['@deepseek-ai/cosmokit'])
  expect(report.checks.find(check => check.id === 'forbidden-declared')?.ok).toBe(true)
  expect(report.checks.find(check => check.id === 'forbidden-installed')?.ok).toBe(false)
})
