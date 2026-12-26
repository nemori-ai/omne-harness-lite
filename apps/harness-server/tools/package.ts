import { spawnSync } from 'node:child_process'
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

/** Run in the deployed app: the whole server loads from its own dependencies and says what it is, its storage materials are
 *  found where they now lie, and a release for macOS carries the programs its files, commands and terminals need, which may
 *  not be compiled where it runs. */
const VERIFY = `import { execFileSync } from 'node:child_process'
const programs = 'node_modules/@omne-harness/execution-environment-host-local/dist/macos-programs'
if (process.platform === 'darwin') {
  execFileSync(programs + '/omne-files', { input: '' })
  execFileSync('/usr/bin/codesign', ['--verify', programs + '/omne-session'])
}
const told = JSON.parse(execFileSync(process.execPath, ['dist/bin.js', '--version', '--json'], { encoding: 'utf8' }))
if (told.product !== '@omne-harness/harness-server') throw new Error('not the server: ' + JSON.stringify(told))
const { checkMaterialFile } = await import(process.cwd() + '/dist/rows/storage/material-file.js')
await checkMaterialFile()
`

const HOST = '@omne-harness/agent-browser'

const COMPUTER_HELPER = '@omne-harness/computer-helper'

/** The plugins a tenant may install without fetching anything. One that cannot be had, or is another, stops the release. */
const STOCK: Alongside = {
  build: [['--filter', '@omne-harness/harness-server', 'run', 'stock']],
  from: 'apps/harness-server/stock',
  to: 'stock',
}

const DESKTOP = '@omne-harness/desktop'

/** Whoever installs one of them from the page sees it draw: walked through on the very stock that is packed. */
const CHECKED_STOCK: Alongside = {
  ...STOCK,
  build: [
    ...STOCK.build,
    ['exec', 'turbo', 'run', 'build', `--filter=${DESKTOP}`, '--output-logs=errors-only'],
    ['--filter', DESKTOP, 'run', 'test:stock'],
  ],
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

/** The one that is released: a plugin in stock that does not do what it is there for stops it. */
export const RELEASED_ARTIFACT: ArtifactDefinition = {
  ...SERVER_ARTIFACT,
  alongside: [CHECKED_STOCK, ...NATIVE_PROGRAMS],
}

const UNCHECKED = '--unchecked-stock'
const USAGE = `usage: package-server.sh [${UNCHECKED}] /absolute/new/omne-server.tar.gz
The plugins in stock are walked through in a Chrome first; ${UNCHECKED} leaves that out, for a server that is not released.
`

const canCheck = (): boolean =>
  spawnSync('pnpm', ['--silent', '--filter', DESKTOP, 'run', 'test:stock:ready'], {
    cwd: repoRoot,
    stdio: ['ignore', 'ignore', 'inherit'],
  }).status === 0

if (import.meta.main) {
  const [first, ...rest] = process.argv.slice(2)
  const isChecked = first !== UNCHECKED
  const [target, ...more] = isChecked ? [first, ...rest] : rest
  if (
    target === undefined ||
    more.length > 0 ||
    !isAbsolute(target) ||
    !target.endsWith('.tar.gz')
  ) {
    process.stderr.write(USAGE)
    process.exitCode = 2
  } else if (
    existsSync(target) ||
    !existsSync(dirname(target)) ||
    !statSync(dirname(target)).isDirectory()
  ) {
    process.stderr.write('omne-package: the target exists, or its directory does not\n')
    process.exitCode = 1
  } else if (isChecked && !canCheck()) {
    process.stderr.write(
      `omne-package: nothing was packed: the plugins in stock cannot be checked on this machine. A server that is not released can go without: ${UNCHECKED}\n`,
    )
    process.exitCode = 1
  } else
    await packageArtifact(repoRoot, target, isChecked ? RELEASED_ARTIFACT : SERVER_ARTIFACT).catch(
      (error: unknown) => {
        process.stderr.write(
          `omne-package: ${error instanceof Error ? error.message : String(error)}\n`,
        )
        process.exitCode = 1
      },
    )
}
