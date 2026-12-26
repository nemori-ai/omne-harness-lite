import type { ReactNode } from 'react'
import type { FileRange } from '@omne-harness/file-view-contract'

/** Prints a reading copy to PDF. Only the save dialog chooses a destination. */
export type PrintDocument = (
  document: Readonly<{ displayName: string; html: string }>,
) => Promise<
  Readonly<{ kind: 'saved' } | { kind: 'cancelled' } | { kind: 'failed'; reason: string }>
>

/** Draws a document running apart from the app; `scope` keeps what it stores to itself. */
export type RunDocument = (
  document: Readonly<{ html: string; name: string; scope: string }>,
) => ReactNode

/** Where the host serves pdf.js's character maps and standard fonts, for PDFs that do not embed their fonts. */
export type PdfData = Readonly<{ cMapUrl: string; standardFontDataUrl: string }>

/** An address of this window alone, read a part at a time; null where none can be had now. `ready`: it can be played from.
 * `arrived`: what was asked for last came. A player with nothing cannot tell that from what it cannot play. */
export type AddressOf = (
  played: Readonly<{
    mediaType: string
    bytes: number
    read: (range: FileRange) => Promise<Uint8Array | null>
  }>,
) => Readonly<{
  url: string
  ready: Promise<boolean>
  arrived: () => Promise<boolean>
  close: () => void
}> | null

/** What the host can do for a view. An ability it lacks is a control that is not drawn. */
export type FileViewHost = Readonly<{
  printDocument?: PrintDocument
  runDocument?: RunDocument
  pdfData?: PdfData
  addressOf?: AddressOf
}>

export type AsleepPlugin = Readonly<{ name: string }> &
  (
    | Readonly<{ kind: 'loading' }>
    | Readonly<{ kind: 'disabled' }>
    | Readonly<{ kind: 'failed'; reason: string | null }>
  )

export type AsleepRead = Readonly<{
  plugins: readonly AsleepPlugin[]
  rest: 'known' | 'reading' | 'unread'
}>

export type AsleepPlugins = Readonly<{
  watch: (listener: () => void) => () => void
  on: (point: string, keys: readonly string[]) => AsleepRead
}>
