import { useRef } from 'react'

import { Input } from '../controls/input.tsx'
import { CloseIcon, SearchIcon } from '../icons/index.ts'
import { cn } from '../lib/utils.ts'
import { type DataAttributes } from './ai/data-attributes.ts'
import { GlideMenu } from './ai/glide-menu.tsx'
import { IconButton } from './icon-button.tsx'
import { useMotionCue } from '../motion/motion.ts'
import { PageHeader } from './page-header.tsx'

export function ListReadingPage({
  title,
  titleId,
  description,
  actions,
  detail,
  className,
  children,
  ...data
}: DataAttributes & {
  readonly title: React.ReactNode
  readonly titleId?: string
  readonly description?: React.ReactNode
  readonly actions?: React.ReactNode
  readonly detail: boolean
  readonly className?: string
  readonly children: React.ReactNode
}): React.JSX.Element {
  return (
    <div {...data} className={cn('list-reading', className)} data-detail={detail}>
      <PageHeader
        title={title}
        {...(titleId !== undefined && { titleId })}
        description={description}
        actions={actions}
      />
      {children}
    </div>
  )
}

export function ListReadingWorkspace({
  detail,
  empty = false,
  className,
  children,
}: {
  readonly detail: boolean
  readonly empty?: boolean
  readonly className?: string
  readonly children: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      className={cn('list-reading-workspace', className)}
      data-detail={detail}
      data-empty={empty}
    >
      {children}
    </div>
  )
}

export function ListReadingDirectory({
  search,
  filters,
  className,
  children,
  ...data
}: DataAttributes & {
  readonly search?: React.ReactNode
  readonly filters?: React.ReactNode
  readonly className?: string
  readonly children: React.ReactNode
}): React.JSX.Element {
  return (
    <div {...data} className={cn('list-reading-directory', className)}>
      {search}
      {filters !== undefined && <div className="list-reading-filters">{filters}</div>}
      <GlideMenu className="list-reading-list">{children}</GlideMenu>
    </div>
  )
}

export function DirectorySearch({
  value,
  onChange,
  label,
  clearLabel,
  maxLength,
  input,
}: {
  readonly value: string
  readonly onChange: (value: string) => void
  readonly label: string
  readonly clearLabel: string
  readonly maxLength?: number
  readonly input?: Omit<React.ComponentProps<'input'>, 'ref' | 'value' | 'onChange'>
}): React.JSX.Element {
  const field = useRef<HTMLInputElement>(null)
  return (
    <div className="list-reading-search">
      <SearchIcon aria-hidden="true" />
      <Input
        ref={field}
        data-keyboard-search=""
        aria-label={label}
        placeholder={label}
        value={value}
        {...(maxLength !== undefined && { maxLength })}
        onChange={event => onChange(event.target.value)}
        {...input}
      />
      {value !== '' && (
        <IconButton
          className="list-reading-search-clear"
          size="icon-compact"
          type="button"
          label={clearLabel}
          onClick={() => {
            onChange('')
            field.current?.focus()
          }}
        >
          <CloseIcon aria-hidden="true" />
        </IconButton>
      )}
    </div>
  )
}

export function ListReadingRow({
  title,
  mark,
  facts,
  time,
  selected = false,
  onSelect,
  id,
  className,
  ...data
}: DataAttributes & {
  readonly title: React.ReactNode
  readonly mark?: React.ReactNode
  readonly facts?: React.ReactNode
  readonly time?: React.ReactNode
  readonly selected?: boolean
  readonly onSelect: () => void
  readonly id?: string
  readonly className?: string
}): React.JSX.Element {
  return (
    <button
      {...data}
      type="button"
      id={id}
      data-control="row"
      data-glide-row=""
      aria-current={selected ? 'true' : undefined}
      className={cn('list-reading-row', className)}
      onClick={onSelect}
    >
      <span className="list-reading-row-mark" aria-hidden="true">
        {mark}
      </span>
      <span className="list-reading-row-body">
        <span className="list-reading-row-title">{title}</span>
        {facts !== undefined && <span className="list-reading-row-facts">{facts}</span>}
      </span>
      {time !== undefined && <span className="list-reading-row-time">{time}</span>}
    </button>
  )
}

export function ListReadingMain({
  reading = null,
  className,
  children,
  ...data
}: DataAttributes & {
  readonly reading?: string | null
  readonly className?: string
  readonly children: React.ReactNode
}): React.JSX.Element {
  const node = useRef<HTMLDivElement>(null)
  useMotionCue(node, reading, { kind: 'content' })
  return (
    <div {...data} ref={node} className={cn('list-reading-main', className)}>
      {children}
    </div>
  )
}

export function ReadingToolbar({
  name,
  back,
  origin,
  children,
}: {
  readonly name: React.ReactNode
  readonly back?: React.ReactNode
  readonly origin?: React.ReactNode
  readonly children?: React.ReactNode
}): React.JSX.Element {
  return (
    <header className="list-reading-toolbar">
      {back}
      <div className="list-reading-toolbar-heading">
        <span className="list-reading-toolbar-name">{name}</span>
        {origin !== undefined && <p className="list-reading-origin">{origin}</p>}
      </div>
      {children !== undefined && <div className="list-reading-toolbar-actions">{children}</div>}
    </header>
  )
}

export function ReadingDocument({
  children,
}: {
  readonly children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="list-reading-scroll">
      <div className="list-reading-document">{children}</div>
    </div>
  )
}

export function ReadingState({
  children,
}: {
  readonly children: React.ReactNode
}): React.JSX.Element {
  return <div className="list-reading-state">{children}</div>
}
