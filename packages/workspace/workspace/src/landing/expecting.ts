import {
  pathSegments,
  ROOT_PATH,
  type CannotWrite,
  type CheckpointId,
  type FileNotWritten,
  type RelativePath,
  type Saving,
} from '@omne-harness/workspace-contract'
import { Hindered, kept } from '../copies/trouble.ts'
import { Stop, type Landing, type LandingDeps } from './dependencies.ts'
import { whyRefused } from './file-writing.ts'
import type { FileBetween } from './trees.ts'

const FILES_TOLD = 20
/** What a directory and the names in it take beside the contents. */
const ROOM_BESIDE = 16 * 1024 * 1024

const NOT_SAVED: Record<Extract<Saving, { kind: 'absent' }>['why'], CannotWrite | null> = {
  'no-access': 'read-only',
  shared: 'shared',
  platform: 'file-system',
  'file-system': 'file-system',
  'nowhere-to-keep': 'file-system',
  // That is what a person may save at once. How large a file the environment writes, it says itself.
  'too-large': null,
}

const parentOf = (path: RelativePath) =>
  (pathSegments(path).slice(0, -1).join('/') || ROOT_PATH) as RelativePath

export function expectBranch({ source, copy }: Pick<Landing, 'source' | 'copy'>): void {
  const { checkout } = source
  if (checkout === null) return
  if (checkout.underWay !== null) throw new Stop({ kind: 'under-way', what: checkout.underWay })
  if (checkout.branch !== copy.branch)
    throw new Stop({ kind: 'other-branch', now: checkout.branch, was: copy.branch })
}

/** Whatever can be told before anything is written: then the source keeps every byte it has. */
export async function expectWritable(
  deps: Pick<LandingDeps, 'contents' | 'permits' | 'directories'>,
  { source, copy, checkpoints }: Landing,
  { seen, into }: Readonly<{ seen: CheckpointId; into: CheckpointId }>,
  files: readonly FileBetween[],
): Promise<void> {
  if (files.length === 0) return
  const removed = new Set(files.filter(({ to }) => to === null).map(({ path }) => path))
  const look = (path: RelativePath) => deps.contents.look({ ...source.root, path })

  async function whyNotBelow(path: RelativePath): Promise<CannotWrite | null> {
    // A file that goes makes room for a directory of its name.
    if (removed.has(path)) return null
    const looked = await look(path)
    if (looked.kind === 'absent') return whyNotBelow(parentOf(path))
    if (looked.kind === 'refused')
      return looked.reason === 'not-a-directory'
        ? whyNotBelow(parentOf(path))
        : whyRefused(looked.reason)
    if (looked.kind !== 'read') throw new Hindered('now', looked.kind)
    if (looked.value.kind !== 'directory')
      return looked.value.kind === 'link' ? 'link' : 'in-the-way'
    return notSaved(looked.value.saving)
  }
  const below = new Map<RelativePath, Promise<CannotWrite | null>>()
  const whyNotIn = (path: RelativePath) => {
    const known = below.get(path) ?? whyNotBelow(path)
    below.set(path, known)
    return known
  }

  async function whyNot({ path, from, to }: FileBetween): Promise<CannotWrite | null> {
    if (from?.isLink === true || to?.isLink === true) return 'link'
    const looked = await look(path)
    if (looked.kind === 'replaced' || looked.kind === 'unavailable')
      throw new Hindered('now', looked.kind)
    if (from === null) return looked.kind === 'read' ? 'in-the-way' : whyNotIn(parentOf(path))
    // Gone or changed since it was seen: the condition of the write finds it out.
    if (looked.kind === 'absent') return null
    if (looked.kind === 'refused') return whyRefused(looked.reason)
    return looked.value.kind === 'file' ? notSaved(looked.value.saving) : null
  }

  const not: FileNotWritten[] = []
  for (const file of files) {
    const why = await whyNot(file)
    if (why !== null) not.push({ path: file.path, why })
  }
  const paths = files.map(({ path }) => path)
  const { line, tenant } = { line: copy.origin.line, tenant: source.root.tenant }
  const may = await deps.permits.mayWrite({ tenant, line, source: source.at, paths })
  if (may.kind === 'unavailable') throw new Hindered('now', may.diagnostic)
  if (may.kind === 'denied')
    not.push(...may.paths.map(path => ({ path, why: 'not-allowed' as const })))
  if (not.length > 0)
    throw new Stop({ kind: 'cannot-write', files: not.slice(0, FILES_TOLD), count: not.length })

  const { bytes } = kept(await checkpoints.bytesIn(into, seen))
  const missingBytes = bytes + ROOM_BESIDE - (await deps.directories.freeBytes(source.root.root))
  if (missingBytes > 0) throw new Stop({ kind: 'no-room', missingBytes })
}

const notSaved = (saving: Saving | null): CannotWrite | null =>
  saving?.kind === 'absent' ? NOT_SAVED[saving.why] : null
