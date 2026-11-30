import { ReadBlock } from '@omne-harness/ui-kit'
import type { JSX } from 'react'
import { blockReadOf, type PaneProps } from './pane.ts'

export function SubscriptionsPane({ driver, state }: PaneProps): JSX.Element {
  return (
    <ReadBlock
      read={blockReadOf(state.subscriptions)}
      onRetry={() => driver.retry('subscriptions')}
    >
      {() => null}
    </ReadBlock>
  )
}
