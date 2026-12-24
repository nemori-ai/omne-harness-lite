import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '../../../../..')

/** The lists of what is assembled, configured and released: all that may name the group from outside. */
const LISTS = [
  'apps/desktop/src/page/assembly.tsx',
  'apps/desktop/src/shared/protocols.ts',
  'apps/harness-server/src/contract-members.json',
  'apps/harness-server/src/cordis.ts',
  'apps/harness-server/src/entry/tool-release-manifest.ts',
  'apps/harness-server/src/local/operator-defaults.ts',
  'apps/harness-server/src/release-plugins.ts',
  'apps/harness-server/src/rows/host-devices.ts',
  'apps/harness-server/src/rows/host-facilities.ts',
  'apps/harness-server/src/rows/storage/production-catalog.ts',
  'apps/harness-server/src/rows/tool-companions.ts',
  'apps/harness-server/src/rows/tool-host/index.ts',
]

it('nothing but its own row and the lists of the assembly names the computer group or its tool', () => {
  const names = String.raw`\bComputer\b|@omne-harness/computer|/computer/`
  const outside = [':(glob)packages/*/*/src/**', ':(glob)apps/*/src/**']
  const itself = [':(exclude)packages/computer', ':(exclude)apps/harness-server/src/rows/computer']
  const naming = execFileSync(
    'git',
    ['grep', '-lP', '--untracked', names, '--', ...outside, ...itself],
    {
      cwd: ROOT,
      encoding: 'utf8',
    },
  )
    .trim()
    .split('\n')
  expect(naming.sort()).toEqual(LISTS)
})
