import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { collectRepositorySources, REPOSITORY_RULES } from '../src/repository.ts'
import { onePlatformTable, PLATFORM_TABLE } from '../src/rules/one-platform-table.ts'

const HOST = 'packages/execution/execution-environment-host-local/src/'
const CONTRACT = 'packages/execution/execution-environment-contract/src/files-scope.ts'
const SHARED = `${HOST}host-files.ts`
const check = (path: string, text: string) => onePlatformTable.check([{ path, text }])

test.each([
  [SHARED, "const onLinux = process.platform === 'linux'"],
  [CONTRACT, 'function f(platform: NodeJS.Platform = process.platform) {}'],
  [
    'packages/execution/execution-environment-program/src/provider.ts',
    'const p = { os: process.platform }',
  ],
  [SHARED, "const os = process['platform']"],
  [SHARED, 'const { platform } = process'],
  [SHARED, 'const { platform: os } = globalThis.process'],
  [SHARED, 'const here = os.platform()'],
  [SHARED, "import { platform } from 'node:os'"],
  [SHARED, "import { type as systemOf } from 'node:os'"],
])('a shared file that asks for the system is reported: %s %s', (path, text) => {
  expect(check(path, text)).toMatchObject([{ rule: 'one-platform-table', path, line: 1 }])
})

test.each([
  [SHARED, 'type Root = Readonly<{ windows: () => string }>', 'windows'],
  [SHARED, 'interface Check { macosRoots: string }', 'macosRoots'],
  [PLATFORM_TABLE, 'export const make = () => { return { macos: undefined } }', 'macos'],
  [
    PLATFORM_TABLE,
    'export function make(input: { windowsCapacity(): number }) {}',
    'windowsCapacity',
  ],
  [PLATFORM_TABLE, 'const windows = 1\nexport const make = () => ({ windows })', 'windows'],
])('a shape that names a system is reported: %s %s', (path, text, name) => {
  const found = check(path, text)
  expect(found).toHaveLength(1)
  expect(found[0]?.message).toContain(name)
})

test.each([
  [
    'the table',
    PLATFORM_TABLE,
    'const rows = { linux: 1, darwin: 2, win32: 3 }\nrows[process.platform]',
  ],
  ['a platform directory', `${HOST}macos-files/prerequisite.ts`, "process.platform !== 'darwin'"],
  [
    'a test',
    'packages/execution/execution-environment-host-local/tests/a.spec.ts',
    'process.platform',
  ],
  [
    'a member with a table of its own',
    'packages/execution/screen/src/platforms.ts',
    'process.platform',
  ],
  ['the assembly', 'apps/harness-server/src/rows/execution-host/config.ts', 'process.platform'],
  ['an option of node', SHARED, "spawn('a', [], { windowsHide: true })"],
  ['a longer word', SHARED, 'const at = { window: 1, winner: 2, machine: 3, linuxes: 4 }'],
  ['a comment and a text', SHARED, "// process.platform\nconst why = 'process.platform'"],
])('%s is let through', (_, path, text) => {
  expect(check(path, text)).toEqual([])
})

test('the members hold to it today', () => {
  const sources = collectRepositorySources(fileURLToPath(new URL('../../../', import.meta.url)))
  expect(sources.some(file => file.path === PLATFORM_TABLE)).toBe(true)
  expect(REPOSITORY_RULES).toContain(onePlatformTable)
  expect(onePlatformTable.check(sources)).toEqual([])
}, 60_000)
