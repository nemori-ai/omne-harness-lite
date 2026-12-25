// A draft that says both are there because something of the others came in has to be found out.
import { claimsBothOnceMerged } from '../src/testing/broken-steps.ts'
import { bounds, reducer } from './draft-model.ts'

bounds.writes = 2
bounds.tells = true
reducer.step = claimsBothOnceMerged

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
  invBothAreThere,
} from './draft-model.ts'
