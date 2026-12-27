import type { Access } from '@omne-harness/legal-identity'
import type {
  ContentsAnswer,
  ContentsAt,
  FileAt,
  FileLooked,
  FileMark,
  FilePart,
  FileRange,
  FileSought,
  FileThing,
  FilesAnswer,
  FilesFindAsked,
  FilesFound,
  FilesListAsked,
  FilesPage,
  RelativePath,
} from './files.ts'
import type {
  ContentsWrite,
  ContentsWritten,
  InstanceAt,
  OverwrittenHere,
  OverwrittenPart,
  WorkspaceFileWrites,
} from './file-writes.ts'

/** Reads and writes below a root it holds to its identity, and judges no permission. Given by whoever can reach the files. */
export interface WorkspaceContents {
  list(
    at: ContentsAt,
    asked: Readonly<{ after?: string; limit: number }>,
  ): Promise<ContentsAnswer<FilesPage>>
  look(at: ContentsAt): Promise<ContentsAnswer<FileLooked>>
  /** What is there, and no more: nothing is opened. `isBarred`: a file that no file tool would read. */
  stat(at: ContentsAt): Promise<ContentsAnswer<FileThing & Readonly<{ isBarred?: boolean }>>>
  /** The path as the disk has it, which may take several spellings for one name. What is not there, or is a link, keeps the name it was asked by below the last directory that is. */
  spelled(at: ContentsAt): Promise<ContentsAnswer<RelativePath>>
  seek(at: ContentsAt, mark: FileMark): Promise<ContentsAnswer<FileSought>>
  read(at: ContentsAt, range: FileRange, signal?: AbortSignal): Promise<ContentsAnswer<FilePart>>
  /** `without`: directories that are not looked in, for one who is not to know of what is there; what is kept of git is left out as well then, `everything` or not. */
  find(
    at: ContentsAt,
    asked: FilesFindAsked & Readonly<{ limit: number; without?: readonly RelativePath[] }>,
  ): Promise<ContentsAnswer<FilesFound>>
  write(at: ContentsAt, asked: ContentsWrite): Promise<ContentsWritten>
  /** What was put aside of the files below the root from that moment on, whoever wrote over it, the earliest first. */
  overwrittenSince(
    at: Omit<ContentsAt, 'path'>,
    ms: number,
  ): Promise<ContentsAnswer<readonly OverwrittenHere[]>>
  readOverwritten(
    at: Omit<ContentsAt, 'path'>,
    id: string,
    range: FileRange,
  ): Promise<ContentsAnswer<OverwrittenPart>>
}

/** The files of an instance, the attachment verified again at every call. A text that is no path is refused. */
export interface WorkspaceFiles<P> extends WorkspaceFileWrites<P> {
  list(access: Access<P>, at: FileAt, asked?: FilesListAsked): Promise<FilesAnswer<FilesPage>>
  look(access: Access<P>, at: FileAt): Promise<FilesAnswer<FileLooked>>
  seek(access: Access<P>, at: FileAt, mark: FileMark): Promise<FilesAnswer<FileSought>>
  read(
    access: Access<P>,
    at: FileAt,
    range?: Partial<FileRange>,
    signal?: AbortSignal,
  ): Promise<FilesAnswer<FilePart>>
  find(access: Access<P>, at: FileAt, asked: FilesFindAsked): Promise<FilesAnswer<FilesFound>>
  readOverwritten(
    access: Access<P>,
    at: InstanceAt,
    id: string,
    range?: Partial<FileRange>,
  ): Promise<FilesAnswer<OverwrittenPart>>
}
