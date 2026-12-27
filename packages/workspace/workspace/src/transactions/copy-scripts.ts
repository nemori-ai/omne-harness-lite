import type { CopyScriptName, CopyScripts } from '../copy-store.ts'
import type { WorkspaceTxn } from '../txn.ts'
import {
  beginCopy,
  changeBase,
  clearedCopy,
  closeCopy,
  copyBuilt,
  lastOfCopy,
  letGo,
} from './copies.ts'
import {
  askForLanding,
  askForUndoing,
  callAway,
  checkEnded,
  endOfLanding,
  endOfUndoing,
  holdsLetGo,
  nextTurn,
  noteTaking,
  noteWork,
  recordWork,
  sendBackToAgent,
  takenIn,
  tellingTaken,
  wantCheck,
} from './landing.ts'

export const COPY_SCRIPTS: {
  readonly [N in CopyScriptName]: (
    txn: WorkspaceTxn,
    command: CopyScripts[N][0],
  ) => CopyScripts[N][1]
} = {
  'begin-copy': beginCopy,
  'copy-built': copyBuilt,
  'close-copy': closeCopy,
  'copy-last': lastOfCopy,
  'copy-cleared': clearedCopy,
  'change-base': changeBase,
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
  'send-back': sendBackToAgent,
  'end-landing': endOfLanding,
  'ask-to-undo': askForUndoing,
  'end-undoing': endOfUndoing,
  'let-go': letGo,
  'telling-taken': tellingTaken,
}
