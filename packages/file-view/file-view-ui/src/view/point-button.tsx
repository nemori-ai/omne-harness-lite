import { BesideChosen, IconButton, MentionIcon } from '@omne-harness/ui-kit'
import type { RefObject } from 'react'

export const POINT = '指给 agent'

export function PointButton({ onPoint }: Readonly<{ onPoint: () => void }>) {
  return (
    <IconButton
      label={POINT}
      size="icon-compact"
      onMouseDown={event => event.preventDefault()}
      onClick={onPoint}
    >
      <MentionIcon aria-hidden="true" />
    </IconButton>
  )
}

/** The same button beside what is chosen, for as long as it is and wherever it scrolls to. */
export const PointBeside = ({
  bar,
  chosen,
  onPoint,
}: Readonly<{ bar: RefObject<HTMLElement | null>; chosen: object; onPoint: () => void }>) => (
  <BesideChosen root={() => bar.current?.parentElement ?? null} chosen={chosen}>
    <PointButton onPoint={onPoint} />
  </BesideChosen>
)
