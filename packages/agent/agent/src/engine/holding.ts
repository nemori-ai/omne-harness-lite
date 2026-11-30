import type { ContentBlock } from '@omne-harness/content-block'
import type { LoopRecordRead } from '@omne-harness/agent-contract'
import { askTool } from '../loop/contact.ts'
import type { LoopDrive } from './drive.ts'

// A wait only on calls the callees took goes on, reading nothing, while each still holds its call; any other wait
// steps at the check: a missing dependency is tried again, a lost event is read, a call let go is settled.
export async function stillHeld<P, B extends ContentBlock>(
  drive: LoopDrive<P, B>,
  read: LoopRecordRead | null,
): Promise<boolean> {
  if (read === null || drive.dependency || drive.controlsOwed) return false
  let asked = 0
  for (const { action, pending } of read.effects) {
    if (pending.kind === 'model') {
      const held = await drive.models.holds(pending)
      if (held === false) return false
      if (held === true) asked += 1
      continue
    }
    if (pending.kind !== 'tool' || pending.association !== 'associated') continue
    if (!drive.contacted.has(action)) continue
    const answer = await askTool(drive.deps, drive.access, pending)
    asked += 1
    if ('failure' in answer || answer.ok === 'holding' || answer.ok === 'unknown') continue
    if (answer.ok === 'not-accepted') drive.contacted.delete(action)
    return false
  }
  return asked > 0
}
