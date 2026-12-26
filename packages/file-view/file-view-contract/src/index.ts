export {
  bytesAreText,
  bytesOf,
  contentOf,
  digestOf,
  SNIFFED_BYTES,
  type FileContent,
} from './content.ts'
export type { DraftEvent, DraftStep, DraftTodo, LookAnswer } from './draft-events.ts'
export type {
  CleanFile,
  DraftedFile,
  DraftNotes,
  FileDraft,
  FileVersion,
  JustSaved,
  Leftover,
  LineOverlap,
  LostLines,
  OthersChange,
  OverlappingFile,
  Overlaps,
  Said,
  SavingFile,
  TakenOut,
  UnsureFile,
} from './draft-state.ts'
export { shownContent } from './draft-work.ts'
export { chooseSide, openedFile, ownLines, putFile, stepDraft } from './file-draft.ts'
export type { MergeAnswer, MergeChange, MergePlace, MergeRequest } from './merging.ts'
export type { SaveAnswer, SaveOutcome, SaveRequest, SetAside, SettledSave } from './saving.ts'
export type {
  BesideAnswer,
  ElsewhereAnswer,
  FileRange,
  FileSource,
  SourceAccess,
  SourceFacts,
  SourceNews,
  SourceRead,
} from './source.ts'
export {
  FILE_VIEW_PROVIDER,
  fileSavingSettings,
  MOST_WRITES_ITEM,
  mostWritesOf,
} from './saving-settings.ts'
export { reopened, storedDraft, type StoredDraft } from './stored-draft.ts'
export { wayToKeep, type WayToKeep } from './way-to-keep.ts'
export { textEdits, type TextEdit, type TextPosition } from './text-edits.ts'
export { hasEnding, pickKeysOf, VIEW_KEY, viewKeysOf, type NamedFile } from './view-keys.ts'
export {
  AS_TEXT,
  candidatesOf,
  chooseView,
  goOn,
  pickFor,
  readPicks,
  sameView,
  writtenPicks,
  type Choosing,
  type Going,
  type OfferedView,
  type PickedViews,
  type ViewName,
} from './choosing.ts'
