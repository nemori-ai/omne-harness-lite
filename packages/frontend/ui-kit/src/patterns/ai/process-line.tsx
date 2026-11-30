import { useId, useState } from 'react'

import type { Icon as SetIcon } from '../../icons/index.ts'
import { DisclosureContent } from '../disclosure.tsx'
import type { DataAttributes } from './data-attributes.ts'
import { TraceHeader } from './trace.tsx'

export function ProcessLine({
  icon,
  name,
  word,
  live = false,
  light = false,
  end,
  note,
  children,
  ...data
}: DataAttributes & {
  readonly icon?: SetIcon | undefined
  readonly name: React.ReactNode
  readonly word?: React.ReactNode
  readonly live?: boolean
  readonly light?: boolean
  readonly end?: React.ReactNode
  readonly note?: React.ReactNode
  readonly children: React.ReactNode
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const region = useId()
  return (
    <div className="omne-process" data-weight={light ? 'light' : undefined} {...data}>
      <div className="omne-process-head">
        <TraceHeader
          state={live ? 'live' : 'settled'}
          quiet
          announce={false}
          {...(icon === undefined ? {} : { icon })}
          label={
            <span className="omne-process-label">
              {name}
              {word}
            </span>
          }
          expanded={open}
          controls={region}
          onToggle={() => setOpen(!open)}
        />
        {end === undefined ? null : <span className="omne-process-end">{end}</span>}
      </div>
      {note}
      <div id={region}>
        <DisclosureContent open={open}>
          <div className="omne-process-body">{children}</div>
        </DisclosureContent>
      </div>
    </div>
  )
}
