import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  packageArtifact,
  type ArtifactDefinition,
} from '../../../tools/artifact-builder/src/index.ts'

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))
const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as {
  version: string
}

/** Run in the deployed app: the command loads from its own dependencies and prints the version of its build. */
const VERIFY = `import { execFileSync } from 'node:child_process'
const printed = execFileSync(process.execPath, ['dist/bin.js', '--version'], { encoding: 'utf8' }).trim()
if (printed !== ${JSON.stringify(version)}) throw new Error('omne --version printed ' + printed)
`

export const CLI_ARTIFACT: ArtifactDefinition = {
  member: '@omne-harness/cli',
  stagingPrefix: '.omne-cli-',
  format: 'omne-cli/1',
  version,
  readme:
    'The omne command, with its dependencies. Run `node dist/bin.js --help`; `node dist/bin.js --version` prints the version of this build.\n',
  verifyScript: VERIFY,
}

if (import.meta.main) {
  const target = process.argv[2]
  if (target === undefined || !isAbsolute(target) || !target.endsWith('.tar.gz')) {
    process.stderr.write('usage: package-cli.sh /absolute/new/omne-cli.tar.gz\n')
    process.exitCode = 2
  } else if (existsSync(target)) {
    process.stderr.write('omne-package: target already exists\n')
    process.exitCode = 1
  } else if (!existsSync(dirname(target)) || !statSync(dirname(target)).isDirectory()) {
    process.stderr.write('omne-package: parent directory does not exist\n')
    process.exitCode = 1
  } else
    await packageArtifact(repoRoot, target, CLI_ARTIFACT).catch((error: unknown) => {
      process.stderr.write(
        `omne-package: ${error instanceof Error ? error.message : String(error)}\n`,
      )
      process.exitCode = 1
    })
}
