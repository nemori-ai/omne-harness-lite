import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  LoadingIndicator,
  TimeIcon,
} from '@omne-harness/ui-kit'
import type { JSX } from 'react'
import type { InboxDriver } from '../model/inbox-driver.ts'
import { instantAt, snoozeTimes, wallNow } from '../model/snooze-times.ts'
import { notificationRowSnooze } from '../parts.ts'

export type SnoozeMenuProps = Readonly<{
  rowKey: string
  driver: InboxDriver
  busy: boolean
  /** Whether the row is put off now: then it can be brought back at once. */
  snoozed: boolean
}>

export function SnoozeMenu({ rowKey, driver, busy, snoozed }: SnoozeMenuProps): JSX.Element {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton label="稍后再提醒" size="icon-compact" aria-busy={busy || undefined}>
          {busy ? <LoadingIndicator size="sm" /> : <TimeIcon aria-hidden="true" />}
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" {...notificationRowSnooze.props}>
        {snoozeTimes(wallNow()).map(({ label, at }) => (
          <DropdownMenuItem key={label} onSelect={() => driver.snooze(rowKey, instantAt(at))}>
            {label}
          </DropdownMenuItem>
        ))}
        {snoozed ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => driver.snooze(rowKey, null)}>
              现在就提醒
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
