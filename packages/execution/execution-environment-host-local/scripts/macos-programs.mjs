// Compiles the programs the built package carries for macOS, for both processors: run after tsc, on macOS alone.
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dist = join(import.meta.dirname, '..', 'dist')

if (process.platform === 'darwin') {
  const { COMPILE_FLAGS } = await import('../dist/macos-native/program.js')
  const { sessionReaderSource } = await import('../dist/macos-execution/native-source.js')
  const { filesHelperSource } = await import('../dist/macos-files/helper-source.js')
  const programs = join(dist, 'macos-programs')
  try {
    execFileSync('/usr/bin/xcode-select', ['-p'], { stdio: 'ignore' })
    mkdirSync(programs, { recursive: true })
    for (const [name, source] of [
      ['omne-session', sessionReaderSource],
      ['omne-files', filesHelperSource],
    ]) {
      const from = join(programs, `${name}.c`)
      writeFileSync(from, source)
      const both = ['-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=14.0']
      execFileSync('/usr/bin/cc', [...COMPILE_FLAGS, ...both, '-o', join(programs, name), from], {
        stdio: 'inherit',
      })
      rmSync(from)
      // Signed as nobody: the linker does so for one of the two processors only.
      execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', join(programs, name)], {
        stdio: ['ignore', 'ignore', 'inherit'],
      })
    }
  } catch (error) {
    rmSync(programs, { recursive: true, force: true })
    process.stderr.write(`the macOS programs were not made, a release will refuse this: ${error}\n`)
  }
}
