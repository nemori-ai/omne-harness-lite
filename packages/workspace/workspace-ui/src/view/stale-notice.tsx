import { InlineNotice } from '@omne-harness/ui-kit'
import type { JSX } from 'react'
import { STALE } from '../model/words.ts'

/** Above the tree and above an open file while nothing can be heard of their changes. */
export function StaleNotice({ behind }: Readonly<{ behind: boolean }>): JSX.Element | null {
  return behind ? (
    <InlineNotice tone="neutral" role="status">
      <p>{STALE}</p>
    </InlineNotice>
  ) : null
}
