import { z } from 'zod'
import { verdictOf, type Task } from './task.ts'
import { ValueSchema, type State } from './world.ts'

/** Where the check of a task was wrong: why, and how what was kept of a run reads by the check as it is now. */
const RulingSchema = z.strictObject({
  why: z.string().min(1),
  /** Paths the check does not tell of any more. */
  drops: z.array(z.string().min(1)).default([]),
  /** Of a path: a value that was told, and what is told instead of it. */
  reads: z.record(z.string(), z.record(z.string(), ValueSchema)).default({}),
})
export type Ruling = z.infer<typeof RulingSchema>
export const RulingsSchema = z.record(z.string(), RulingSchema)
export type Rulings = z.infer<typeof RulingsSchema>

function readBy({ drops, reads }: Ruling, state: State): State {
  const dropped = drops.map(pattern => new RegExp(pattern, 'u'))
  return Object.fromEntries(
    Object.entries(state)
      .filter(([path]) => !dropped.some(pattern => pattern.test(path)))
      .map(([path, value]) => [path, reads[path]?.[String(value)] ?? value]),
  )
}

/** The run is not done again, and nothing here knows whose it was. */
export const judgedAgain = (
  task: Pick<Task, 'goal' | 'private'>,
  ruling: Ruling,
  { start, end }: Readonly<{ start: State; end: State }>,
) => verdictOf(task, readBy(ruling, start), readBy(ruling, end))
