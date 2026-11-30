import { ReadBlock } from '@omne-harness/ui-kit'
import type { JSX } from 'react'
import { blockReadOf, type PaneProps } from './pane.ts'

export function DestinationsPane({ driver, state }: PaneProps): JSX.Element {
  return (
    <ReadBlock read={blockReadOf(state.destinations)} onRetry={() => driver.retry('destinations')}>
      {() => null}
    </ReadBlock>
  )
}
