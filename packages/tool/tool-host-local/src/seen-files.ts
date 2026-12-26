import { changedLines, linesOf, type LineChangeSteps } from '@omne-harness/line-changes'
import { workspaceCodec } from '@omne-harness/legal-identity'
import type { FileContentDigest } from '@omne-harness/tool-contract'
import type { CallAccess } from '@omne-harness/tool-contract/provider'
import type { ChangedNow, SeenFiles } from '@omne-harness/tool-definitions'
import { textOf, type FileTouches } from './file-touches.ts'
import type { SeenContents } from './seen-contents.ts'

/** What whoever a call works for last read or wrote of a file. */
export type SeenFilesSource<P> = Readonly<{
  /** `now` is what the file holds. Null: there is no record of it, or it cannot be told. */
  lastSeen(
    input: CallAccess<P> &
      Readonly<{ workspace: string; instance: string; path: string; now: FileContentDigest }>,
  ): Promise<FileContentDigest | null>
  /** How often a change is judged and tried anew when the file is written to at that very moment. */
  attempts: number
  /** Of what calls read and wrote, so much is kept in memory, to tell which lines changed since. */
  keptBytes: number
}>

function changedSince(
  before: Uint8Array | undefined,
  now: Uint8Array | null,
  spent: LineChangeSteps,
): readonly ChangedNow[] | null {
  const [old, text] = [before && textOf(before), now && textOf(now)]
  if (typeof old !== 'string' || typeof text !== 'string') return null
  return changedLines(linesOf(old), linesOf(text), spent).map(({ before: gone, after }) => ({
    afterLine: after.start,
    count: after.count,
    removed: gone.count,
  }))
}

const NOT_KNOWN = Object.freeze({ kind: 'not-known' as const })

/** The files of a call as whoever it works for saw them last. */
export function createSeenFiles<P>(
  input: Readonly<{
    access: CallAccess<P>
    look: SeenFiles['look']
    touches: FileTouches
    source: SeenFilesSource<P> | undefined
    contents: SeenContents | undefined
  }>,
): SeenFiles {
  const { access, look, touches, source, contents } = input
  const spent: LineChangeSteps = { steps: 0 }
  return Object.freeze({
    look,
    attempts: source?.attempts ?? 1,
    shown: (path: string) => touches.shown(path),
    notAllShown: (path: string) => touches.notAllShown(path),
    async since(path: string) {
      const looked = touches.lookedAt(path)
      if (source === undefined || looked === undefined) return NOT_KNOWN
      const { workspace, path: below, content } = looked
      const id = workspaceCodec.encode(workspace.id)
      if (!id.ok) return NOT_KNOWN
      const last = await source
        .lastSeen({
          ...access,
          workspace: id.value,
          instance: workspace.instance,
          path: below,
          now: content.digest,
        })
        .catch(() => null)
      if (last === null) return NOT_KNOWN
      if (last === content.digest) return { kind: 'same' as const }
      const lines = changedSince(contents?.of(last), content.bytes, spent)
      return { kind: 'changed' as const, lines }
    },
  } satisfies SeenFiles)
}
