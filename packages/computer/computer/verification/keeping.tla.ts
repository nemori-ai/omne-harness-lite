import {
  isThere,
  keepingOf,
  NO_ROW,
  stepKeeping,
  type Keeping,
  type KeepingEvent,
} from '../src/keeping.ts'

type Row = 'null' | 'mine' | 'theirs'
/** What the disk has in truth, and what is on its way there. */
let disk: Row = NO_ROW
let writing: Row | 'none' = 'none'
let waits = false
let state: Keeping = keepingOf(NO_ROW)
let two = false
let steps = 0

function apply(event: KeepingEvent) {
  const next = stepKeeping(state, event)
  state = next.state
  if (next.effect?.do === 'write') {
    two ||= writing !== 'none'
    writing = next.effect.row as Row
  }
  if (next.effect?.do === 'wait') waits = true
}
const take = () => {
  if (steps >= 9) return false
  steps += 1
  return true
}

export const doWant = (row: Row) => {
  if (state.wanted !== row && take()) apply({ kind: 'want', row })
}
/** `lost`: it was done, and the answer did not come. */
export const doWriteSettles = (how: 'well' | 'failed' | 'lost') => {
  if (writing === 'none' || !take()) return
  if (how !== 'failed') disk = writing
  writing = 'none'
  apply({ kind: 'wrote', well: how === 'well' })
}
export const doAgain = () => {
  if (!waits || !take()) return
  waits = false
  apply({ kind: 'again' })
}

export const invOneWriteAtATime = () => !two
export const invWhatIsSaidToBeThereIsThere = () => !isThere(state) || disk === state.wanted
export const invWhatIsNotThereIsOnItsWay = () => isThere(state) || writing !== 'none' || waits
