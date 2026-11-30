import { ReadBlock } from '@omne-harness/ui-kit'
import type { JSX } from 'react'
import { blockReadOf, type PaneProps } from './pane.ts'

export function StrategyPane({ driver, state }: PaneProps): JSX.Element {
  return (
    <ReadBlock read={blockReadOf(state.strategy)} onRetry={() => driver.retry('strategy')}>
      {() => null}
    </ReadBlock>
  )
}
