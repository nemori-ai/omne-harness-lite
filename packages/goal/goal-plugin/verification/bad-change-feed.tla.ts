import { createGoalChangePublisher } from '../src/changes.ts'

/** Two watchers over two sessions of one tenant and one of another: each hears exactly what was written where it watches, and the end once. */
type Place = readonly [tenant: string, session: string]
const PLACES: readonly Place[] = [
  ['t1', 's1'],
  ['t1', 's2'],
  ['t2', 's1'],
]
type Step =
  | Readonly<{ kind: 'watch'; who: 0 | 1; place: 0 | 1 | 2 }>
  | Readonly<{ kind: 'leave'; who: 0 | 1 }>
  | Readonly<{ kind: 'write'; place: 0 | 1 | 2 }>
  | Readonly<{ kind: 'elsewhere'; tenant: 't1' | 't2' }>
  | Readonly<{ kind: 'close' }>

let steps: Step[] = []
const LONGEST = 4
let watching = [false, false]
let over = false
const take = (step: Step) => {
  if (steps.length < LONGEST && !over) steps = [...steps, step]
}
export const doWatch = (who: 0 | 1, place: 0 | 1 | 2) => {
  if (watching[who] || steps.length === LONGEST) return
  take({ kind: 'watch', who, place })
  watching = watching.map((on, at) => on || at === who)
}
/** Leaving again after having left is allowed, and takes nobody else away. */
export const doLeave = (who: 0 | 1) => {
  if (steps.at(-1)?.kind === 'leave' || steps.length === LONGEST) return
  take({ kind: 'leave', who })
  watching = watching.map((on, at) => on && at !== who)
}
/** With nobody watching a write is heard by nobody, whatever comes after. */
export const doWrite = (place: 0 | 1 | 2) => {
  if (watching.some(Boolean)) take({ kind: 'write', place })
}
export const doWriteElsewhere = (tenant: 't1' | 't2') => {
  if (watching.some(Boolean)) take({ kind: 'elsewhere', tenant })
}
export const doClose = () => {
  if (steps.length === LONGEST) return
  take({ kind: 'close' })
  over = true
}

/** The feed itself, run over the steps so far, beside what each watcher should have heard. */
function replayed(): readonly [heard: string, due: string] {
  const feed = createGoalChangePublisher()
  const heard = [0, 0]
  const ended = [0, 0]
  const due = [0, 0]
  const dueEnd = [0, 0]
  const at: (Place | null)[] = [null, null]
  const leave: (() => void)[] = [() => {}, () => {}]
  let closed = false
  for (const step of steps) {
    if (step.kind === 'watch') {
      if (at[step.who] !== null || closed) continue
      const [tenant, session] = PLACES[step.place]!
      at[step.who] = PLACES[step.place]!
      leave[step.who] = feed.subscribe(tenant, session, {
        changed: () => void (heard[step.who]! += 1),
        closed: () => void (ended[step.who]! += 1),
      })
    } else if (step.kind === 'leave') {
      leave[step.who]!()
      at[step.who] = null
    } else if (step.kind === 'close') {
      feed.close()
      for (const who of [0, 1]) if (at[who] !== null) dueEnd[who]! += 1
      at.fill(null)
      closed = true
    } else {
      const here = (place: Place | null) =>
        place !== null &&
        (step.kind === 'write'
          ? place[0] === PLACES[step.place]![0] && place[1] === PLACES[step.place]![1]
          : place[0] === step.tenant)
      if (step.kind === 'write') feed.changed(...PLACES[step.place]!)
      else feed.changed(step.tenant, 's1') // The fault: another process wrote, and only one session of the tenant is told.
      for (const who of [0, 1]) if (here(at[who]!)) due[who]! += 1
    }
  }
  return [JSON.stringify([heard, ended]), JSON.stringify([due, dueEnd])]
}
export const invEachHearsWhatIsDue = () => {
  const [heard, due] = replayed()
  return heard === due
}
