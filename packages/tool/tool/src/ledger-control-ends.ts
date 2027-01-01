import type {
  ControlProgress,
  ControlRecord,
  DurableEvidence,
  ToolState,
  ToolTerminal,
} from '@omne-harness/tool-contract'
import { withdrawnBy } from './ledger-unstarted.ts'

export function controlFinished(progress: ControlProgress): boolean {
  return (
    progress.kind === 'stopped' ||
    progress.kind === 'already-ended' ||
    progress.kind === 'rejected' ||
    progress.kind === 'relation-changed'
  )
}

export function standingEnd(controls: readonly ControlRecord[]): ControlRecord | undefined {
  return controls.find(
    ({ intent, progress }) =>
      (intent.kind === 'stop' || intent.kind === 'withdraw') && progress.kind !== 'rejected',
  )
}

/** The end of a call in the name of the control that asked for it. */
export function endedBy({
  operation,
  intent,
}: Pick<ControlRecord, 'operation' | 'intent'>): Extract<ToolTerminal, { kind: 'interrupted' }> {
  const withdrawn = withdrawnBy(intent)
  return { kind: 'interrupted', cause: { kind: 'control', operation, withdrawn } }
}

/** What a control that was not finished is left at when its call ends on its own account. */
export function endedControls(
  controls: ToolState['controls'],
  evidence: DurableEvidence,
): ToolState['controls'] {
  return controls.map(control =>
    controlFinished(control.progress)
      ? control
      : { ...control, progress: { kind: 'already-ended', evidence } },
  )
}
