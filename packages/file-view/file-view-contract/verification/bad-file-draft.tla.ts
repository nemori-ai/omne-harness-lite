// A merge that settles an overlap for the draft without a word has to be found out: FV-9.
import { bounds } from './draft-model.ts'

bounds.settles = true

export {
  othersWriteFirst,
  othersWriteSecond,
  newsComes,
  personTypes,
  personSaves,
  saveArrives,
  answerComes,
  personKeepsOwn,
  personTakesTheirs,
  invNothingUnseenVanishes,
} from './draft-model.ts'
