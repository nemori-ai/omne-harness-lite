import type { FileDraft } from './draft-state.ts'
import type { FileSource } from './source.ts'

/** How the person keeps what they typed. `elsewhere`: under another name or place. `copy`: by taking the text away. */
export type WayToKeep = 'save' | 'elsewhere' | 'copy'

/** Null when there is nothing to keep. */
export function wayToKeep(
  state: FileDraft,
  { facts, saveElsewhere }: Pick<FileSource, 'facts' | 'saveElsewhere'>,
): WayToKeep | null {
  if (state.kind === 'clean') return null
  if (!state.isGone && facts().access.kind === 'writable') return 'save'
  return saveElsewhere === undefined ? 'copy' : 'elsewhere'
}
