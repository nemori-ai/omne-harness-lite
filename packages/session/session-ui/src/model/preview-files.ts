import type { FileSource } from '@omne-harness/file-view-contract'
import type { ReactNode } from 'react'

/** A file to see, what its owner offers for it, such as a way to keep the original, and what it asks the person. */
export type PreviewFile = Readonly<{
  source: FileSource
  actions?: ReactNode
  ask?: ReactNode
  mention?: () => FileMention | null
}>

export type FileMention = Readonly<{
  source: string
  identity: string
  shown: string
  within?: string | null
}>

export type SeenFile = Readonly<{
  identity: string
  version: string
  isDrafted: boolean
  chosen: Readonly<{
    text: string
    lines?: Readonly<{ from: number; to: number }>
    place?: string
    isDrafted: boolean
  }> | null
}>

/** Makes a source of a file block of a message; null when the block names no file it knows. */
export type FileSources = Readonly<{
  of: (
    asked: Readonly<{
      tenant: string
      content: unknown
      delivered: boolean
      openBeside: NonNullable<FileSource['openBeside']>
    }>,
  ) => PreviewFile | null
}>

/** Which files have changes that are not saved. `only-here`: this device did not take them. `kept` waits for it to tell. */
export type DraftMarks = Readonly<{
  /** By the identity of their source. The same map until something in it changes. */
  read: () => ReadonlyMap<string, 'drafted' | 'only-here'>
  watch: (listener: () => void) => () => void
  kept: (identity: string) => Promise<boolean>
}>

export type DrawnFile = PreviewFile &
  Readonly<{
    openWeb: (url: string) => void
    moved: (to: FileSource) => void
    point?: ((seen: SeenFile) => void) | undefined
    goTo?: Readonly<{ from: number; to: number; turn: object }>
  }>

export type FileViewer = Readonly<{
  draw: (file: DrawnFile) => ReactNode
  drafts: DraftMarks
  front?: Readonly<{
    read: () => SeenFile | null
    watch: (listener: () => void) => () => void
  }>
}>

/** Shows a file in the preview of one session, whoever the file is from; not once a person has left that session. */
export type ShowInSession = (file: PreviewFile) => 'opened' | 'left'

/** The way into the session that is open now; null while none is. */
export type SessionPreview = Readonly<{ here: () => ShowInSession | null }>

export class PreviewDoor implements SessionPreview {
  #open: ((file: PreviewFile) => void) | null = null

  attach(open: (file: PreviewFile) => void): () => void {
    this.#open = open
    return () => {
      if (this.#open === open) this.#open = null
    }
  }

  readonly here: SessionPreview['here'] = () => {
    const open = this.#open
    if (open === null) return null
    return file => {
      if (this.#open !== open) return 'left'
      open(file)
      return 'opened'
    }
  }
}
