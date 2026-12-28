import {
  TURNS,
  turnsModel,
  type Line,
  type OfLine,
  type OfPlace,
  type Turns,
} from './turns-world.ts'
import { ONE_STUCK } from './turns-plans.ts'

const model = turnsModel(ONE_STUCK)
let turns: Turns = TURNS

export const doOfLine = (line: Line, act: OfLine) => {
  turns = model.ofLine(turns, line, act)
}
export const doOfPlace = (act: OfPlace) => {
  turns = model.ofPlace(turns, act)
}

export const invEveryoneGetsATurn = () => model.broken(turns) === ''
