import {
  because,
  FILE_PAGES,
  inWritingOrder,
  pathBelow,
  respellingsAmong,
  type CannotWrite,
  type CheckpointId,
  type FileNotWritten,
  type FileState,
  type RelativePath,
} from '@omne-harness/workspace-contract'
import { Hindered, kept } from '../copies/trouble.ts'
import type { Taking } from '../copy-txn.ts'
import { recordCopy, type InCopy, type LandingDeps } from './dependencies.ts'
import { fileWriterIn, type FileCame } from './file-writing.ts'
import { givingBack } from './given-back.ts'
import { asideSince } from './put-aside.ts'
import { countedWithout } from './merging-sides.ts'
import { stayingIn } from './removals.ts'
import { composed } from './rounds.ts'
import { respellDirectories, respellFiles } from './respelling.ts'
import { areAmong, between, eachContent, stateOf, type FileBetween } from './trees.ts'

const TRIES = 4
const aheadOf = (file: FileBetween) => ({
  ...file,
  now: stateOf(file.from),
  into: stateOf(file.to),
})

export type Taken = Readonly<{
  base: CheckpointId
  came: readonly FileBetween[]
  /** What did not get into it: that is counted from where it was, so it is still to come. */
  left: readonly FileNotWritten[]
}>

/** Writes into the copy what the source brought, whoever writes there meanwhile, and answers what the copy is counted from then. After a stop it is asked again and goes on. */
export async function takeIn(
  { contents }: Pick<LandingDeps, 'contents'>,
  landing: InCopy,
  taking: Taking,
): Promise<Taken> {
  const { checkpoints, inCopy, copy, line } = landing
  const write = fileWriterIn(contents, inCopy.root)
  const giveBack = givingBack({ contents }, landing, write)
  const left = new Map<RelativePath, CannotWrite>()

  /** Nothing is there, or directories with nothing in them, which no checkpoint tells of. */
  async function isFree(path: RelativePath): Promise<boolean> {
    const at = { ...inCopy.root, path }
    const there = await contents.stat(at)
    if (there.kind !== 'read') return there.kind === 'absent'
    if (there.value.kind !== 'directory') return false
    const git = await contents.stat({ ...at, path: pathBelow(path, '.git') })
    const listed = await contents.list(at, { limit: FILE_PAGES.entries })
    if (git.kind !== 'absent' || listed.kind !== 'read' || listed.value.next !== null) return false
    if (listed.value.skipped.length > 0) return false
    for (const { name } of listed.value.entries)
      if (!(await isFree(pathBelow(path, name)))) return false
    return true
  }

  async function came(file: FileBetween, answer: FileCame): Promise<FileCame['kind']> {
    if ('overwritten' in answer && answer.overwritten !== null)
      await giveBack(file, answer.overwritten)
    if (answer.kind === 'cannot') left.set(file.path, answer.why)
    else if (answer.kind === 'no-room') left.set(file.path, 'file-system')
    else if (answer.kind === 'gone') throw new Hindered('never', because('copy-gone'), 'copy')
    else if (answer.kind === 'away' || answer.kind === 'unknown')
      throw new Hindered('now', `${file.path} could not be written`, 'copy')
    return answer.kind
  }

  /** Whoever stopped may have put it aside, and it is not back yet. What a file had under its other name was put there by the system. */
  async function giveBackUntold(sinceMs: number): Promise<void> {
    const all = await between(checkpoints, taking.left, taking.into)
    const first = new Map(
      respellingsAmong(all.map(aheadOf)).map(({ from, to }) => [to.path, from.from]),
    )
    const files = all.map(file => ({ ...file, from: file.from ?? first.get(file.path) ?? null }))
    const paths = files.map(({ path }) => path)
    for (const { id, path } of await asideSince(contents, inCopy.root, paths, sinceMs))
      await giveBack(
        files.find(each => each.path === path)!,
        id,
      )
  }

  const lay = async (checkpoint: CheckpointId, files: readonly FileBetween[]) => {
    const paths = files.map(({ path }) => path)
    if (paths.length > 0)
      kept(await checkpoints.layFiles({ checkpoint, directory: inCopy.root.root, paths }))
  }

  const isDirectory = async (path: RelativePath) => {
    const there = await contents.stat({ ...inCopy.root, path })
    return there.kind === 'read' && there.value.kind === 'directory'
  }

  /** How it is to be, with whatever was written there since kept beside what came. */
  async function targetFrom(now: CheckpointId): Promise<CheckpointId> {
    if (now === taking.left || now === taking.into) return taking.into
    const sides = { base: taking.left, left: now, right: taking.into, line }
    const merge = kept(await checkpoints.merge(sides))
    if (merge.kind === 'merged') return merge.checkpoint
    merge.clashes.forEach(({ path }) => left.set(path, 'changing'))
    return merge.clean
  }

  if (taking.sinceMs !== undefined) await giveBackUntold(taking.sinceMs)
  for (let tries = 1; ; tries += 1) {
    const { checkpoint: now } = await recordCopy(landing, inCopy, line, taking.left)
    const target = await targetFrom(now)
    const isLeft = areAmong(left.keys())
    const files = (await between(checkpoints, now, target)).filter(file => !isLeft(file))
    if (files.length === 0) break
    if (tries > TRIES) {
      files.forEach(({ path }) => left.set(path, 'changing'))
      break
    }
    const ahead = files.map(aheadOf)
    await respellDirectories(contents, inCopy.root, files)
    const pairs = respellingsAmong(ahead).filter(
      ({ from, to }) => from.from?.isLink !== true && to.to?.isLink !== true,
    )
    const respelled = await respellFiles({ contents, checkpoints }, inCopy.root, pairs)
    for (const { pair, answer } of respelled) await came(pair.from, answer)
    if (respelled.length > 0) continue
    // No write on a condition makes a link, so what is there goes on one first.
    const written = inWritingOrder(ahead)
      .filter(file => file.to?.isLink !== true || file.from?.isLink === false)
      .filter(file => file.from?.isLink !== true)
      .map(file => ({
        file: file.to?.isLink === true ? { ...file, to: null } : file,
        states: [
          stateOf(file.from),
          file.to?.isLink === true ? null : stateOf(file.to),
        ] as FileState[],
      }))
    const inTheWay = new Set<RelativePath>()
    await eachContent(checkpoints, written, async ({ file }, [from = null, to = null]) => {
      const kind = await came(file, await write({ file, from, to }))
      if (kind === 'elsewhere') inTheWay.add(file.path)
    })
    const laid: FileBetween[] = []
    const isLeftNow = areAmong(left.keys())
    for (const file of files) {
      const { path, from, to } = file
      if (isLeftNow(file)) continue
      if (from?.isLink === true) laid.push(file)
      else if (to?.isLink === true || (from === null && inTheWay.has(path))) {
        if (await isFree(path)) laid.push(file)
        else if (!inTheWay.has(path) || (await isDirectory(path))) left.set(path, 'in-the-way')
      }
    }
    await lay(target, laid)
  }

  const stays = [...stayingIn(taking, copy.more)].filter(path => left.has(path))
  const was = new Map(stays.map(path => [path, null]))
  const before = await composed({ checkpoints, line }, copy.origin.base, was)
  const counted = { base: before, people: taking.base }
  const base = await countedWithout({ checkpoints, line }, counted, [...left.keys()])
  const all = await between(checkpoints, taking.left, taking.into)
  const isLeft = areAmong(left.keys())
  const inCopyNow = all.filter(file => !isLeft(file))
  return { base, came: inCopyNow, left: [...left].map(([path, why]) => ({ path, why })) }
}
