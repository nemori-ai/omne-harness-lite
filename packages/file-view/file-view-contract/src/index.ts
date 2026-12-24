export { bytesOf, contentOf, type FileContent } from './content.ts'
export type { DraftEvent, DraftStep, DraftTodo, LookAnswer } from './draft-events.ts'
export type {
  CleanFile,
  DraftedFile,
  DraftNotes,
  FileDraft,
  FileVersion,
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
export { chooseSide, openedFile, ownLines, stepDraft } from './file-draft.ts'
export type { LineSpan } from './lines.ts'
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
export { reopened, storedDraft, type StoredDraft } from './stored-draft.ts'
export { wayToKeep, type WayToKeep } from './way-to-keep.ts'
export { textEdits, type TextEdit, type TextPosition } from './text-edits.ts'
