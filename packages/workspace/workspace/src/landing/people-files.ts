import {
  peopleHave,
  type CheckpointId,
  type FileState,
  type RelativePath,
} from '@omne-harness/workspace-contract'
import { kept } from '../copies/trouble.ts'
import type { AsideKept } from '../copy-txn.ts'
import type { Landing } from './dependencies.ts'
import { placed } from './rounds.ts'
import { between, stateOf } from './trees.ts'

export type PeopleHave = Readonly<{
  checkpoint: CheckpointId
  /** What was put aside and goes together with nothing that is there now: it is for the agent to see to. */
  apart: readonly AsideKept[]
}>

/** The source as it would be without this landing: what others wrote in the instant it did belongs in it. */
export async function peopleIn(
  { checkpoints, line }: Pick<Landing, 'checkpoints' | 'line'>,
  seen: CheckpointId,
  aside: readonly AsideKept[],
): Promise<PeopleHave> {
  if (aside.length === 0) return { checkpoint: seen, apart: [] }
  const withFile = async (path: RelativePath, state: FileState) =>
    kept(await checkpoints.compose({ into: seen, files: [{ path, kind: 'state', state }], line }))
      .checkpoint

  async function merged(
    path: RelativePath,
    base: FileState,
    left: FileState,
    right: FileState,
  ): Promise<Readonly<{ state: FileState }> | null> {
    if (left === base) return { state: right }
    if (right === base || left === right) return { state: left }
    const [one, two, three] = await Promise.all(
      [base, left, right].map(each => withFile(path, each)),
    )
    const merge = kept(await checkpoints.merge({ base: one!, left: two!, right: three!, line }))
    return merge.kind === 'merged' ? { state: await stateAt(path, merge.checkpoint) } : null
  }

  async function stateAt(path: RelativePath, at: CheckpointId): Promise<FileState> {
    const nothing = await withFile(path, null)
    const file = (await between(checkpoints, nothing, at)).find(each => each.path === path)
    return stateOf(file?.to ?? null)
  }

  const apart: AsideKept[] = []
  const found = new Map<RelativePath, FileState>()
  for (const each of aside) {
    const { path, written } = each
    if (found.has(path)) {
      const both = await merged(path, written.now, found.get(path)!, each.theirs)
      if (both === null) apart.push(each)
      else found.set(path, both.state)
      continue
    }
    const now = await stateAt(path, seen)
    const { from, merges } = peopleHave(each, now)
    let state: Readonly<{ state: FileState }> | null = { state: from }
    for (const { base, right } of merges)
      state = state === null ? null : await merged(path, base, state.state, right)
    if (state === null) {
      const without = (await merged(path, written.into, written.people, now)) ?? { state: now }
      state = await merged(path, written.now, without.state, each.theirs)
      if (state === null) apart.push(each)
      state ??= without
    }
    found.set(path, state.state)
  }
  const { checkpoint, left } = await placed({ checkpoints, line }, seen, found)
  const inTheWay = aside.filter(each => left.has(each.path) && !apart.includes(each))
  return { checkpoint, apart: [...apart, ...inTheWay] }
}
