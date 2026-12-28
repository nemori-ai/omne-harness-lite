import { BackIcon, IconButton, useReducedMotion } from '@omne-harness/ui-kit'

export function WayToEnd({
  away,
  toEnd,
}: {
  readonly away: boolean
  readonly toEnd: (smooth: boolean) => void
}) {
  const still = useReducedMotion()
  return (
    <div className="omne-conversation-end" data-shown={away ? 'true' : undefined}>
      <IconButton
        label="回到末尾"
        tabIndex={away ? 0 : -1}
        aria-hidden={away ? undefined : true}
        onClick={() => toEnd(!still)}
      >
        <BackIcon aria-hidden="true" className="-rotate-90" />
      </IconButton>
    </div>
  )
}
