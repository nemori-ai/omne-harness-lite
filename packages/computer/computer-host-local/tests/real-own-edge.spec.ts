/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: a window on the screen of the agents may reach over its edge,
// as one that grows while it opens. Whoever looks on from outside takes it that a person does not see that part.
import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { DISPLAYS, MAY_ADD_A_SCREEN } from '@omne-harness/computer-testbed/outside'
import { expect, it } from 'vitest'
import { trialProgram } from './trial-program.ts'

/** Beside those that may stand for the displays of the person. */
const FIRST_NUMBER = '30000'

it(
  'draws nothing on a display of what belongs to the one beside it',
  { skip: !MAY_ADD_A_SCREEN, timeout: 60_000 },
  async () => {
    const program = trialProgram('edge.swift')
    const beside = spawn(DISPLAYS, [FIRST_NUMBER], { stdio: ['pipe', 'pipe', 'inherit'] })
    try {
      beside.stdin.write('add 1600 1000\n')
      await new Promise(done => beside.stdout.once('data', done))
      await sleep(500)
      expect(program.said([])).toBe('over the edge 0.0 inside 1.0')
    } finally {
      beside.stdin.end()
      program.ends()
    }
  },
)
