import {
  TURNS,
  turnsModel,
  type Line,
  type OfLine,
  type OfPlace,
  type Turns,
} from './turns-world.ts'
import { SOME_GONE } from './turns-plans.ts'

const model = turnsModel(SOME_GONE)
let turns: Turns = TURNS

export const doOfLine = (line: Line, act: OfLine) => {
  turns = model.ofLine(turns, line, act)
}
export const doOfPlace = (act: OfPlace) => {
  turns = model.ofPlace(turns, act)
}

export const invEveryoneGetsATurn = () => model.broken(turns) === ''
