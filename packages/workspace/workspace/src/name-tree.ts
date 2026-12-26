import { foldName, nameMatching } from '@omne-harness/text-search'
import {
  pathBelow,
  ROOT_PATH,
  type FileThing,
  type NameMatch,
  type RelativePath,
} from '@omne-harness/workspace-contract'

type Directory = {
  names: string[]
  folded: string[]
  links: Set<string> | null
  /** When it was changed last, as looked at before its names were read. Null: what is held of it may be old. */
  changedMs: number | null
}

const DIRECTORY_BYTES = 420
const NAME_BYTES = 40
const LATIN = /^[\0-\xff]*$/u
const textBytes = (text: string): number => text.length * (LATIN.test(text) ? 1 : 2)

/** A piece of a text keeps the whole text in memory: this is one of its own. */
const own = (text: string): string => Buffer.from(text).toString()

const placeOf = (path: RelativePath): Readonly<{ parent: RelativePath; name: string }> => {
  const cut = path.lastIndexOf('/')
  return {
    parent: (cut < 0 ? ROOT_PATH : path.slice(0, cut)) as RelativePath,
    name: path.slice(cut + 1),
  }
}
export const parentOf = (path: RelativePath): RelativePath => placeOf(path).parent

/** `path` as seen from `directory`, '' for itself; null when it is not in it. */
export function seenFrom(directory: RelativePath, path: RelativePath): string | null {
  if (path === directory) return ''
  if (directory === ROOT_PATH) return path
  return path.startsWith(`${directory}/`) ? path.slice(directory.length + 1) : null
}

export class NameTree {
  bytes = 0
  last: RelativePath | null = null
  private readonly directories = new Map<RelativePath, Directory>()

  constructor(top: RelativePath) {
    this.open(top)
  }

  paths(): readonly RelativePath[] {
    return [...this.directories.keys()]
  }

  has(directory: RelativePath): boolean {
    return this.directories.has(directory)
  }

  changedMs(directory: RelativePath): number | null {
    return this.directories.get(directory)?.changedMs ?? null
  }

  settle(directory: RelativePath, changedMs: number | null): void {
    const held = this.directories.get(directory)
    if (held !== undefined) held.changedMs = changedMs
  }

  directoriesWith(name: string): readonly RelativePath[] {
    return [...this.directories].flatMap(([path, { names }]) =>
      names.includes(name) ? [path] : [],
    )
  }

  add(path: RelativePath, kind: FileThing['kind']): void {
    const { parent, name } = placeOf(path)
    const held = this.directories.get(parent) ?? this.open(parent)
    this.push(held, own(name))
    this.last = path
    if (kind === 'link') (held.links ??= new Set()).add(name)
    if (kind === 'directory' && !this.directories.has(path)) this.open(path)
  }

  /** Puts what is in a directory now in the place of what was. The directories in it that are new are given back, still empty. */
  replace(
    directory: RelativePath,
    entries: readonly Readonly<{ name: string; kind: FileThing['kind'] }>[],
    changedMs: number | null,
  ): readonly RelativePath[] {
    const before = this.directories.get(directory)
    const inside = new Set(
      entries.flatMap(({ name, kind }) => (kind === 'directory' ? [name] : [])),
    )
    for (const name of before?.names ?? [])
      if (!inside.has(name)) this.remove(pathBelow(directory, name))
    if (before !== undefined) this.close(directory, before)
    const held = this.open(directory)
    held.changedMs = changedMs
    const fresh: RelativePath[] = []
    for (const { name, kind } of entries) {
      this.push(held, name)
      if (kind === 'link') (held.links ??= new Set()).add(name)
      const path = pathBelow(directory, name)
      if (kind !== 'directory' || this.directories.has(path)) continue
      this.open(path)
      fresh.push(path)
    }
    return fresh
  }

  /** Lets go of a directory with all below it. What is no directory here is left alone. */
  remove(directory: RelativePath): void {
    const held = this.directories.get(directory)
    if (held === undefined) return
    for (const name of held.names) this.remove(pathBelow(directory, name))
    this.close(directory, held)
  }

  *matches(terms: readonly string[], below: RelativePath): Generator<NameMatch> {
    for (const [directory, { names, folded, links }] of this.directories) {
      const seen = seenFrom(below, directory)
      if (seen === null) continue
      const matching = nameMatching(terms, foldName(seen))
      for (const [at, name] of folded.entries()) {
        const matched = matching(name)
        if (matched === null) continue
        const path = pathBelow(directory, names[at]!)
        const kind = this.directories.has(path)
          ? 'directory'
          : links?.has(names[at]!) === true
            ? 'link'
            : 'file'
        yield { path, kind, matched }
      }
    }
  }

  holding(sought: ReadonlySet<string>, except: readonly RelativePath[]): ReadonlySet<string> {
    const found = new Set<string>()
    const isLeftOut = (path: RelativePath) =>
      except.some(directory => seenFrom(directory, path) !== null)
    for (const [directory, { names }] of this.directories)
      for (const name of names)
        if (sought.has(name) && !found.has(name) && !isLeftOut(pathBelow(directory, name)))
          found.add(name)
    return found
  }

  private open(path: RelativePath): Directory {
    const names: string[] = []
    const opened: Directory = { names, folded: names, links: null, changedMs: null }
    this.directories.set(own(path) as RelativePath, opened)
    this.bytes += DIRECTORY_BYTES + textBytes(path)
    return opened
  }

  private close(path: RelativePath, held: Directory): void {
    this.directories.delete(path)
    this.bytes -= DIRECTORY_BYTES + textBytes(path)
    for (const list of new Set([held.names, held.folded]))
      for (const name of list) this.bytes -= NAME_BYTES + textBytes(name)
  }

  private push(held: Directory, name: string): void {
    const folded = foldName(name)
    if (folded !== name && held.folded === held.names) {
      held.folded = [...held.names]
      for (const each of held.names) this.bytes += NAME_BYTES + textBytes(each)
    }
    held.names.push(name)
    this.bytes += NAME_BYTES + textBytes(name)
    if (held.folded === held.names) return
    held.folded.push(folded === name ? name : folded)
    this.bytes += NAME_BYTES + textBytes(folded)
  }
}
