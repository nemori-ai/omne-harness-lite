/** @module-tag slow */
// Slow: compiles the part of the helper that judges, with a program that asks it. It touches no screen.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const NATIVE = join(import.meta.dirname, '../native')

it(
  'nobody can use the desktop from a session that has not the screen, nor while it is locked',
  { skip: process.platform !== 'darwin', timeout: 60_000 },
  () => {
    const place = realpathSync(mkdtempSync(join(tmpdir(), 'computer-helper-')))
    try {
      const native = readdirSync(NATIVE)
        .filter(name => name.endsWith('.swift') && name !== 'main.swift')
        .map(name => join(NATIVE, name))
      const program = join(place, 'asked')
      const sources = [...native, join(import.meta.dirname, 'absence.swift')]
      execFileSync('xcrun', ['swiftc', ...sources, '-o', program], { stdio: 'pipe' })
      expect(execFileSync(program, { encoding: 'utf8' }).trim().split(' ')).toEqual([
        ...Array<string>(4).fill('another-user'),
        'here',
        'here',
        'locked',
      ])
    } finally {
      rmSync(place, { recursive: true, force: true })
    }
  },
)
