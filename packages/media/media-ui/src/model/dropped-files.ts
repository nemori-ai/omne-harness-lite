export type At = Readonly<{ tenant: string; session: string }>

/** Whoever knows sessions points an agent at what is where the session works; the shape of a thing is its own. */
export type Pointing = Readonly<{
  /** Null when it is nowhere the session works, or that is not known. */
  locate: (at: string, within?: At) => Promise<unknown>
  exchange: (attached: string, thing: never) => true | string
  /** Into the words of the session they were let go of in. `names`: what stood among its files for them meanwhile. */
  point: (
    things: readonly never[],
    late: At & Readonly<{ names: readonly string[] }>,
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
