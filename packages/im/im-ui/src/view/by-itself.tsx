import { IconButton, InlineNotice, RetryIcon, SettingRow, Switch } from '@omne-harness/ui-kit'
import { useState, type JSX } from 'react'
import type { HeldTools, ToolsOpened } from '../model/lent.ts'
import { letsReply, replyingAt, type ByItself as Item, type Replying } from '../model/replying.ts'

/** The switch writes the permission the settings show, and keeps nothing here. */
export function ByItself({
  label,
  item,
  target,
  tools,
  held,
  says,
}: Readonly<{
  label: string
  item: Item
  target: string
  tools: ToolsOpened | null
  held: HeldTools
  says: (now: Replying | null) => string
}>): JSX.Element {
  const [isTouched, setTouched] = useState(false)
  const now = replyingAt(held, target, item)
  const write = now?.write
  const isUnsure = write?.kind === 'unknown'
  const labelId = `${target}-${item}`
  return (
    <SettingRow
      label={label}
      labelId={labelId}
      hint={says(now)}
      notice={
        !isTouched || write === undefined || !('notice' in write) ? undefined : (
          <InlineNotice tone={isUnsure ? 'unknown' : 'caution'}>{write.notice.text}</InlineNotice>
        )
      }
    >
      {now === null || tools === null ? null : (
        <>
          {isTouched && isUnsure ? (
            <IconButton label="再看一眼" onClick={() => tools.confirm(now.key)}>
              <RetryIcon aria-hidden="true" />
            </IconButton>
          ) : null}
          <Switch
            aria-labelledby={labelId}
            checked={now.isOn}
            disabled={now.isBarred || write?.kind === 'submitting'}
            onCheckedChange={isOn => {
              setTouched(true)
              letsReply(tools, now, target, isOn)
            }}
          />
        </>
      )}
    </SettingRow>
  )
}
