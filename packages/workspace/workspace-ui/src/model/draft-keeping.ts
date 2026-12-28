import type { TenantId } from '@omne-harness/public-contract'
import type { DraftMarks } from './file-drafts.ts'
import { fileOf, identityOf, pathBelow, stepTo } from './file-identity.ts'
import type { FileMarks } from './file-marks.ts'
import type { FileAt, FileReads } from './file-reads.ts'
import type { FileSeeking } from './file-seeking.ts'
import { followed, type FileTrails, type Whereabouts } from './file-trails.ts'
import type { ReadThrough } from './gone-files.ts'
import { oneAtATime } from './one-at-a-time.ts'

/** `seen`: the trail steps it was followed through. `isGone`: nothing was at the path, and nobody knows why. */
type Kept = Readonly<{
  file: FileAt
  where: Whereabouts
  seen: number
  isTyped: boolean
  isGone: boolean
  isSought: boolean
}>

const CLOSES_KNOWN = 200

/** Keeps each draft that nobody has open with the file it was made of. When another file may stand at that path, the
 * draft is set apart from it: both are left, and the person puts them together. */
export class DraftKeeping {
  readonly settle: () => Promise<void>
  readonly #drafts: DraftMarks
  readonly #trails: FileTrails
  readonly #reads: Pick<FileReads, 'look'>
  readonly #marks: FileMarks
  readonly #seeking: Pick<FileSeeking, 'follow' | 'isMisled'>
  readonly #tenant: () => TenantId | undefined
  readonly #open = new Map<string, number>()
  readonly #stepsAtClose = new Map<string, number>()
  readonly #arriving = new Map<string, Pick<Kept, 'seen' | 'isTyped'>>()
  readonly #kept = new Map<string, Kept>()
  #of: TenantId | undefined

  constructor(
    given: Readonly<{
      drafts: DraftMarks
      trails: FileTrails
      reads: Pick<FileReads, 'look'>
      marks: FileMarks
      seeking: Pick<FileSeeking, 'follow' | 'isMisled'>
      tenant: () => TenantId | undefined
    }>,
  ) {
    this.#drafts = given.drafts
    this.#trails = given.trails
    this.#reads = given.reads
    this.#marks = given.marks
    this.#seeking = given.seeking
    this.#tenant = given.tenant
    this.settle = oneAtATime(() => this.#settle())
  }

  start(): () => void {
    const again = (): void => {
      this.#note()
      void this.settle()
    }
    again()
    const stops = [this.#drafts.watch(again), this.#trails.subscribe(again)]
    return () => stops.forEach(stop => stop())
  }

  /** A tab has the file now, and takes its draft along itself. */
  opened(identity: string): () => void {
    this.#open.set(identity, (this.#open.get(identity) ?? 0) + 1)
    this.#stepsAtClose.delete(identity)
    const tenant = this.#tenant()
    this.#become(identity, { isGone: false, isSought: false })
    return () => {
      const left = (this.#open.get(identity) ?? 1) - 1
      if (left > 0) this.#open.set(identity, left)
      else this.#close(identity, tenant)
      void this.settle()
    }
  }

  #close(identity: string, tenant: TenantId | undefined): void {
    this.#open.delete(identity)
    const named = fileOf(identity)
    if (named === null || tenant === undefined) return
    const { workspace, instance } = named
    this.#stepsAtClose.set(identity, this.#trails.count({ tenant, workspace, instance }))
    const [oldest] = this.#stepsAtClose.keys()
    if (this.#stepsAtClose.size > CLOSES_KNOWN && oldest !== undefined)
      this.#stepsAtClose.delete(oldest)
  }

  async catchUp(file: FileAt): Promise<FileAt> {
    const identity = identityOf(file)
    const known = this.#trails.count(file.at)
    await this.#trails.readOn(file.at)
    await this.settle()
    if (this.#kept.has(identity)) await this.#look(identity, file)
    await this.settle()
    await this.#back([identity])
    const { path, apart } = followed(
      { path: file.path, apart: null },
      this.#trails.since(file.at, known),
    ).where
    return apart === null ? { ...file, path } : file
  }

  async readThrough({ at, path, names }: ReadThrough): Promise<void> {
    const there = new Set(names.map(name => pathBelow(path, name)))
    const below = [...this.#kept].filter(
      ([identity, { file }]) =>
        !this.#open.has(identity) &&
        file.at.instance === at.instance &&
        file.path.startsWith(pathBelow(path, '')),
    )
    const missing = below.filter(
      ([, { file, isSought }]) => !isSought && !there.has(stepTo(file.path, path)),
    )
    const unmarked = below.filter(([, { file }]) => this.#marks.of(file) === null)
    for (const [identity, { file }] of new Set([...missing, ...unmarked]))
      await this.#look(identity, file)
    const come = below.filter(([, { file, isGone }]) => isGone && there.has(file.path))
    if (come.length === 0) return
    await this.#trails.readOn(at)
    await this.settle()
    await this.#back(come.map(([identity]) => identity))
  }

  async #look(identity: string, file: FileAt): Promise<void> {
    const look = await this.#reads.look(file)
    const { mark = null, spelled } =
      look.kind === 'read' && look.value.kind === 'file' ? look.value : {}
    if (spelled !== undefined) this.#trails.found(file.at, { from: file.path, to: spelled })
    if (look.kind === 'gone') await this.#follow(identity, file)
    else if (this.#marks.isOther(file, mark)) await this.#follow(identity, file, mark)
    else if (await this.#isStillThereByRecord(identity, file)) this.#marks.saw(file, mark)
    this.#marks.keep(file)
  }

  async #isStillThereByRecord(identity: string, file: FileAt): Promise<boolean> {
    if (this.#marks.of(file) !== null) return true
    await this.#trails.readOn(file.at)
    const where = this.#kept.get(identity)?.where
    return where?.path === file.path && where.apart === null
  }

  async #follow(identity: string, file: FileAt, markThere: string | null = null): Promise<void> {
    await this.#trails.readOn(file.at)
    const isMissing = (): boolean => this.#kept.get(identity)?.where.path === file.path
    const followed = await this.#seeking.follow(file, this.#marks.of(file), isMissing)
    if (followed === 'moved') return
    this.#marks.saw(file, markThere)
    if (markThere === null) this.#become(identity, { isGone: true, isSought: followed === 'lost' })
  }

  async #back(identities: readonly string[]): Promise<void> {
    for (const identity of identities) {
      const kept = this.#kept.get(identity)
      if (kept?.isGone !== true || (await this.#reads.look(kept.file)).kind === 'gone') continue
      const { path } = kept.where
      this.#become(identity, { where: { path, apart: crypto.randomUUID() } })
    }
    await this.settle()
  }

  #become(identity: string, to: Partial<Kept>): void {
    const kept = this.#kept.get(identity)
    if (kept !== undefined) this.#kept.set(identity, { ...kept, ...to })
  }

  #note(): void {
    const tenant = this.#tenant()
    if (tenant !== this.#of) this.#kept.clear()
    this.#of = tenant
    const marks = this.#drafts.read()
    for (const identity of this.#kept.keys()) if (!marks.has(identity)) this.#kept.delete(identity)
    for (const identity of marks.keys()) {
      const named = fileOf(identity)
      if (tenant === undefined || named === null || named.apart !== null) continue
      const { path, workspace, instance } = named
      const file = { at: { tenant, workspace, instance }, path }
      const count = this.#trails.count(file.at)
      // One that nobody has open was left here before: all that happened since this began may be of its file.
      const typedAt = this.#open.has(identity) ? count : this.#stepsAtClose.get(identity)
      const isTyped = typedAt !== undefined
      const from = this.#arriving.get(identity) ?? { seen: typedAt ?? 0, isTyped }
      const where = { path, apart: null }
      const was = this.#kept.get(identity) ?? {
        file,
        where,
        ...from,
        isGone: false,
        isSought: false,
      }
      const steps = this.#trails
        .since(file.at, was.seen)
        .filter(({ isPast }) => !(isPast && was.isTyped))
      const { where: now, isWritten } = followed(was.where, steps, was.isSought)
      if (isWritten && !this.#open.has(identity)) this.#marks.forget(file)
      this.#kept.set(identity, { ...was, where: now, seen: count })
      this.#marks.keep(file)
    }
  }

  #leaving(): readonly Readonly<{ from: string; to: string; kept: Kept }>[] {
    return [...this.#kept].flatMap(([from, kept]) => {
      const { path, apart } = kept.where
      const to = identityOf({ at: kept.file.at, path }, apart)
      return to === from || this.#open.has(from) ? [] : [{ from, to, kept }]
    })
  }

  async #settle(): Promise<void> {
    // Whoever closed the file lets go of its draft only after this was told.
    await Promise.resolve()
    this.#note()
    while ((await this.#goOn()) || (await this.#makeRoom()));
  }

  async #goOn(): Promise<boolean> {
    for (const { from, to, kept } of this.#leaving())
      if (!this.#drafts.read().has(to) && (await this.#relocate(from, to, kept))) return true
    return false
  }

  async #makeRoom(): Promise<boolean> {
    for (const { from, to, kept } of this.#leaving()) {
      if (kept.where.apart !== null || !this.#drafts.read().has(to)) continue
      const file = { at: kept.file.at, path: kept.where.path }
      if (await this.#relocate(from, identityOf(file, crypto.randomUUID()), kept)) return true
    }
    return false
  }

  async #relocate(from: string, to: string, kept: Kept): Promise<boolean> {
    const { file, where, seen, isTyped } = kept
    const goal = { ...file, path: where.path }
    const mark = this.#marks.of(file)
    if (where.apart === null) {
      const isThere = (): boolean => this.#kept.get(from)?.where.path === goal.path
      const apart = crypto.randomUUID()
      if (await this.#seeking.isMisled(goal, mark, isThere))
        this.#become(from, { where: { path: file.path, apart } })
      if (!isThere()) return true
    }
    if (to === identityOf(goal)) {
      this.#marks.forget(goal)
      this.#marks.saw(goal, mark)
    }
    this.#arriving.set(to, { seen, isTyped })
    await this.#drafts.relocate(from, to)
    this.#note()
    this.#arriving.delete(to)
    return !this.#drafts.read().has(from)
  }
}
