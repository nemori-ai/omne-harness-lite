// A draft that takes silence for a failed save may send another while the first is on its way: FV-6 has to find it out.
import { givesUpInSilence } from '../src/testing/broken-steps.ts'
import { reducer } from './draft-model.ts'

reducer.step = givesUpInSilence

export {
  othersWriteSecond,
  newsComes,
  personTypes,
  personSaves,
  saveArrives,
  answerComes,
  answerIsLost,
  invNoLateSave,
} from './draft-model.ts'
