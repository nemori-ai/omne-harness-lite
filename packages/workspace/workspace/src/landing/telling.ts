import { lineChanges } from '@omne-harness/line-changes'
import {
  roundsOf,
  type ChangedFile,
  type LandingWork,
  type RelativePath,
} from '@omne-harness/workspace-contract'
import { versionOf } from '../content-parts.ts'
import type { LandingDeps } from './dependencies.ts'
import { eachContent, type FileBetween } from './trees.ts'
import type { Writing } from './writing.ts'

const textOf = (bytes: Uint8Array | null): string | null => {
  if (bytes === null) return ''
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}

function changedFile(
  { path, from, to }: FileBetween,
  before: Uint8Array | null,
  after: Uint8Array | null,
): ChangedFile {
  const was = before === null ? null : versionOf(before)
  if (to === null) return { kind: 'removed', path, before: was }
  const [old, now] = [textOf(before), textOf(after)]
  return {
    kind: 'written',
    path,
    before: from === null ? 'absent' : was,
    after: after === null ? null : versionOf(after),
    lines: old === null || now === null ? null : lineChanges(old, now),
  }
}

/** Whoever works in the source hears of what came, as of any other change. Told again after a stop, it is the same change. */
export async function tellOfRound(
  { changes, now, diagnose }: Pick<LandingDeps, 'changes' | 'now' | 'diagnose'>,
  { checkpoints, source, copy, ask, work }: Writing,
  done: LandingWork,
  all: ReadonlyMap<RelativePath, FileBetween>,
): Promise<void> {
  const files: ChangedFile[] = []
  const written = roundsOf({ ...done, rounds: [] })
    .flat()
    .flatMap(({ path }) => all.get(path) ?? [])
    .map(file => ({ file, states: [file.from?.state ?? null, file.to?.state ?? null] }))
  await eachContent(checkpoints, written, async ({ file }, [before = null, after = null]) => {
    files.push(changedFile(file, before, after))
  })
  if (files.length === 0) return
  const { line: reference, name } = copy.origin
  const { tenant } = source.root
  const recorded = await changes.record(tenant, source.at, {
    id: `${ask.landing}:${work.rounds.length}`,
    atMs: now(),
    by: { reference, name },
    files,
  })
  if (recorded.kind === 'recorded') return
  diagnose(`the landing ${ask.landing} wrote to ${source.at.instance} and it was not recorded`)
  await changes.missed(tenant, source.at, 'try-on')
}
