import {
  TURNS,
  turnsModel,
  type Line,
  type OfLine,
  type OfPlace,
  type Turns,
} from './turns-world.ts'
import { LONG_AMONG_SHORT } from './turns-plans.ts'

const model = turnsModel(LONG_AMONG_SHORT)
let turns: Turns = TURNS

export const doOfLine = (line: Line, act: OfLine) => {
  turns = model.ofLine(turns, line, act)
}
export const doOfPlace = (act: OfPlace) => {
  turns = model.ofPlace(turns, act)
}

export const invEveryoneGetsATurn = () => model.broken(turns) === ''
