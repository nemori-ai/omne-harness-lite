import type { FileMarks } from './file-marks.ts'
import type { FileAt, FileReads } from './file-reads.ts'
import type { FileSeeking } from './file-seeking.ts'
import { whereabouts, type FileTrails } from './file-trails.ts'

type Given = Readonly<{
  reads: Pick<FileReads, 'look'>
  trails: FileTrails
  marks: FileMarks
  seeking: Pick<FileSeeking, 'follow'>
}>

/** The one file a drawing of a directory has in front of the person. The drawing reads the files by itself, so whether
 * this one was moved is found out here, before it hears that something changed. */
export class ShownFile {
  readonly #given: Given
  #file: FileAt | null = null

  constructor(given: Given) {
    this.#given = given
  }

  show(file: FileAt | null): void {
    const { at, path } = this.#file ?? {}
    if (file?.path === path && file?.at === at) return
    this.#file = file
    if (file !== null) void this.settle()
  }

  async settle(): Promise<void> {
    const file = this.#file
    if (file === null) return
    const { reads, trails, marks, seeking } = this.#given
    const look = await reads.look(file)
    if (look.kind === 'read' && look.value.kind === 'file') {
      const { mark = null, spelled } = look.value
      marks.saw(file, mark)
      if (spelled !== undefined) trails.found(file.at, { from: file.path, to: spelled })
    }
    if (look.kind !== 'gone') return
    const known = trails.count(file.at)
    const here = { path: file.path, apart: null }
    const hasMoved = (): boolean =>
      whereabouts(here, trails.since(file.at, known)).path !== file.path
    await trails.readOn(file.at)
    await seeking.follow(file, marks.of(file), () => this.#file === file && !hasMoved())
  }
}
