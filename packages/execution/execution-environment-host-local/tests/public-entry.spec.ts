import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const packageRoot = fileURLToPath(new URL('..', import.meta.url))

it('exports the host files facility, its object token reader, the root position judgment, the domain, the host provider, the browser over its seat for the facility and for the person, and the process tree from the root', async () => {
  const root: Record<string, unknown> =
    await import('@omne-harness/execution-environment-host-local')
  expect(Object.keys(root).sort()).toEqual([
    'browserTabWhere',
    'createBrowserFacility',
    'createHostFileLookup',
    'createHostFiles',
    'createHostFilesDomain',
    'createHostFilesProvider',
    'hostObjectToken',
    'hostSegmentsBelowRoot',
    'killTree',
    'personBrowser',
    'releaseBrowserScope',
    'spawnTree',
    'watchLifeline',
  ])
  for (const name of Object.keys(root)) expect(typeof root[name]).toBe('function')
})

const reachable = [
  'index',
  'host-files',
  'host-paths',
  'host-file-tree',
  'host-file-batch',
  'host-domain',
  'host-provider',
  'host-browser',
  'host-command',
  'retained-tail',
  'host-retained-processes',
  'host-scope',
  'host-probe',
  'command-gate',
  'command-gate-core',
  'scope-probe',
  'scope-cgroup',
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
