import type { FileSource } from '@omne-harness/file-view-contract'
import type { ReactNode } from 'react'

/** A file to see, and what its owner offers for it, such as a way to keep the original. */
export type PreviewFile = Readonly<{ source: FileSource; actions?: ReactNode }>

/** Makes a source of a file block of a message; null when the block names no file it knows. */
export type FileSources = Readonly<{
  of: (
    asked: Readonly<{
      tenant: string
      content: unknown
      /** Whether the agent delivered it in this session; otherwise a person attached it. */
      delivered: boolean
      openBeside: NonNullable<FileSource['openBeside']>
    }>,
  ) => PreviewFile | null
}>

export type FileViewer = Readonly<{
  draw: (file: PreviewFile & Readonly<{ openWeb: (url: string) => void }>) => ReactNode
}>

/** Opens a file in the preview of the open session, whoever the file is from. */
export type SessionPreview = Readonly<{ open: (file: PreviewFile) => 'opened' | 'no-session' }>

/** The way in from other modules: it leads to the session that is open, or nowhere. */
export class PreviewDoor implements SessionPreview {
  #open: ((file: PreviewFile) => void) | null = null

  attach(open: (file: PreviewFile) => void): () => void {
    this.#open = open
    return () => {
      if (this.#open === open) this.#open = null
    }
  }

  readonly open: SessionPreview['open'] = file => {
    if (this.#open === null) return 'no-session'
    this.#open(file)
    return 'opened'
  }
}
