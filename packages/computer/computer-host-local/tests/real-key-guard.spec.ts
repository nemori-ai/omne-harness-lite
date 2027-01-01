/** @module-tag slow */
// Slow: keys of the person come to an application of an agent, as when it is in front for a moment. Both windows are out of
// sight, and each says what it was told.
import { MAY_USE_THE_SCREEN, Stage } from '@omne-harness/computer-testbed/stage'
import { expect, it } from 'vitest'
import { trialProgram } from './trial-program.ts'

it(
  'brings what the person types back to where they are, and leaves an agent its own',
  {
    skip: !MAY_USE_THE_SCREEN,
    timeout: 120_000,
  },
  async () => {
    const program = trialProgram('guard.swift')
    const said = async (...hows: readonly string[]) => {
      const stage = new Stage()
      try {
        const quiet = { trial: 'subject', quiet: 'yes', seconds: 30 }
        const [agent, person] = [await stage.subject(quiet), await stage.subject(quiet)]
        const pids = [String(agent.pid), String(person.pid)]
        return hows.map(how => program.said([...pids, how])).at(-1)
      } finally {
        await stage.close()
      }
    }
    try {
      expect(await said('open')).toBe('agent aXbYcZ person')
      expect(await said('guarded')).toBe('agent abc person XYZ')
      expect(await said('sent away')).toBe('agent  person abcdefghijklmnopqrstuvwxyz')
      expect(await said('in line')).toBe('agent  person abcdefghijklmnopqrstuvwxyz')
      // What is on its way through the helper as it goes is no less the person's.
      expect(await said('leaves', 'after')).toBe('agent  person abcdefghijklmnopqrstuvwxyz')
    } finally {
      program.ends()
    }
  },
)
