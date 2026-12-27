import {
  foldedPath,
  pathSegments,
  ROOT_PATH,
  type CannotWrite,
  type CheckpointId,
  type FileNotWritten,
  type LandingStop,
  type RelativePath,
  type Saving,
} from '@omne-harness/workspace-contract'
import { Hindered, kept } from '../copies/trouble.ts'
import type { Root } from '../instance-place.ts'
import type { Place } from '../copies/places.ts'
import { Stop, type LandingDeps, type Placing } from './dependencies.ts'
import { whyRefused } from './file-writing.ts'
import { MOST_BYTES, type FileBetween } from './trees.ts'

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

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u
type Branches = Pick<Placing, 'branch' | 'checkpoints'> & Readonly<{ source: Place }>

/** A copy of a copy is of no branch, and what is committed there changes nothing for it. A source on no branch goes on with each commit made there, as a branch does. */
export async function stopForBranch({
  source: { checkout, root },
  branch: was,
  checkpoints,
}: Branches): Promise<LandingStop | null> {
  if (checkout === null) return null
  if (checkout.underWay !== null) return { kind: 'under-way', what: checkout.underWay }
  const now = was === null ? checkout.branch : (checkout.branch ?? checkout.detachedAt)
  if (now === was) return null
  if (was !== null && COMMIT.test(was) && checkout.branch === null && now !== null) {
    const commits = { earlier: was, later: now }
    if (kept(await checkpoints.isAfter(root.root, commits)).isAfter) return null
  }
  return { kind: 'other-branch', now, was }
}

export async function expectBranch(landing: Branches): Promise<void> {
  const stop = await stopForBranch(landing)
  if (stop !== null) throw new Stop(stop)
}

/** Those of the files that could not be written below the root as they are to be, and why. */
export async function notWritable(
  contents: Pick<LandingDeps['contents'], 'look'>,
  root: Root,
  files: readonly FileBetween[],
): Promise<readonly FileNotWritten[]> {
  const removed = new Set(files.filter(({ to }) => to === null).map(({ path }) => path))
  const respelled = new Set([...removed].map(foldedPath))
  const look = (path: RelativePath) => contents.look({ ...root, path })

  async function whyNotBelow(path: RelativePath): Promise<CannotWrite | null> {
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

  async function whyNot({ path, from }: FileBetween): Promise<CannotWrite | null> {
    const looked = await look(path)
    if (looked.kind === 'replaced' || looked.kind === 'unavailable')
      throw new Hindered('now', looked.kind)
    if (from === null) {
      if (looked.kind !== 'read') return whyNotIn(parentOf(path))
      return respelled.has(foldedPath(path)) ? null : 'in-the-way'
    }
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
  return not
}

/** Whatever can be told before anything is written: then the source keeps every byte it has. */
export async function expectWritable(
  deps: Pick<LandingDeps, 'contents' | 'directories'>,
  { source, checkpoints }: Pick<Placing, 'checkpoints'> & Readonly<{ source: Place }>,
  { seen, into }: Readonly<{ seen: CheckpointId; into: CheckpointId }>,
  files: readonly FileBetween[],
  mayWrite: (paths: readonly RelativePath[]) => ReturnType<LandingDeps['permits']['mayWrite']>,
): Promise<void> {
  if (files.length === 0) return
  const { root } = source
  const linked = files.filter(({ from, to }) => from?.isLink === true || to?.isLink === true)
  const plain = files.filter(file => !linked.includes(file))
  const states = plain.flatMap(({ path, from, to }) =>
    [from, to].flatMap(side => (side === null ? [] : [{ path, state: side.state }])),
  )
  const { sizes } = kept(await checkpoints.sizes(states.map(({ state }) => state)))
  const large = new Set(states.filter((_, at) => sizes[at]! > MOST_BYTES).map(({ path }) => path))
  const not: FileNotWritten[] = [
    ...linked.map(({ path }) => ({ path, why: 'link' as const })),
    ...[...large].map(path => ({ path, why: 'too-large' as const })),
    ...(await notWritable(deps.contents, root, plain)),
  ]
  const may = await mayWrite(files.map(({ path }) => path))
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
