import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, renameSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, delimiter, isAbsolute, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))
const cliDir = resolve(repoRoot, 'apps/cli')
const target = process.argv[2]
const STAGED_ARCHIVE = 'omne-cli.tar.gz'

type Step = { command: string; args: string[]; cwd: string }

// On Windows pnpm must be a pnpm.exe on PATH (standalone or mise install): Node cannot start the
// pnpm.cmd shim without a shell, and the pnpm 12 package has no pnpm.cjs to run instead.
function commandLine(step: Step): [string, string[]] {
  if (process.platform !== 'win32' || step.command !== 'pnpm') return [step.command, step.args]
  for (const directory of (process.env['PATH'] ?? process.env['Path'] ?? '').split(delimiter)) {
    const exe = join(directory, 'pnpm.exe')
    if (directory !== '' && existsSync(exe)) return [exe, step.args]
  }
  throw new Error('pnpm.exe not found on PATH: install pnpm 12 standalone or with mise')
}

// The same steps as the `build` script, output in staging; change both together. No source maps: they would record this machine's paths.
// tar runs in staging with relative names: GNU tar (Git for Windows) reads an absolute `C:\…` name as a remote `host:file`.
function buildSteps(dist: string, staging: string): Step[] {
  return [
    {
      command: 'pnpm',
      args: [
        '--filter',
        '@omne-harness/cli',
        'exec',
        'tsc',
        '-p',
        'tsconfig.build.json',
        '--outDir',
        dist,
        '--sourceMap',
        'false',
        '--declarationMap',
        'false',
      ],
      cwd: repoRoot,
    },
    {
      command: process.execPath,
      args: [
        join(repoRoot, 'tools/artifact-builder/src/identity.ts'),
        '--app',
        cliDir,
        '--dist',
        dist,
      ],
      cwd: repoRoot,
    },
    { command: 'tar', args: ['-czf', STAGED_ARCHIVE, 'dist'], cwd: staging },
  ]
}

/** Builds into a private staging directory, so `apps/cli/dist` is never removed or rewritten. */
function packageInto(target: string): number {
  const staging = mkdtempSync(join(tmpdir(), 'omne-cli-package-'))
  const partial = join(dirname(target), `.${basename(target)}.partial`)
  try {
    for (const step of buildSteps(join(staging, 'dist'), staging)) {
      const [command, args] = commandLine(step)
      const result = spawnSync(command, args, { cwd: step.cwd, stdio: 'inherit' })
      const status = result.status ?? 1
      if (result.error !== undefined || status !== 0) {
        const reason = result.error?.message ?? result.signal ?? `exit code ${status}`
        process.stderr.write(`omne-package: ${step.command} failed: ${reason}\n`)
        return status
      }
    }
    copyFileSync(join(staging, STAGED_ARCHIVE), partial)
    renameSync(partial, target)
    return 0
  } finally {
    rmSync(staging, { recursive: true, force: true })
    rmSync(partial, { force: true })
  }
}

if (target === undefined || !isAbsolute(target) || !target.endsWith('.tar.gz')) {
  process.stderr.write('usage: package-cli.sh /absolute/new/omne-cli.tar.gz\n')
  process.exitCode = 2
} else if (existsSync(target)) {
  process.stderr.write('omne-package: target already exists\n')
  process.exitCode = 1
} else if (!existsSync(dirname(target)) || !statSync(dirname(target)).isDirectory()) {
  process.stderr.write('omne-package: parent directory does not exist\n')
  process.exitCode = 1
} else {
  process.exitCode = packageInto(target)
}
