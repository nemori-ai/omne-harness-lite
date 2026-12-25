/**
 * @module-tag slow
 * Runs the built package where the system lets nothing start the compiler, as on a Mac without the command line tools.
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'

const NO_TOOLS = `(version 1)(allow default)
(deny process-exec* (literal "/usr/bin/cc") (literal "/usr/bin/clang") (literal "/usr/bin/xcode-select")
  (subpath "/Library/Developer") (subpath "/Applications/Xcode.app"))`

const packageAt = (tree: string) => join(import.meta.dirname, '..', '..', tree)

let temporary: string
beforeEach(async ({ skip }) => {
  skip(process.platform !== 'darwin')
  temporary = await realpath(await mkdtemp(join(tmpdir(), 'no-tools-')))
})
afterEach(async () => {
  if (temporary !== undefined) await rm(temporary, { recursive: true, force: true })
})

function withoutTools(tree: 'dist' | 'src') {
  const url = (file: string) =>
    pathToFileURL(join(packageAt(tree), `${file}.${tree === 'dist' ? 'js' : 'ts'}`)).href
  const script = `
    const { probeMacosFilesPrerequisite } = await import(${JSON.stringify(url('macos-files/prerequisite'))})
    const { sessionReader } = await import(${JSON.stringify(url('macos-execution/compile'))})
    process.stdout.write(JSON.stringify([await probeMacosFilesPrerequisite(), await sessionReader()]))`
  const node = [process.execPath, '--conditions=source', '--input-type=module', '-e', script]
  return JSON.parse(
    execFileSync('/usr/bin/sandbox-exec', ['-p', NO_TOOLS, ...node], {
      encoding: 'utf8',
      env: { ...process.env, TMPDIR: temporary },
    }),
  ) as readonly unknown[]
}

it('goes by the programs the built package carries where nothing can be compiled', async () => {
  const programs = join(packageAt('dist'), 'macos-programs')
  expect((await readdir(programs)).sort()).toEqual(['omne-files', 'omne-session'])
  expect(withoutTools('dist')).toEqual([
    'satisfied',
    { kind: 'ready', path: join(programs, 'omne-session') },
  ])
  expect(existsSync(join(temporary, 'omne-macos-files'))).toBe(false)
})

it('has none where nothing is carried and nothing can be compiled', () => {
  expect(withoutTools('src')).toEqual([
    'unsatisfied',
    { kind: 'missing', missing: 'commandLineTools' },
  ])
})
