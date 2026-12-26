import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  packageArtifact,
  type Alongside,
  type ArtifactDefinition,
} from '../../../tools/artifact-builder/src/index.ts'
import { SHIPPED_BROWSER_APP, SHIPPED_COMPUTER_HELPER } from '../src/local/shipped.ts'

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))
const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as {
  version: string
}

/** Run in the deployed app: the whole server loads from its own dependencies and says what it is, and a release for
 *  macOS carries the programs its files, commands and terminals need, which may not be compiled where it runs. */
const VERIFY = `import { execFileSync } from 'node:child_process'
const programs = 'node_modules/@omne-harness/execution-environment-host-local/dist/macos-programs'
if (process.platform === 'darwin') {
  execFileSync(programs + '/omne-files', { input: '' })
  execFileSync('/usr/bin/codesign', ['--verify', programs + '/omne-session'])
}
const told = JSON.parse(execFileSync(process.execPath, ['dist/bin.js', '--version', '--json'], { encoding: 'utf8' }))
if (told.product !== '@omne-harness/harness-server') throw new Error('not the server: ' + JSON.stringify(told))
`

const HOST = '@omne-harness/agent-browser'

const COMPUTER_HELPER = '@omne-harness/computer-helper'

/** The plugins a tenant may install without fetching anything. One that cannot be had, or is another, stops the release. */
const STOCK: Alongside = {
  build: [['--filter', '@omne-harness/harness-server', 'run', 'stock']],
  from: 'apps/harness-server/stock',
  to: 'stock',
}

/** The native programs, on the one system that has them. */
const NATIVE_PROGRAMS: readonly Alongside[] =
  process.platform === 'darwin'
    ? [
        {
          build: [['--filter', HOST, 'run', 'build']],
          from: `apps/agent-browser/out/${process.arch === 'arm64' ? 'mac-arm64' : 'mac'}/Omne Agent Browser.app`,
          to: SHIPPED_BROWSER_APP,
        },
        {
          build: [['--filter', COMPUTER_HELPER, 'run', 'build']],
          from: 'packages/computer/computer-helper/dist/release/omne.app',
          to: SHIPPED_COMPUTER_HELPER,
        },
      ]
    : []

export const SERVER_ARTIFACT: ArtifactDefinition = {
  member: '@omne-harness/harness-server',
  stagingPrefix: '.omne-server-',
  format: 'omne-server/1',
  version,
  readme:
    'The omne harness server, with its dependencies. `node dist/bin.js --version` says which build it is; install it with `harness-server versions install --from <this directory>`.\n',
  verifyScript: VERIFY,
  alongside: [STOCK, ...NATIVE_PROGRAMS],
}

if (import.meta.main) {
  const target = process.argv[2]
  if (target === undefined || !isAbsolute(target) || !target.endsWith('.tar.gz')) {
    process.stderr.write('usage: package-server.sh /absolute/new/omne-server.tar.gz\n')
    process.exitCode = 2
  } else if (
    existsSync(target) ||
    !existsSync(dirname(target)) ||
    !statSync(dirname(target)).isDirectory()
  ) {
    process.stderr.write('omne-package: the target exists, or its directory does not\n')
    process.exitCode = 1
  } else
    await packageArtifact(repoRoot, target, SERVER_ARTIFACT).catch((error: unknown) => {
      process.stderr.write(
        `omne-package: ${error instanceof Error ? error.message : String(error)}\n`,
      )
      process.exitCode = 1
    })
}
