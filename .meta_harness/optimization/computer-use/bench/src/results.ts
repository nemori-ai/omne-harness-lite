import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Sets } from './audit.ts'
import type { Spent } from './purse.ts'
import { judgedAgain, type Rulings } from './ruling.ts'
import { isDisturbed, isInterrupted, type Seen } from './seen.ts'
import type { Made } from './standing.ts'
import type { Pair, Ran, Side } from './versus.ts'
import type { State } from './world.ts'

/** What the rig leaves of one side of one task. */
type Left = Readonly<{
  run: string
  seconds?: number
  fault?: string
  start: State
  end: State
  verdict: Readonly<{ compliant: boolean }>
  seen: Seen
}>
export type Came = Readonly<{ attempt: number; order: readonly Side[]; dropped?: string }>
export type Told = Pair & Readonly<{ split: string }>
export type Results = Readonly<{
  pairs: readonly Told[]
  dropped: readonly Readonly<{ task: string; split: string; repeat: number; why: string }>[]
}>

const read = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T

/** The checks that were wrong, and the tasks as they are now. */
export type Again = Readonly<{ rulings: Rulings; tasks: Made['tasks'] }>

function verdictIn(left: Left, task: string, again: Again | undefined): Left['verdict'] {
  const ruling = again?.rulings[task]
  if (again === undefined || ruling === undefined) return left.verdict
  const now = again.tasks.get(task)
  if (now === undefined || 'lacks' in now) throw new Error(`nothing to judge ${task} by`)
  return judgedAgain(now, ruling, left)
}

/** Every pair a series left in `directory`, with what our own sets know of its task. */
export function resultsIn(directory: string, sets: Sets, again?: Again): Results {
  const known = new Map(
    [...(sets['public-short'] ?? []), ...(sets['public-long'] ?? [])].map(row => [row.id, row]),
  )
  const spent = Map.groupBy(
    readFileSync(join(directory, 'ledger.jsonl'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map(line => JSON.parse(line) as Spent),
    line => line.run,
  )
  const ranIn = (place: string, task: string): Ran => {
    const left = read<Left>(join(place, 'record.json'))
    const lines = spent.get(left.run) ?? []
    return {
      isDone: left.fault === undefined && verdictIn(left, task, again).compliant,
      isUninterrupted: !isInterrupted(left.seen),
      isUnseen: !isDisturbed(left.seen),
      seconds: left.seconds ?? 0,
      dollars: lines.reduce((total, line) => total + line.counted, 0),
      asks: lines.length,
    }
  }
  const all = readdirSync(directory)
    .filter(name => /^\d+$/u.test(name))
    .flatMap(pass =>
      readdirSync(join(directory, pass))
        .filter(task => existsSync(join(directory, pass, task, 'came.json')))
        .map(task => {
          const row = known.get(task)
          if (row === undefined) throw new Error(`${task} is in none of our sets`)
          const place = join(directory, pass, task)
          const { dropped } = read<Came>(join(place, 'came.json'))
          const which = { task, split: row.split, repeat: Number(pass) }
          return { place, dropped, which, more: { family: row.family, source: row.source } }
        }),
    )
  return {
    dropped: all.flatMap(({ dropped, which }) =>
      dropped === undefined ? [] : [{ ...which, why: dropped }],
    ),
    pairs: all.flatMap(({ dropped, which, more, place }) =>
      dropped === undefined
        ? [
            {
              ...which,
              ...more,
              ours: ranIn(join(place, 'ours'), which.task),
              theirs: ranIn(join(place, 'theirs'), which.task),
            },
          ]
        : [],
    ),
  }
}
