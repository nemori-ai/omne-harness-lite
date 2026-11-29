// @module-tag slow
import { execFileSync, type ExecFileSyncOptions } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  packageArtifact,
  runtime,
  type PackagingRuntime,
} from '../../../tools/artifact-builder/src/index.ts'
import { CLI_ARTIFACT } from '../tools/package.ts'

const repoRoot = resolve(import.meta.dirname, '../../..')
const scratch: string[] = []

// Windows cannot start a shell script directly (EFTYPE): run it under Git for Windows' bash, found
// from `git --exec-path` and not from PATH, where `bash` may be the WSL launcher.
function runScript(script: string, args: string[], options: ExecFileSyncOptions): void {
  if (process.platform !== 'win32') {
    execFileSync(script, args, options)
    return
  }
  const gitCore = execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim()
  execFileSync(
    join(resolve(gitCore), '..', '..', '..', 'bin', 'bash.exe'),
    [script, ...args],
    options,
  )
}

// The members are built before the tests run. Building them again here empties their dist under the tests beside this one.
const prebuilt: PackagingRuntime = {
  ...runtime,
  run: (command, args, cwd) =>
    args.at(-2) === 'run' && args.at(-1) === 'build'
      ? Promise.resolve()
      : runtime.run(command, args, cwd),
}

afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('package-cli.sh (C605)', () => {
  it('archives the command with its dependencies; unpacked outside the checkout it runs; an existing output is refused', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'omne-cli-package-')))
    scratch.push(dir)
    const output = join(dir, 'output')
    mkdirSync(output)
    const target = join(output, 'omne-cli.tar.gz')
    const script = join(repoRoot, 'scripts/package-cli.sh')
    await packageArtifact(repoRoot, target, CLI_ARTIFACT, prebuilt)
    const unpacked = join(dir, 'unpacked')
    mkdirSync(unpacked)
    execFileSync('tar', ['-xzf', target, '-C', unpacked])
    const app = join(unpacked, 'app')
    for (const name of ['BUILD_ID', 'build-info.json', 'dist/bin.js', 'dist/omne-identity.json'])
      expect(existsSync(join(app, name)), name).toBe(true)
    expect(existsSync(join(app, 'node_modules'))).toBe(true)
    const printed = execFileSync(process.execPath, [join(app, 'dist/bin.js'), '--version'], {
      cwd: unpacked,
      encoding: 'utf8',
      env: { PATH: process.env['PATH'] ?? '', HOME: join(dir, 'home') },
    })
    const { version } = JSON.parse(
      readFileSync(join(repoRoot, 'apps/cli/package.json'), 'utf8'),
    ) as {
      version: string
    }
    expect(printed).toBe(`${version}\n`)
    expect(() => runScript(script, [target], { cwd: repoRoot, stdio: 'pipe' })).toThrow()
    expect(readdirSync(output)).toEqual(['omne-cli.tar.gz'])
  }, 600_000)
})
