export type At = Readonly<{ tenant: string; session: string }>
/** One draft of a session: once it is sent or left, what comes late for it is for nothing any more. */
export type Writing = At & Readonly<{ draft: string }>

/** Whoever knows sessions points an agent at what is where the session works; the shape of a thing is its own. */
export type Pointing = Readonly<{
  locate: (at: string, within?: At) => Promise<unknown>
  exchange: (attached: string, thing: never, writing: Writing) => true | string
  /** `names`: what stood among the files of the session for them meanwhile; they go into its words, on show or not. */
  point: (
    things: readonly never[],
    late: (At & Readonly<{ names: readonly string[] }>) | Writing,
  ) => true | string
  attach: (directory: string) => Promise<boolean>
}>

/** `path`: where it is on this device; null when that cannot be told. */
export type Dropped<F> = Readonly<{
  file: F
  name: string
  path: string | null
  isDirectory: boolean
}>
export type OutsideDirectory = Readonly<{ name: string; path: string | null }>

/** What the session works with is pointed at, and is not copied; any other file is attached; a directory it does not
 * work in can be neither. */
export type Known<F> = Dropped<F> &
  Readonly<{ kind: 'thing'; thing: unknown } | { kind: 'file' } | { kind: 'outside' }>

export async function known<F>(
  dropped: Dropped<F>,
  at: At,
  pointing: Pick<Pointing, 'locate'> | null,
): Promise<Known<F>> {
  const { path } = dropped
  const thing = path === null ? null : await pointing?.locate(path, at).catch(() => null)
  if (thing != null) return { ...dropped, kind: 'thing', thing }
  return { ...dropped, kind: dropped.isDirectory ? 'outside' : 'file' }
}
