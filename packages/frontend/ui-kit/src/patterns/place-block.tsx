import { useId } from 'react'

import { OpenIcon } from '../icons/index.ts'
import { type DataAttributes } from './ai/data-attributes.ts'
import { CountPill } from './count-pill.tsx'
import { DisclosureContent, DisclosureTrigger } from './disclosure.tsx'
import { IconButton } from './icon-button.tsx'

export function PlaceBlock({
  name,
  line,
  fresh,
  waiting,
  open,
  onOpenChange,
  go,
  actions,
  children,
  ...data
}: DataAttributes & {
  readonly name: string
  readonly line: string | null
  readonly fresh: number
  readonly waiting: number
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly go?: Readonly<{ name: string; go: () => void }> | undefined
  readonly actions?: React.ReactNode
  readonly children: React.ReactNode
}): React.JSX.Element {
  const region = useId()
  return (
    <section
      {...data}
      className="place-block"
      data-state={open ? 'open' : 'closed'}
      role="region"
      aria-label={name}
    >
      <div className="place-block-head">
        <h3 className="place-block-heading">
          <DisclosureTrigger
            open={open}
            controls={region}
            onToggle={() => onOpenChange(!open)}
            className="place-block-press"
          >
            <span className="place-block-copy">
              <span className="place-block-name">{name}</span>
              {line === null || open ? null : <span className="place-block-line">{line}</span>}
            </span>
          </DisclosureTrigger>
        </h3>
        <span className="place-block-tail">
          {fresh > 0 ? <span className="place-block-fresh">{fresh} 条新的</span> : null}
          {waiting > 0 ? <CountPill count={waiting} label={`${waiting} 件等你`} /> : null}
          {go === undefined ? null : (
            <IconButton label={go.name} size="icon-compact" onClick={go.go}>
              <OpenIcon aria-hidden="true" />
            </IconButton>
          )}
          {actions}
        </span>
      </div>
      <div id={region}>
        <DisclosureContent open={open}>
          <div className="place-block-body">{children}</div>
        </DisclosureContent>
      </div>
    </section>
  )
}
