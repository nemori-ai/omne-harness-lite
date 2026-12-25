// A draft that forgets which lines a save took out says that it is saved when they are back: it has to be found out.
import { forgetsWhatWasTakenOut } from '../src/testing/broken-steps.ts'
import { bounds, reducer } from './draft-model.ts'

bounds.tells = true
reducer.step = forgetsWhatWasTakenOut

export {
  othersWriteFirst,
  othersWriteSecond,
  othersPutBack,
  newsComes,
  personTypes,
  personTakesOut,
  personSaves,
  saveArrives,
  answerComes,
  personKeepsOwn,
  invSavedIsThere,
} from './draft-model.ts'
