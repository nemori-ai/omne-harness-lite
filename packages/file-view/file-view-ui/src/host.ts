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

/** An address of this window alone that reads a part of a file when a part of it is asked for. */
export type AddressOf = (
  played: Readonly<{
    mediaType: string
    bytes: number
    read: (range: FileRange) => Promise<Uint8Array | null>
  }>,
) => Readonly<{ url: string; close: () => void }>

/** What the host can do for a view. An ability it lacks is a control that is not drawn. */
export type FileViewHost = Readonly<{
  printDocument?: PrintDocument
  runDocument?: RunDocument
  pdfData?: PdfData
  addressOf?: AddressOf
}>

/** A plugin the tenant holds that would draw this kind of file, and why it does not now. */
export type AsleepPlugin = Readonly<{ name: string }> &
  (
    | Readonly<{ kind: 'loading' }>
    | Readonly<{ kind: 'disabled' }>
    | Readonly<{ kind: 'failed'; reason: string | null }>
  )

/** `rest`: whether these are all there are, or that is still being read, or cannot be. */
export type AsleepRead = Readonly<{
  plugins: readonly AsleepPlugin[]
  rest: 'known' | 'reading' | 'unread'
}>

export type AsleepPlugins = Readonly<{
  watch: (listener: () => void) => () => void
  on: (point: string, keys: readonly string[]) => AsleepRead
}>
