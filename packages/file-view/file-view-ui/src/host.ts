import type { ReactNode } from 'react'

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

/** What the host can do for a view. An ability it lacks is a control that is not drawn. */
export type FileViewHost = Readonly<{
  printDocument?: PrintDocument
  runDocument?: RunDocument
  pdfData?: PdfData
}>
