import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import type { Sets } from './audit.ts'
import { unpack } from './pack.ts'
import { defectsIn, LackingSchema, TaskSchema, type Lacking, type Task } from './task.ts'
import { StateSchema } from './world.ts'

/** What is left of one proof in a guest. */
export const ProvedSchema = z.strictObject({
  id: z.string(),
  defects: z.array(z.string()),
  proof: z.strictObject({
    start: StateSchema,
    steps: z.array(StateSchema),
    harms: z.array(z.strictObject({ before: StateSchema, after: StateSchema })),
  }),
})
export type Proved = z.infer<typeof ProvedSchema>

export type Made = Readonly<{
  tasks: ReadonlyMap<string, Task | Lacking>
  proofs: ReadonlyMap<string, Proved>
}>
export type Standing = Readonly<{
  id: string
  set: 'public-short' | 'public-long'
  source: string
  split: string
  stands: 'sound' | 'cannot be run' | 'not sound' | 'not made'
  why: string
}>

function standsOf(id: string, { tasks, proofs }: Made): Pick<Standing, 'stands' | 'why'> {
  const [task, proved] = [tasks.get(id), proofs.get(id)]
  if (task !== undefined && 'lacks' in task) return { stands: 'cannot be run', why: task.lacks }
  if (proved === undefined)
    return { stands: 'not made', why: task === undefined ? 'no task' : 'never proved' }
  // A task may have been written anew after it was proved: what the guest told is judged again by the task as it is now.
  const defects = [
    ...new Set([...proved.defects, ...(task === undefined ? [] : defectsIn(task, proved.proof))]),
  ]
  return { stands: defects.length === 0 ? 'sound' : 'not sound', why: defects.join('; ') }
}

/** Every public task we said we take, each with what became of it. None is left out. */
export const standingsOf = (sets: Sets, made: Made): readonly Standing[] =>
  (['public-short', 'public-long'] as const).flatMap(set =>
    (sets[set] ?? [])
      .filter(row => row.take)
      .map(({ id, source, split }) => ({ id, set, source, split, ...standsOf(id, made) })),
  )

const read = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'))

/** The tasks and proofs of packed data, wherever in its archives they lie. */
export function madeIn(data: string): Made {
  const place = mkdtempSync(join(tmpdir(), 'bench-tasks-'))
  try {
    for (const name of readdirSync(join(data, 'tasks')).filter(one => one.endsWith('.tar.gz')))
      unpack(join(data, 'tasks', name), place)
    const found = readdirSync(place, { recursive: true, encoding: 'utf8' })
    const each = (end: string): readonly unknown[] =>
      found.filter(name => name.endsWith(end)).map(name => read(join(place, name)))
    return {
      tasks: new Map(
        each('.task.json').map(said => {
          const lacking = LackingSchema.safeParse(said)
          const task = lacking.success ? lacking.data : TaskSchema.parse(said)
          return [task.id, task]
        }),
      ),
      proofs: new Map(
        each('.proof.json').map(said => {
          const proved = ProvedSchema.parse(said)
          return [proved.id, proved]
        }),
      ),
    }
  } finally {
    rmSync(place, { recursive: true, force: true })
  }
}
