import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  packageArtifact,
  type Alongside,
  type ArtifactDefinition,
} from '../../../tools/artifact-builder/src/index.ts'
import { SHIPPED_BROWSER_APP } from '../src/local/shipped.ts'

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))
const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as {
  version: string
}

/** Run in the deployed app: the whole server loads from its own dependencies and says what it is. */
const VERIFY = `import { execFileSync } from 'node:child_process'
const told = JSON.parse(execFileSync(process.execPath, ['dist/bin.js', '--version', '--json'], { encoding: 'utf8' }))
if (told.product !== '@omne-harness/harness-server') throw new Error('not the server: ' + JSON.stringify(told))
`

const HOST = '@omne-harness/agent-browser'

/** The browser host program, on the one system that has a browser backend. */
const BROWSER_HOST: readonly Alongside[] =
  process.platform === 'darwin'
    ? [
        {
          build: [
            ['--filter', HOST, 'run', 'build'],
            ['--filter', HOST, 'run', 'package'],
          ],
          from: `apps/agent-browser/out/${process.arch === 'arm64' ? 'mac-arm64' : 'mac'}/Omne Agent Browser.app`,
          to: SHIPPED_BROWSER_APP,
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
  alongside: BROWSER_HOST,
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
