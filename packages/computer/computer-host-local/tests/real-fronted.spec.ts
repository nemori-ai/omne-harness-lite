/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: somebody types in a window that is in front, by keys as those
// of the keyboard itself, while an application of an agent takes the front again and again.
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { MAY_ADD_A_SCREEN } from '@omne-harness/computer-testbed/outside'
import { expect, it } from 'vitest'

const HELPER = join(import.meta.dirname, '../../computer-helper')
const LETTERS = 'abcdefghijklmnopqrstuvwxyz'.repeat(2)

it(
  'leaves the person every key and what they have not finished writing, whoever comes to the front',
  { skip: !MAY_ADD_A_SCREEN, timeout: 120_000 },
  async () => {
    const place = realpathSync(mkdtempSync(join(tmpdir(), 'fronted-')))
    const native = join(HELPER, 'native')
    const parts = readdirSync(native).filter(
      name => name.endsWith('.swift') && name !== 'main.swift',
    )
    const sources = [...parts.map(name => join(native, name)), join(HELPER, 'tests/fronted.swift')]
    const made = join(place, 'asked')
    const header = join(native, 'display.h')
    execFileSync('xcrun', ['swiftc', '-import-objc-header', header, ...sources, '-o', made])
    const grabs = spawn(made, ['grabs'], { stdio: 'ignore' })
    const said = (...how: string[]) => {
      const told = execFileSync(made, [String(grabs.pid), ...how], {
        encoding: 'utf8',
        timeout: 20_000,
      })
      process.stdout.write(`${how.join(' ')}: ${told}`)
      expect(told, 'the person came back: to be run again').not.toContain('somebody came')
      return JSON.parse(told) as {
        written: string
        unfinished: number
        chosen: string
        left: number
      }
    }
    try {
      await sleep(1_000)
      const open = said('open', 'plain')
      expect(open.left, 'it does take the front').toBeGreaterThan(3)
      expect(open.written.length, 'and keys go to it unguarded').toBeLessThan(LETTERS.length)
      expect(said('guarded', 'plain')).toMatchObject({ written: LETTERS, unfinished: 0 })
      const pinyin = said('guarded', 'pinyin')
      expect(pinyin.left).toBeGreaterThan(0)
      expect(pinyin.unfinished, 'what is not chosen yet is still open').toBeGreaterThan(0)
      expect(pinyin.chosen).toBe('你好')
    } finally {
      grabs.kill('SIGKILL')
      rmSync(place, { recursive: true, force: true })
    }
  },
)
