import type { TenantId } from '@omne-harness/public-contract'
import type { DraftMarks } from './file-drafts.ts'
import { fileOf, identityOf, pathBelow, stepTo } from './file-identity.ts'
import type { FileAt, FileReads } from './file-reads.ts'
import { whereabouts, type FileTrails, type Whereabouts } from './file-trails.ts'
import type { ReadThrough } from './gone-files.ts'
import { oneAtATime } from './one-at-a-time.ts'

/** `seen`: the trail steps it was followed through. `isGone`: nothing was at the path, and no record says why. */
type Kept = Readonly<{
  file: FileAt
  where: Whereabouts
  seen: number
  isTyped: boolean
  isGone: boolean
}>

/** Keeps each draft that nobody has open with the file it was made of. When another file may stand at that path, the
 * draft is set apart from it: both are left, and the person puts them together. */
export class DraftKeeping {
  readonly settle: () => Promise<void>
  readonly #drafts: DraftMarks
  readonly #trails: FileTrails
  readonly #reads: Pick<FileReads, 'look'>
  readonly #tenant: () => TenantId | undefined
  readonly #open = new Map<string, number>()
  readonly #arriving = new Map<string, Pick<Kept, 'seen' | 'isTyped'>>()
  readonly #kept = new Map<string, Kept>()
  #of: TenantId | undefined

  constructor(
    given: Readonly<{
      drafts: DraftMarks
      trails: FileTrails
      reads: Pick<FileReads, 'look'>
      tenant: () => TenantId | undefined
    }>,
  ) {
    this.#drafts = given.drafts
    this.#trails = given.trails
    this.#reads = given.reads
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
    this.#become(identity, { isGone: false })
    return () => {
      const left = (this.#open.get(identity) ?? 1) - 1
      if (left > 0) this.#open.set(identity, left)
      else this.#open.delete(identity)
      void this.settle()
    }
  }

  async catchUp(file: FileAt): Promise<void> {
    await this.#trails.readOn(file.at)
    await this.settle()
    await this.#back([identityOf(file)])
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
      ([, { file, isGone }]) => !isGone && !there.has(stepTo(file.path, path)),
    )
    for (const [identity, { file }] of missing)
      if ((await this.#reads.look(file)).kind === 'gone') this.#become(identity, { isGone: true })
    const come = below.filter(([, { file, isGone }]) => isGone && there.has(file.path))
    if (come.length === 0) return
    await this.#trails.readOn(at)
    await this.settle()
    await this.#back(come.map(([identity]) => identity))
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
      const isTyped = this.#open.has(identity)
      const from = this.#arriving.get(identity) ?? { seen: isTyped ? count : 0, isTyped }
      const where = { path, apart: null }
      const was = this.#kept.get(identity) ?? { file, where, ...from, isGone: false }
      const steps = this.#trails
        .since(file.at, was.seen)
        .filter(({ isPast }) => !(isPast && was.isTyped))
      this.#kept.set(identity, { ...was, where: whereabouts(was.where, steps), seen: count })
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
    for (const { from, kept } of this.#leaving()) {
      if (kept.where.apart !== null) continue
      const file = { at: kept.file.at, path: kept.where.path }
      if (await this.#relocate(from, identityOf(file, crypto.randomUUID()), kept)) return true
    }
    return false
  }

  async #relocate(from: string, to: string, { seen, isTyped }: Kept): Promise<boolean> {
    this.#arriving.set(to, { seen, isTyped })
    await this.#drafts.relocate(from, to)
    this.#note()
    this.#arriving.delete(to)
    return !this.#drafts.read().has(from)
  }
}
