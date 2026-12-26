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

/** What is in front of the person on a surface: one file, and what they chose in it. */
export type SurfaceSeen = Readonly<{
  mention: FileMention
  version: string
  chosen: SeenFile['chosen']
}>

/** A tab that is no file: whoever opens it draws it. Opened again by the same identity, it is the same tab. */
export type PreviewSurface = Readonly<{
  identity: string
  title: string
  /** Where it is from, told when another tab has its title. */
  origin: string
  draw: () => ReactNode
  seen: Readonly<{
    /** The same object until something in it changes. */
    read: () => SurfaceSeen | null
    watch: (listener: () => void) => () => void
  }>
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

export type Previewed = PreviewFile | PreviewSurface
export const isSurface = (shown: Previewed): shown is PreviewSurface => 'draw' in shown

/** Shows a file, or a surface, in the preview of one session, whoever it is from; not once a person has left that session. */
export type ShowInSession = (shown: Previewed) => 'opened' | 'left'

/** The way into the session that is open now; null while none is. */
export type SessionPreview = Readonly<{ here: () => ShowInSession | null }>

export class PreviewDoor implements SessionPreview {
  #open: ((shown: Previewed) => void) | null = null

  attach(open: (shown: Previewed) => void): () => void {
    this.#open = open
    return () => {
      if (this.#open === open) this.#open = null
    }
  }

  readonly here: SessionPreview['here'] = () => {
    const open = this.#open
    if (open === null) return null
    return shown => {
      if (this.#open !== open) return 'left'
      open(shown)
      return 'opened'
    }
  }
}
