import { InlineNotice } from '@omne-harness/ui-kit'
import type { JSX } from 'react'

/** Above the tree and above an open file while nothing can be heard of their changes. */
export function StaleNotice({ why }: Readonly<{ why: string | null }>): JSX.Element | null {
  return why === null ? null : (
    <InlineNotice tone="neutral" role="status">
      <p>{why}</p>
    </InlineNotice>
  )
}
