/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: somebody types in a window that is in front, by keys as those
// of the keyboard itself, while an application of an agent takes the front again and again.
import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { MAY_ADD_A_SCREEN } from '@omne-harness/computer-testbed/outside'
import { expect, it } from 'vitest'
import { trialProgram } from './trial-program.ts'

const LETTERS = 'abcdefghijklmnopqrstuvwxyz'.repeat(2)

it(
  'leaves the person every key and what they have not finished writing, whoever comes to the front',
  { skip: !MAY_ADD_A_SCREEN, timeout: 240_000 },
  async () => {
    const program = trialProgram('fronted.swift')
    // It only comes forward, for which it needs no permission.
    const grabs = spawn(program.executable, ['grabs'], { stdio: 'ignore' })
    const said = (...how: string[]) => {
      const told = program.said([String(grabs.pid), ...how], { front: true, withinMs: 40_000 })
      process.stdout.write(`${how.join(' ')}: ${told}\n`)
      expect(told, 'the person came back: to be run again').not.toContain('somebody came')
      return JSON.parse(told) as {
        written: string
        unfinished: number
        chosen: string
        taken: number
      }
    }
    try {
      await sleep(1_000)
      const open = said('open', 'plain')
      expect(open.taken, 'it does take the front').toBeGreaterThan(0)
      expect(open.written.length, 'and keys go to it unguarded').toBeLessThan(LETTERS.length)
      const plain = said('guarded', 'plain')
      expect(plain).toMatchObject({ written: LETTERS, unfinished: 0 })
      expect(plain.taken, 'it takes the front all the same').toBeGreaterThan(0)
      const pinyin = said('guarded', 'pinyin')
      expect(pinyin.taken, 'it takes the front all the same').toBeGreaterThan(0)
      expect(pinyin.unfinished, 'what is not chosen yet is still open').toBeGreaterThan(0)
      expect(pinyin.chosen).toBe('你好')
      // The system lets it come some hundred times, or but once or twice: then nothing was tried.
      let taken = 0
      for (let tries = 0; tries < 5 && taken < 40; tries += 1) {
        const hurried = said('guarded', 'hurried')
        taken += hurried.taken
        expect(hurried.written, 'none is gone, and none comes before one pressed earlier').toBe(
          LETTERS.repeat(15),
        )
      }
      expect(taken, 'it takes the front often enough').toBeGreaterThanOrEqual(40)
    } finally {
      grabs.kill('SIGKILL')
      program.ends()
    }
  },
)

it(
  'tells whom it was that brought another to the front',
  { skip: !MAY_ADD_A_SCREEN, timeout: 120_000 },
  async () => {
    const program = trialProgram('fronted.swift')
    const [agent, theirs] = [0, 1].map(() =>
      spawn(program.executable, ['grabs'], { stdio: 'ignore' }),
    )
    const goes = (told: 'told' | 'untold' | 'agents' | 'others') =>
      JSON.parse(
        program.said([String(agent!.pid), 'goes', String(theirs!.pid), told], {
          front: true,
          withinMs: 20_000,
        }),
      ) as unknown
    try {
      // One that has only just begun is theirs whatever they did.
      await sleep(11_000)
      expect(goes('told')).toEqual({ came: true, stayed: true, touched: 0 })
      expect(goes('untold')).toEqual({ came: true, stayed: false, touched: 1 })
      expect(goes('agents')).toEqual({ came: true, stayed: false, touched: 1 })
      // Somebody else began that one: neither is it sent away nor is it any doing of the agent's.
      expect(goes('others')).toEqual({ came: true, stayed: true, touched: 0 })
    } finally {
      for (const one of [agent, theirs]) one!.kill('SIGKILL')
      program.ends()
    }
  },
)
