// Compiles the programs the built package carries for macOS, for both processors: run after tsc, on macOS alone.
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

if (process.platform === 'darwin') {
  const { MACOS_PROGRAMS, COMPILE_FLAGS } = await import('../dist/macos-seatbelt/programs.js')
  const programs = join(import.meta.dirname, '..', 'dist', 'macos-programs')
  try {
    execFileSync('/usr/bin/xcode-select', ['-p'], { stdio: 'ignore' })
    mkdirSync(programs, { recursive: true })
    for (const { name, source } of MACOS_PROGRAMS) {
      const from = join(programs, `${name}.c`)
      writeFileSync(from, source)
      const both = ['-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=14.0']
      const flags = [...COMPILE_FLAGS, ...both, '-o', join(programs, name), from]
      execFileSync('/usr/bin/cc', flags, { stdio: 'inherit' })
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
