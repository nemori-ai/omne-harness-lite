import { InlineNotice } from '@omne-harness/ui-kit'
import type { JSX } from 'react'

/** Above the tree and above an open file while nothing can be heard of their changes. */
export function StaleNotice({ behind }: Readonly<{ behind: boolean }>): JSX.Element | null {
  return behind ? (
    <InlineNotice tone="neutral" role="status">
      <p>连接断了，看到的可能是旧的。连上后会自己更新。</p>
    </InlineNotice>
  ) : null
}
