/** @module-tag slow */
// Slow: keys of the person come to an application of an agent, as when it is in front for a moment. Both windows are out of
// sight, and each says what it was told.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { expect, it } from 'vitest'

const HELPER = join(import.meta.dirname, '../../computer-helper')

it(
  'brings what the person types back to where they are, and leaves an agent its own',
  {
    skip: !MAY_USE_THE_SCREEN,
    timeout: 120_000,
  },
  async () => {
    const place = realpathSync(mkdtempSync(join(tmpdir(), 'key-guard-')))
    const native = join(HELPER, 'native')
    const parts = readdirSync(native).filter(
      name => name.endsWith('.swift') && name !== 'main.swift',
    )
    const sources = [...parts.map(name => join(native, name)), join(HELPER, 'tests/guard.swift')]
    const made = join(place, 'asked')
    const header = join(native, 'display.h')
    const said = async (how: string) => {
      const stage = new Stage()
      try {
        const quiet = { trial: 'subject', quiet: 'yes', seconds: 30 }
        const [agent, person] = [await stage.subject(quiet), await stage.subject(quiet)]
        const asked = [String(agent.pid), String(person.pid), how]
        return execFileSync(made, asked, { encoding: 'utf8' }).trim()
      } finally {
        await stage.close()
      }
    }
    try {
      execFileSync('xcrun', ['swiftc', '-import-objc-header', header, ...sources, '-o', made])
      expect(await said('open')).toBe('agent aXbYcZ person')
      expect(await said('guarded')).toBe('agent abc person XYZ')
    } finally {
      rmSync(place, { recursive: true, force: true })
    }
  },
)
