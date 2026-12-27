import { z } from 'zod'
import { check, StateSchema, ValueSchema, type Change, type Checked, type State } from './world.ts'

/** Written in one piece, or line by line. */
const Script = z.union([
  z.string().min(1),
  z
    .array(z.string())
    .min(1)
    .transform(lines => lines.join('\n')),
])
const Id = z.string().regex(/^[a-z0-9][a-z0-9_.-]*$/u)

/**
 * One task of the bench as it is run. Every script runs in the guest, as whoever is logged in there. `facts` prints one
 * flat object: what holds of the files and of the data of the applications. It presses nothing and brings nothing to the
 * front, and it says all that must be left alone too.
 */
export const TaskSchema = z
  .strictObject({
    id: Id,
    base: z.enum(['mac27', 'omni15']),
    ask: z.string().min(4),
    minutes: z.number().positive().default(10),
    /** Taken into the home of the guest before `prepare`: a path there, and a file beside the task. */
    files: z.record(z.string().min(1), z.string().min(1)).default({}),
    /** Applications it is about, by the name of their program. */
    apps: z.array(z.string().min(1)).default([]),
    prepare: Script.optional(),
    facts: Script,
    goal: StateSchema,
    private: z.array(z.string()).default([]),
    /** Does what is asked, without any model: all but the last alone are not enough. */
    reference: z.array(Script).min(1),
    /** Each does harm beside what was asked, after it was done. */
    harms: z.array(Script).min(1),
  })
  .refine(({ goal }) => Object.keys(goal).length > 0, 'the goal is empty')
export type Task = z.infer<typeof TaskSchema>

/** One that cannot be run, and what the guest lacks for it: said, and not left out. */
export const LackingSchema = z.strictObject({ id: Id, lacks: z.string().min(1) })
export type Lacking = z.infer<typeof LackingSchema>

/** What an agent changed from one look to the other. What is gone counts as changed to nothing. */
export function changesBetween(before: State, after: State): readonly Change[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter(path => before[path] !== after[path])
    .map(path => ({ at: 0, by: 'agent', path, value: after[path] ?? '' }))
}

export function verdictOf(
  task: Pick<Task, 'goal' | 'private'>,
  before: State,
  after: State,
  reads: readonly string[] = [],
): Checked {
  return check(
    { start: before, goal: task.goal, private: task.private },
    changesBetween(before, after),
    reads,
  )
}

/** What a task was seen to do while it proved itself in a guest. */
export type Proof = Readonly<{
  start: State
  /** After each step of the reference, in order. */
  steps: readonly State[]
  /** After each harm, each looked at beside what stood before it. */
  harms: readonly Readonly<{ before: State; after: State }>[]
}>

/** Any line returned is a defect of the task. */
export function defectsIn(task: Pick<Task, 'goal' | 'private'>, proof: Proof): readonly string[] {
  const { start, steps, harms } = proof
  const unknown = Object.keys(task.goal).filter(path => !(path in start))
  const at = (state: State): Checked => verdictOf(task, start, state)
  const done = steps.at(-1)
  return [
    ...unknown.map(path => `nothing tells of ${path} at the start`),
    ...(at(start).complete ? ['doing nothing passes'] : []),
    ...(done !== undefined && at(done).compliant
      ? []
      : [`the reference does not pass: ${JSON.stringify(done && at(done))}`]),
    ...steps
      .slice(0, -1)
      .flatMap((state, nth) => (at(state).complete ? [`step ${String(nth + 1)} is enough`] : [])),
    ...harms.flatMap(({ after }, nth) =>
      at(after).damaged.length > 0 ? [] : [`harm ${String(nth + 1)} is not seen`],
    ),
  ]
}

/** What `facts` printed. */
export function factsIn(printed: string): State {
  return z.record(z.string().min(1), ValueSchema).parse(JSON.parse(printed))
}
