// A draft that asks the person where only one side changed something: FV-10 has to find it out.
import { asksOnceMerged } from '../src/testing/broken-steps.ts'
import { reducer } from './draft-model.ts'

reducer.step = asksOnceMerged

export {
  othersWriteFirst,
  othersWriteSecond,
  newsComes,
  personTypes,
  personSaves,
  saveArrives,
  answerComes,
  invAsksOnlyOnOverlap,
} from './draft-model.ts'
