import { createHash } from 'node:crypto'
import type { BlockId } from '@omne-harness/content-block'
import type { MessageId, SystemReminderMessage } from '@omne-harness/message'
import type { ResidentAdoption } from '@omne-harness/session-contract'

const VISIBLE = { toHuman: true, toModel: true } as const

/** What the model is told of the tools an adoption newly keeps: they are not declared until the next epoch, so they are called through Tools. */
export function adoptedNotice(
  seed: readonly unknown[],
  names: readonly string[],
): SystemReminderMessage {
  const text = [
    `Tools this session adopted after its tool declarations were fixed: ${names.join(', ')}.`,
    'They are not among your tool declarations until the history is next compacted.',
    'Until then call each through Tools: `inspect` shows a tool and its commands, `execute` runs one.',
  ].join(' ')
  const id = createHash('sha256')
    .update(JSON.stringify([seed, text]))
    .digest('base64url')
  return {
    id: `msg_${id}` as MessageId,
    role: 'system_reminder',
    blocks: [{ kind: 'text', id: `blk_${id}` as BlockId, visibility: VISIBLE, text }],
  }
}

/** The adoption with a notice of the residents it brings; the session writes it only when it admits them after a run. */
export function noticed<A extends ResidentAdoption>(seed: readonly unknown[], adoption: A): A {
  const names = adoption.residents.map(resident => resident.capability)
  return names.length === 0 ? adoption : { ...adoption, notice: adoptedNotice(seed, names) }
}
