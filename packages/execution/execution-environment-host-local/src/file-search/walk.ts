import type {
  FileInformation,
  FileSearchEnd,
  FileSearchHit,
  FileSearchPosition,
  FileSkipReason,
  FileSkips,
  ObjectToken,
} from '@omne-harness/execution-environment-contract'
import { isIgnored, parseIgnoreRules, type IgnoreLayer } from './ignore-rules.ts'
import { excerptOf, isBinary, linesOf } from './lines.ts'
import { byBytes, childPath, isEntryName } from './names.ts'
import type { CompiledPattern, LinePattern } from './pattern.ts'
import { createSkips } from './skips.ts'

const RULE_FILE_BYTES = 256 * 1024
const LINES_PER_TURN = 2048
/** Some tens of milliseconds of the worst expression. A line that is more work than this is not looked through. */
const STEPS_PER_TURN = 2 ** 19

/** What is gone since its name was read is not told of. */
export type Unread =
  | 'gone'
  | Extract<FileSkipReason, 'link' | 'otherVolume' | 'shared' | 'tooLarge' | 'unreadable'>

export type Looked = Readonly<{ object: ObjectToken; type: FileInformation['type'] }>

export interface SearchedDirectory {
  /** By the order of their bytes; the names that are not UTF-8 are apart, nothing can be asked by them. */
  readonly names: readonly string[]
  readonly undecodable: readonly string[]
  look(name: string): Promise<Looked | Unread>
  read(name: string, maxBytes: number): Promise<Uint8Array | Unread>
  enter(name: string): Promise<SearchedDirectory | Unread>
  close(): Promise<void>
}

export type SearchAsked = Readonly<{
  path: string
  pattern: CompiledPattern
  recursive: boolean
  exclude: ReadonlySet<string>
  ignoreFiles: readonly string[]
  ignoreAbove: readonly IgnoreLayer[]
  after: FileSearchPosition | undefined
  outside(path: string, object: ObjectToken): boolean | Promise<boolean>
  limits: Readonly<{ hits: number; entries: number; timeMs: number; fileBytes: number }>
  now(): number
}>

export type Searched = Readonly<{
  hits: readonly FileSearchHit[]
  skipped: readonly FileSkips[]
  end: FileSearchEnd
}>

type Stopped = Extract<FileSearchEnd, { kind: 'more' }>['stopped']

export function isSearchPosition(position: FileSearchPosition): boolean {
  const { path, line } = position
  return (
    path.split('/').every(isEntryName) &&
    (line === undefined || (Number.isSafeInteger(line) && line > 0))
  )
}

type Entry = Readonly<{ directory: SearchedDirectory; name: string; path: string }>
type Resumed = Readonly<{ rest: readonly string[]; line: number | undefined }>

const turn = () => new Promise<void>(resolve => setImmediate(resolve))

/** It stops only before an entry or a line, never before the first it could look at, so every call gets further. */
class Walk {
  private readonly asked: SearchAsked
  private readonly hits: FileSearchHit[] = []
  private readonly skips = createSkips()
  private readonly deadline: number
  private looked = 0
  private position: FileSearchPosition | undefined

  constructor(asked: SearchAsked) {
    this.asked = asked
    this.position = asked.after
    this.deadline = asked.now() + asked.limits.timeMs
  }

  async run(start: SearchedDirectory): Promise<Searched> {
    const { after } = this.asked
    const stopped = await this.within(
      start,
      '',
      this.asked.ignoreAbove,
      after && { rest: after.path.split('/'), line: after.line },
    )
    const end: FileSearchEnd =
      stopped === undefined || this.position === undefined
        ? { kind: 'complete' }
        : { kind: 'more', after: this.position, stopped }
    return { hits: this.hits, skipped: this.skips.all(), end }
  }

  private skip(why: Unread | FileSkipReason, path: string): void {
    if (why !== 'gone') this.skips.add(why, childPath(this.asked.path, path))
  }

  private isFull(): boolean {
    return this.hits.length >= this.asked.limits.hits
  }

  private isLate(): boolean {
    return this.asked.now() >= this.deadline
  }

  private stopBeforeEntry(): Stopped | undefined {
    if (this.isFull()) return 'hits'
    if (this.looked === 0) return undefined
    if (this.looked >= this.asked.limits.entries) return 'entries'
    return this.isLate() ? 'time' : undefined
  }

  private async within(
    directory: SearchedDirectory,
    base: string,
    above: readonly IgnoreLayer[],
    resumed: Resumed | undefined,
  ): Promise<Stopped | undefined> {
    const layers = [...above, ...(await this.rulesOf(directory, base, resumed === undefined))]
    if (resumed === undefined)
      for (const name of directory.undecodable) this.skip('nameNotUtf8', base + name)
    const [head, ...rest] = resumed?.rest ?? []
    for (const name of directory.names) {
      const order = head === undefined ? 1 : byBytes(name, head)
      if (order < 0) continue
      const entry = { directory, name, path: base + name }
      const stopped =
        order > 0
          ? (this.stopBeforeEntry() ?? (await this.fresh(entry, layers)))
          : await this.again(entry, layers, { rest, line: resumed?.line })
      if (stopped !== undefined) return stopped
    }
    return undefined
  }

  private async rulesOf(
    directory: SearchedDirectory,
    base: string,
    tell: boolean,
  ): Promise<readonly IgnoreLayer[]> {
    const layers: IgnoreLayer[] = []
    for (const name of this.asked.ignoreFiles) {
      if (!directory.names.includes(name)) continue
      const bytes = await directory.read(name, RULE_FILE_BYTES)
      if (typeof bytes !== 'string')
        layers.push({
          below: path => path.slice(base.length),
          rules: parseIgnoreRules(new TextDecoder().decode(bytes)),
        })
      else if (bytes !== 'gone' && tell) this.skip('rulesUnread', base + name)
    }
    return layers
  }

  private async barred(
    { name, path }: Entry,
    { object, type }: Looked,
    layers: readonly IgnoreLayer[],
  ): Promise<FileSkipReason | undefined> {
    if (await this.asked.outside(childPath(this.asked.path, path), object)) return 'outsideScope'
    return isIgnored(layers, { path, name, directory: type === 'directory' })
      ? 'ignored'
      : undefined
  }

  private async fresh(entry: Entry, layers: readonly IgnoreLayer[]): Promise<Stopped | undefined> {
    const { path } = entry
    this.looked++
    this.position = { path }
    const found = await entry.directory.look(entry.name)
    if (typeof found === 'string') {
      this.skip(found, path)
      return undefined
    }
    const barred = await this.barred(entry, found, layers)
    if (barred !== undefined) {
      this.skip(barred, path)
      return undefined
    }
    const { pattern, recursive } = this.asked
    if (pattern.kind === 'name' && pattern.matches(path, entry.name)) this.hit(path, found)
    if (found.type === 'symlink' && (recursive || pattern.kind === 'line')) this.skip('link', path)
    if (found.type === 'file' && pattern.kind === 'line') return this.read(entry, found, pattern, 0)
    if (found.type !== 'directory' || !recursive) return undefined
    const below = await this.enter(entry)
    if (typeof below === 'string') {
      this.skip(below, path)
      return undefined
    }
    return this.closing(below, this.within(below, `${path}/`, layers, undefined))
  }

  /** The entry an earlier call stopped at or below: what that call told is not told again. */
  private async again(
    entry: Entry,
    layers: readonly IgnoreLayer[],
    resumed: Resumed,
  ): Promise<Stopped | undefined> {
    const found = await entry.directory.look(entry.name)
    if (typeof found === 'string' || (await this.barred(entry, found, layers)) !== undefined)
      return undefined
    const { pattern, recursive } = this.asked
    if (found.type === 'file' && pattern.kind === 'line' && resumed.line !== undefined)
      return this.read(entry, found, pattern, resumed.line)
    if (found.type !== 'directory' || !recursive) return undefined
    const below = await this.enter(entry)
    if (typeof below === 'string') return undefined
    const deeper = resumed.rest.length > 0 ? resumed : undefined
    return this.closing(below, this.within(below, `${entry.path}/`, layers, deeper))
  }

  private async enter({
    directory,
    name,
  }: Entry): Promise<SearchedDirectory | Unread | 'excluded'> {
    return this.asked.exclude.has(name) ? 'excluded' : directory.enter(name)
  }

  private async closing<T>(directory: SearchedDirectory, work: Promise<T>): Promise<T> {
    try {
      return await work
    } finally {
      await directory.close()
    }
  }

  private hit(path: string, found: Looked, line?: FileSearchHit['line']): void {
    const { object, type } = found
    this.hits.push({ path: childPath(this.asked.path, path), object, type, ...(line && { line }) })
  }

  private async read(
    { directory, name, path }: Entry,
    found: Looked,
    pattern: LinePattern,
    done: number,
  ): Promise<Stopped | undefined> {
    const bytes = await directory.read(name, this.asked.limits.fileBytes)
    if (typeof bytes === 'string' || isBinary(bytes)) {
      this.skip(typeof bytes === 'string' ? bytes : 'binary', path)
      return undefined
    }
    const text = new TextDecoder().decode(bytes)
    if (!pattern.mayHold(text)) return undefined
    let [number, lines, steps] = [0, 0, 0]
    for (const line of linesOf(text)) {
      const more = pattern.steps(line)
      const due = lines >= LINES_PER_TURN || steps + more > STEPS_PER_TURN
      if (due) [lines, steps] = [0, 0]
      const stopped = number > done ? await this.stopBeforeLine(due) : undefined
      if (stopped !== undefined) {
        this.position = { path, line: number }
        return stopped
      }
      number++
      if (number <= done) continue
      lines++
      if (more > STEPS_PER_TURN) {
        this.skip('longLine', path)
        continue
      }
      steps += more
      const at = pattern.find(line)
      if (at >= 0) this.hit(path, found, { number, excerpt: excerptOf(line, at) })
    }
    this.position = { path }
    return undefined
  }

  private async stopBeforeLine(due: boolean): Promise<Stopped | undefined> {
    if (this.isFull()) return 'hits'
    if (!due) return undefined
    await turn()
    return this.isLate() ? 'time' : undefined
  }
}

export function walkSearch(start: SearchedDirectory, asked: SearchAsked): Promise<Searched> {
  return new Walk(asked).run(start)
}
