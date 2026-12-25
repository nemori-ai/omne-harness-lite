// Topics 5, 6 and 11: how short a flash the witness sees, whether a key that was taken can be told from outside, and how
// long after the person said stop the last key comes.
import { writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Line } from '../../src/log.ts'
import { stoppedRow } from '../../src/readings.ts'
import type { Row } from '../../src/rows.ts'
import { LONGEST_NAP_MS } from '../../src/tries.ts'
import { longestNaps } from '../../src/verdict.ts'
import type { Cell, Run, Topic } from './run.ts'
import type { Scene, Setting, Step } from './scenes.ts'
import { click, focus, pause, rest, turn, typed } from './ways.ts'

const HOLDS = { 'one frame': 16.7, 'two frames': 33.4, '40 ms': 40 }
const NS = 1e6

const over = (line: Line, scene: Scene): boolean => {
  const ids = (line['windows'] as readonly (readonly [number, number])[]).map(([id]) => id)
  const [mine, theirs] = [ids.indexOf(scene.window), ids.indexOf(scene.work)]
  return mine !== -1 && theirs !== -1 && mine < theirs
}

async function flashes(run: Run, scene: Scene, ms: number, times: number): Promise<readonly Row[]> {
  const already = scene.subject.window.lines().length
  const order = { n: already, flash: { ms, times, below: scene.work, n: already } }
  writeFileSync(`${scene.subject.window.log}.order`, JSON.stringify(order))
  process.kill(scene.subject.pid, 'SIGUSR2')
  const since = () => scene.subject.window.lines().slice(already)
  const flashed = () => since().some(line => line.kind === 'flashed')
  if (!(await run.reach(flashed, times * 400 + 2000))) return []
  await run.pause(100)
  const seen = scene.witness.lines()
  return since()
    .filter(line => line.kind === 'flash')
    .map(line => {
      const [from, to] = [Number(line['from']), Number(line['to'])]
      const during = (one: Line) => one.t >= from && one.t <= to + 40 * NS
      const napMs = longestNaps(seen, from, to + 40 * NS)
      const longest = Math.max(...Object.values(napMs))
      const right = seen.some(one => one.kind === 'windows' && during(one) && over(one, scene))
      const told = seen.filter(
        one => one.kind === 'order-told' && during(one) && one['window'] === scene.window,
      ).length
      const nothing =
        line['above'] !== true
          ? 'the window never came over that of the person'
          : longest > LONGEST_NAP_MS
            ? `the witness slept for ${longest.toFixed(1)} ms`
            : undefined
      return {
        at: Number(line['at']),
        want: 'seen',
        got: { right, told },
        right,
        heldMs: (to - from) / NS,
        napMs,
        void: nothing,
      }
    })
}

export const flash: Topic = {
  about: 'a window over that of the person for a frame or two: which way of looking sees it',
  each: 50,
  cells: (
    [
      ['looking again and again', 'poll'],
      ['being told', 'told'],
      ['both', undefined],
    ] as const
  ).flatMap(([way, sees]) =>
    Object.entries(HOLDS).map(([length, ms]): Cell => ({
      name: `${way}: ${length}`,
      setting: {
        host: 'native',
        typing: 'none',
        cover: 'full',
        ...(sees === undefined ? {} : { sees }),
      },
      run: (run, scene, count) => flashes(run, scene, ms, count),
    })),
  ),
}

const KEYS = 25
const onField = (id: string): readonly Step[] => [turn, focus(id), pause(80)]
const reading = (
  name: string,
  setting: Setting,
  id: string,
  before?: (scene: Scene) => readonly Step[],
): Cell => ({
  name,
  setting,
  run: async (_run, scene, count) => {
    const steps = [
      ...(before?.(scene) ?? onField(id)),
      { act: 'read-keys', on: { id }, count: KEYS },
      rest,
    ]
    const { tried, evidence } = await scene.act(
      Array.from({ length: count }, (_, at) => ({
        prepare: setting.host === 'web' ? [{ act: 'wake' }, pause(at === 0 ? 1500 : 50)] : [],
        steps,
      })),
    )
    const { acts, subject } = evidence
    return tried.map(one => {
      const within = (line: Line) => line.t >= one.from && line.t <= one.to
      const read = acts.filter(line => line.kind === 'caret' && within(line))
      const handled = subject.filter(line => line.kind === 'handled' && within(line))
      const moved = read.filter(line => line['moved'] === true)
      const early = read.filter((line, at) => {
        const done = handled[at]
        return line['moved'] === true && (done === undefined || Number(line['seen']) < done.t)
      })
      const got = {
        sent: read.length,
        handled: handled.length,
        moved: moved.length,
        early: early.length,
        atFirstReading: read.filter(line => line['reads'] === 1 && line['moved'] === true).length,
        slowestMs: Math.max(
          0,
          ...moved.map(line => (Number(line['seen']) - Number(line['sent'])) / NS),
        ),
      }
      const right =
        got.sent === KEYS && got.handled === KEYS && got.moved === KEYS && got.early === 0
      return {
        at: one.at,
        want: { moved: KEYS, early: 0 },
        got,
        right,
        seat: one.seat,
        late: one.late,
        keysLost: one.keysLost,
        unanswered: one.unanswered,
        napMs: one.napMs,
        void: one.void,
      }
    })
  },
})

export const keys: Topic = {
  about: `whether the caret tells from outside that a key was taken; each try is ${String(KEYS)} keys`,
  each: 10,
  cells: [
    reading('native: many lines', { host: 'native' }, 'area'),
    reading('native: one line', { host: 'native' }, 'field'),
    reading(
      'native, busy every tenth key',
      { host: 'native', stall: { every: 10, ms: 60 } },
      'area',
    ),
    reading('modern: one line', { host: 'modern' }, 'field'),
    reading('web: many lines', { host: 'web' }, 'area', scene => [
      click(scene.at('area')),
      pause(300),
    ]),
  ],
}

const LONG = 'the quick brown fox jumps over the lazy dog '.repeat(6)
/** Whoever presses stop is this program, and when the last key came the window says. */
const stopping = (
  name: string,
  setting: Setting,
  steps: readonly Step[],
  afterMs: number,
): Cell => ({
  name,
  setting: { ...setting, typing: 'none' },
  run: async (run, scene, count) => {
    const rows: Row[] = []
    for (let at = 0; at < count; at += 1) {
      const already = scene.subject.window.lines().length
      const since = () =>
        scene.subject.window
          .lines()
          .slice(already)
          .filter(line => line.kind === 'key')
      const hand = scene.start([{ steps: [turn, focus('area'), pause(40), ...steps] }])
      const begun = await run.until(hand.first('begun'))
      const begins = await run.reach(() => since().length >= 3, 8000)
      await run.pause(afterMs + ((at * 37) % 100))
      const pressed = Number(process.hrtime.bigint())
      const running = hand.lines().every(line => line.kind !== 'tried')
      if (running) process.kill(Number(begun['pid']), 'SIGUSR1')
      const acts = await run.until(hand.done())
      await sleep(700)
      const heard = acts.find(line => line.kind === 'heard-stop')
      rows.push(stoppedRow({ at, pressed, begun: begins, running, keys: since(), heard }))
    }
    return rows
  },
})

export const stop: Topic = {
  about: 'how long after stop the last key comes',
  each: 10,
  cells: [
    stopping('while it types', { host: 'native' }, [typed(LONG)], 150),
    stopping('while it waits', { host: 'native' }, [typed('abcd'), pause(3000), typed(LONG)], 500),
    stopping(
      'while the application does not answer',
      { host: 'native', stall: { every: 10, ms: 400 } },
      [{ act: 'read-keys', on: { id: 'area' }, count: 60 }],
      300,
    ),
  ],
}
