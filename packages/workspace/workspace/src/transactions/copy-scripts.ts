import type { CopyScriptName, CopyScripts } from '../copy-store.ts'
import type { WorkspaceTxn } from '../txn.ts'
import {
  beginCopy,
  closeCopy,
  copyGoing,
  copyWent,
  copyBuilt,
  letGo,
  roundBegins,
  takeInEarly,
  tookIn,
} from './copies.ts'
import { bringBack, cameBack, continueCopy, goBack } from './coming-back.ts'
import {
  askForLanding,
  callAway,
  checkEnded,
  endOfLanding,
  holdsLetGo,
  letLand,
  nextTurn,
  noteTaking,
  noteWork,
  recordWork,
  sayOfLanding,
  sendBackToAgent,
  takenIn,
  wantCheck,
} from './landing.ts'
import {
  askForUndoing,
  endOfUndoing,
  noteSortedOut,
  sortOut,
  wordGoing,
  wordTaken,
} from './undoing.ts'

export const COPY_SCRIPTS: {
  readonly [N in CopyScriptName]: (
    txn: WorkspaceTxn,
    command: CopyScripts[N][0],
  ) => CopyScripts[N][1]
} = {
  'begin-copy': beginCopy,
  'copy-built': copyBuilt,
  'close-copy': closeCopy,
  'copy-going': copyGoing,
  'copy-went': copyWent,
  'bring-back': bringBack,
  'came-back': cameBack,
  'go-back': goBack,
  'continue-copy': continueCopy,
  'round-begins': roundBegins,
  'take-in': takeInEarly,
  'took-in': tookIn,
  'ask-to-land': askForLanding,
  'call-away': callAway,
  'next-turn': nextTurn,
  'holds-let-go': holdsLetGo,
  'want-check': wantCheck,
  'check-ended': checkEnded,
  'note-taking': noteTaking,
  'taken-in': takenIn,
  'record-work': recordWork,
  'note-work': noteWork,
  'say-of-landing': sayOfLanding,
  'let-land': letLand,
  'send-back': sendBackToAgent,
  'end-landing': endOfLanding,
  'ask-to-undo': askForUndoing,
  'end-undoing': endOfUndoing,
  'sorted-out': noteSortedOut,
  'let-go': letGo,
  'sort-out': sortOut,
  'word-going': wordGoing,
  'word-taken': wordTaken,
}
