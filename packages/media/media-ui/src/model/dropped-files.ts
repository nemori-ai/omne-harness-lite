/** Whoever knows sessions points an agent at what is where the session works; the shape of a thing is its own. */
export type Pointing = Readonly<{
  /** Null when it is nowhere the session works, or that is not known. */
  locate: (at: string) => Promise<unknown>
  exchange: (attached: string, thing: never) => true | string
  point: (things: readonly never[]) => true | string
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

export type Sorted<F> = Readonly<{
  things: readonly unknown[]
  files: readonly F[]
  directories: readonly OutsideDirectory[]
}>

export const found = <F>(
  dropped: readonly Dropped<F>[],
  { locate }: Pick<Pointing, 'locate'>,
): Promise<readonly unknown[]> =>
  Promise.all(dropped.map(({ path }) => (path === null ? null : locate(path).catch(() => null))))

/** What the session works with is pointed at, and is not copied; any other file is attached. `things`: what was found
 * for each of them, if anything was. */
export function sorted<F>(dropped: readonly Dropped<F>[], things: readonly unknown[]): Sorted<F> {
  const outside = dropped.filter((_, at) => things[at] == null)
  return {
    things: things.filter(thing => thing != null),
    files: outside.flatMap(({ file, isDirectory }) => (isDirectory ? [] : [file])),
    directories: outside.flatMap(({ name, path, isDirectory }) =>
      isDirectory ? [{ name, path }] : [],
    ),
  }
}
