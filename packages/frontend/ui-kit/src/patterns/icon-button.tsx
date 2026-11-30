import { createContext, Fragment, useContext } from 'react'

import { Button } from '../controls/button.tsx'
import { cn } from '../lib/utils.ts'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../controls/tooltip.tsx'
import { KeyCap } from './key-cap.tsx'

const TOOLTIP_DELAY_MS = 500
const TOOLTIP_SKIP_DELAY_MS = 300

const TooltipScope = createContext(false)
const QUIET_INK =
  'text-ink-muted hover:text-ink-primary focus-visible:text-ink-primary aria-expanded:text-ink-primary aria-pressed:text-ink-primary'

let keyboardUsed = false
if (typeof window !== 'undefined')
  window.addEventListener(
    'keydown',
    () => {
      keyboardUsed = true
    },
    { capture: true, once: true },
  )

export function AppTooltipProvider({
  children,
  labelsOnly = false,
}: {
  readonly children: React.ReactNode

  readonly labelsOnly?: boolean
}): React.JSX.Element {
  return (
    <TooltipScope.Provider value={true}>
      <TooltipProvider
        delayDuration={TOOLTIP_DELAY_MS}
        skipDelayDuration={TOOLTIP_SKIP_DELAY_MS}
        disableHoverableContent={labelsOnly}
      >
        {children}
      </TooltipProvider>
    </TooltipScope.Provider>
  )
}

function LocalTooltipScope({
  children,
}: {
  readonly children: React.ReactNode
}): React.JSX.Element {
  return <TooltipProvider delayDuration={TOOLTIP_DELAY_MS}>{children}</TooltipProvider>
}

type IconButtonProps = Omit<React.ComponentProps<typeof Button>, 'aria-label' | 'title'> & {
  readonly label: string

  readonly tooltipSide?: 'top' | 'right' | 'bottom' | 'left'
  readonly shortcut?: () => string | undefined
}

function Shortcut({ read }: { readonly read: () => string | undefined }): React.JSX.Element | null {
  const keys = read()
  return keys === undefined ? null : <KeyCap>{keys}</KeyCap>
}

export function ActionTooltip({
  label,
  side = 'top',
  shortcut,
  children,
}: {
  readonly label: string
  readonly side?: IconButtonProps['tooltipSide']
  readonly shortcut?: IconButtonProps['shortcut']
  readonly children: React.ReactElement
}): React.JSX.Element {
  const Scope = useContext(TooltipScope) ? Fragment : LocalTooltipScope
  return (
    <Scope>
      <Tooltip>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent side={side} sideOffset={4} className="omne-action-tooltip">
          <span>{label}</span>
          {shortcut === undefined ? null : <Shortcut read={shortcut} />}
        </TooltipContent>
      </Tooltip>
    </Scope>
  )
}

export function IconButton({
  label,
  tooltipSide = 'top',
  shortcut,
  variant = 'ghost',
  size = 'icon',
  children,
  className,
  ...props
}: IconButtonProps): React.JSX.Element {
  return (
    <ActionTooltip
      label={label}
      side={tooltipSide}
      {...(shortcut === undefined ? {} : { shortcut })}
    >
      <Button
        variant={variant}
        size={size}
        aria-label={label}
        className={variant === 'ghost' ? cn(QUIET_INK, className) : className}
        {...props}
        onFocus={event => {
          props.onFocus?.(event)
          if (!keyboardUsed) event.preventDefault()
        }}
      >
        {children}
      </Button>
    </ActionTooltip>
  )
}
