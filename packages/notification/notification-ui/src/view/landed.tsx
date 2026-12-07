import { InlineNotice, NoticeLine } from '@omne-harness/ui-kit'
import type { ReactNode } from 'react'
import { TEXTS, type Attachment } from '../model/preferences-machine.ts'

const KIND_OF: Readonly<Record<string, 'unknown' | 'unavailable'>> = {
  [TEXTS.unknown]: 'unknown',
  [TEXTS.unavailable]: 'unavailable',
}

/** What became of the last write on a landing, when it did not land: the sentence, on the row the write was made on. */
export function Landed({ held }: Readonly<{ held: Attachment | undefined }>): ReactNode {
  if (held?.kind === 'told')
    return (
      <InlineNotice tone="neutral">
        <p>{held.text}</p>
      </InlineNotice>
    )
  if (held?.kind !== 'failed') return null
  return <NoticeLine notice={{ kind: KIND_OF[held.text] ?? 'refused', text: held.text }} />
}
