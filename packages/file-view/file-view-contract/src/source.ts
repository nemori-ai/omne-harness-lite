export type FileRange = Readonly<{ from: number; /** Not included. */ to: number }>

export type SourceAccess = Readonly<{ kind: 'read-only'; reason: string }>

export type SourceFacts = Readonly<{
  name: string
  /** Where the file is from, in words that tell two files of one name apart. `doubt`: why what is seen may be old. */
  origin: string
  mediaType?: string
  bytes: number
  /** The digest of the content, `sha256:<hex>`: with the identity it always names the same bytes. */
  version: string
  scriptsOpen: 'running' | 'reading'
  access: SourceAccess
  doubt?: string
}>

export type SourceRead =
  | Readonly<{ kind: 'read'; bytes: Uint8Array }>
  | Readonly<{ kind: 'changed' }>
  | Readonly<{ kind: 'gone' }>
  | Readonly<{ kind: 'unreadable'; reason: string }>

export type SourceNews =
  /** The facts may be others by now, and `by` changed the file when that is known. Hearing nothing proves nothing. */
  Readonly<{ kind: 'changed'; by?: string }> | Readonly<{ kind: 'moved'; to: FileSource }>

export type BesideAnswer =
  | Readonly<{ kind: 'opened' }>
  | Readonly<{ kind: 'missing'; reason: string }>

export type FileSource = Readonly<{
  identity: string
  /** The same object until something in it changes. */
  facts: () => SourceFacts
  /** Reads the version the facts name: a range of it, or all of it. */
  read: (range?: FileRange) => Promise<SourceRead>
  watch: (listener: (news: SourceNews) => void) => () => void
  openBeside?: (href: string) => Promise<BesideAnswer>
}>
