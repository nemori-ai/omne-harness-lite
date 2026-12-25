// FV-4, FV-9 and FV-10 while others write the file twice, before and after the person was shown an overlap.
import { bounds } from './draft-model.ts'

bounds.writes = 2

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
  invDraftStays,
  invNothingUnseenVanishes,
  invAsksOnlyOnOverlap,
  invNoLateSave,
} from './draft-model.ts'
