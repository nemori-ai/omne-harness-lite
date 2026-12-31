import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/execution-environment-host-local')

const packageRoot = fileURLToPath(new URL('..', import.meta.url))

it('exports the host files facility, its object token reader, the judgments of a path against a root and against what a scope leaves out, the judgment of ignored paths, the domain, the host provider, the device port, the process tree and what another provider makes its programs of machine code with from the root', () => {
  const root: Record<string, unknown> = rootEntry
  expect(Object.keys(root).sort()).toEqual([
    'COMPILE_FLAGS',
    'anyWorkingBelow',
    'canonicalHostPath',
    'createHostFileLookup',
    'createHostFiles',
    'createHostFilesDomain',
    'createHostFilesProvider',
    'excludedOnHost',
    'hostObjectToken',
    'hostPathStyle',
    'hostSegmentsBelowRoot',
    'hostSystem',
    'ignoredPaths',
    'killTree',
    'nativeProgram',
    'screenDevice',
    'settlementOf',
    'spawnTree',
    'startDirectoryRefusal',
    'tenantScreenDevice',
    'watchLifeline',
  ])
  const { COMPILE_FLAGS: flags, ...functions } = root
  expect(flags).toEqual(expect.arrayContaining(['-O2']))
  for (const one of Object.values(functions)) expect(typeof one).toBe('function')
})

const reachable = [
  'index',
  'host-files',
  'host-paths',
  'host-file-tree',
  'host-file-batch',
  'host-domain',
  'host-provider',
  'device',
  'host-command',
  'retained-tail',
  'host-retained-processes',
  'host-probe',
  'host-platform',
  'command-gate-core',
  'linux-execution/host-scope',
  'linux-execution/prerequisites',
  'linux-execution/command-gate',
  'linux-execution/scope-probe',
  'linux-execution/scope-cgroup',
  'root-segments',
]

it('keeps Cordis out of every module the root entry reaches', async () => {
  const directory = join(packageRoot, 'dist')
  const names = await readdir(directory).catch(() => undefined)
  const files =
    names === undefined
      ? reachable.map(name => join(packageRoot, 'src', `${name}.ts`))
      : reachable.map(name => join(directory, `${name}.js`))
  for (const file of files) {
    const source = await readFile(file, 'utf8')
    expect(source.includes('@deepseek-ai/cordis'), file).toBe(false)
    expect(source.includes('./cordis'), file).toBe(false)
  }
})
