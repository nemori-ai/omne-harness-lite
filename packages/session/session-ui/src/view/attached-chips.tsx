import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  LockIcon,
  MatterIcon,
} from '@omne-harness/ui-kit'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { fitting } from '../model/chip-fold.ts'
import type { Chip, ChipAction } from '../model/line-chips.ts'

const CHIP_ICONS = { drb: MatterIcon, 'read-only': LockIcon } as const

function ChipFace({ chip }: { readonly chip: Chip }) {
  const ChipIcon = chip.icon === undefined ? null : CHIP_ICONS[chip.icon]
  return (
    <>
      {ChipIcon === null ? null : <ChipIcon aria-hidden="true" />}
      <span>{chip.words}</span>
      {chip.aside === undefined ? null : (
        <>
          {' '}
          <span className="omne-attached-aside">{chip.aside}</span>
        </>
      )}
    </>
  )
}

/** One workspace of the line. With one thing to do a press does it; with more it opens them as a menu. */
export function PlaceChip({ chip, open }: { readonly chip: Chip; readonly open: boolean }) {
  const trigger = useRef<HTMLButtonElement>(null)
  const chosen = useRef<ChipAction | null>(null)
  const { actions = [], asks } = chip
  const [first, ...others] = actions
  if (first === undefined)
    return (
      <span className="omne-attached-chip" title={chip.hint} aria-busy={chip.goes}>
        <ChipFace chip={chip} />
      </span>
    )
  const face = (press?: () => void): ReactNode => (
    <Button
      ref={trigger}
      variant="ghost"
      size="compact"
      className="omne-attached-chip"
      title={chip.hint}
      {...(press === undefined
        ? {}
        : { onClick: press, 'aria-haspopup': 'dialog', 'aria-expanded': open })}
    >
      <ChipFace chip={chip} />
    </Button>
  )
  if (others.length === 0 && asks !== true) return face(first.run)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{face()}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="top"
        onCloseAutoFocus={event => {
          event.preventDefault()
          trigger.current?.focus({ preventScroll: true })
          // What it opens takes the focus from the chip, so only once the menu let go of it.
          chosen.current?.run()
          chosen.current = null
        }}
      >
        {actions.map(({ why = null, note = null, ...action }) => (
          <DropdownMenuItem
            key={action.label}
            aria-disabled={why !== null}
            onSelect={event => {
              // The keys still come to it and it still reads why; only nothing comes of choosing it.
              if (why === null) chosen.current = action
              else event.preventDefault()
            }}
          >
            {(why ?? note) === null ? (
              action.label
            ) : (
              <span className="omne-session-option-text">
                {action.label}
                <span className="omne-session-option-detail">{why ?? note}</span>
              </span>
            )}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const MORE = 'more'
const widthOf = (element: Element | undefined): number =>
  element === undefined ? 0 : (element as HTMLElement).offsetWidth

/** How many of the chips stand on one line; all while they are measured. */
function useFitting(words: string, open: boolean) {
  const row = useRef<HTMLSpanElement>(null)
  const [shown, setShown] = useState<number | null>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => setShown(null), [words, width, open])
  useLayoutEffect(() => {
    const element = row.current
    if (element === null || shown !== null || open) return
    const chips = [...element.querySelectorAll('.omne-attached-chip')]
    const tail = chips.at(-1)?.getAttribute('data-chip') === MORE ? chips.pop() : undefined
    const end = element.querySelector('[data-end]') ?? undefined
    setShown(
      fitting(chips.map(widthOf), {
        room: element.clientWidth,
        gap: Number.parseFloat(getComputedStyle(element).columnGap) || 0,
        end: widthOf(end),
        more: widthOf(tail),
      }),
    )
  }, [shown, open])
  useLayoutEffect(() => {
    const element = row.current
    if (element === null || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => setWidth(element.clientWidth))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return { row, shown }
}

/** The chips on one line, with those there is no room for one press away. `end` always stands. */
export function ChipRow({
  chips,
  open,
  end,
}: {
  readonly chips: readonly Chip[]
  readonly open: boolean
  readonly end: ReactNode
}) {
  const [unfolded, unfold] = useState(false)
  const words = chips
    .map(({ words: each, icon = '', aside = '' }) => `${icon}${each} ${aside}`)
    .join('\n')
  const { row, shown } = useFitting(words, unfolded)
  const isMeasured = shown !== null
  const count = unfolded || !isMeasured ? chips.length : Math.min(shown, chips.length)
  const rest = chips.length - count
  const label = unfolded ? '收起' : `另外 ${String(isMeasured ? rest : chips.length)} 个`
  const isFolding = unfolded || !isMeasured || rest > 0
  return (
    <span
      ref={row}
      className="omne-attached-chips"
      data-measuring={(!isMeasured && !unfolded) || undefined}
      data-unfolded={unfolded || undefined}
    >
      {chips.slice(0, count).map(chip => (
        <PlaceChip key={chip.key} chip={chip} open={open} />
      ))}
      {isFolding && chips.length > 1 ? (
        <Button
          variant="ghost"
          size="compact"
          className="omne-attached-chip"
          data-chip={MORE}
          aria-expanded={unfolded}
          onClick={() => unfold(was => !was)}
        >
          {label}
        </Button>
      ) : null}
      {end === null ? null : <span data-end="">{end}</span>}
    </span>
  )
}
