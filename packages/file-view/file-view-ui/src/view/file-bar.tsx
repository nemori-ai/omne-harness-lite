import {
  Button,
  DoneIcon,
  IconButton,
  MoreIcon,
  Popover,
  PopoverContent,
  PopoverTrigger,
  useSizeFactor,
  WarningIcon,
} from '@omne-harness/ui-kit'
import { useEffect, useState, type ReactNode, type RefObject } from 'react'
import type { SourceFacts } from '@omne-harness/file-view-contract'

/** Narrower than this, everything but saving goes into a menu. */
const NARROW = 440

export type FileStatus = Readonly<{ kind: 'saved' | 'only-here'; text: string }>

function useNarrow(bar: RefObject<HTMLElement | null>, isAsked: boolean): boolean {
  const [isNarrow, setNarrow] = useState(false)
  const factor = useSizeFactor()
  useEffect(() => {
    const { current } = bar
    if (!isAsked || current === null || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? 0
      if (width > 0) setNarrow(width < NARROW * factor)
    })
    observer.observe(current)
    return () => observer.disconnect()
  }, [bar, factor, isAsked])
  return isAsked && isNarrow
}

function Folded({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <IconButton label="更多" size="icon-compact">
          <MoreIcon aria-hidden="true" />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent align="end" className="omne-preview-more">
        {children}
      </PopoverContent>
    </Popover>
  )
}

function StatusWord({ status: { kind, text } }: Readonly<{ status: FileStatus }>) {
  const Sign = kind === 'saved' ? DoneIcon : WarningIcon
  return (
    <span role="status" className="omne-file-status" data-kind={kind} title={text}>
      <Sign aria-hidden="true" />
      <span>{text}</span>
    </span>
  )
}

/** The one row over a file: what it is, what its view can do, and saving, which stays when the row is narrow. */
export function FileBar({
  bar,
  facts,
  status,
  setTools,
  openWith,
  actions,
  point,
  keeping,
}: Readonly<{
  bar: RefObject<HTMLDivElement | null>
  facts: SourceFacts
  status: FileStatus | null
  setTools: (place: HTMLElement | null) => void
  openWith: ReactNode
  actions: ReactNode
  point: ReactNode
  keeping: ReactNode
}>) {
  const isNarrow = useNarrow(bar, keeping !== null)
  const tools = (
    <>
      <div ref={setTools} className="omne-preview-actions" />
      {openWith}
      {actions}
    </>
  )
  return (
    <div ref={bar} className="omne-preview-bar" data-narrow={isNarrow}>
      <p className="omne-preview-name" title={`${facts.name} · ${facts.origin}`}>
        <strong>{facts.name}</strong>
        <span>{facts.origin}</span>
      </p>
      {status === null ? null : <StatusWord status={status} />}
      {facts.remark === undefined ? null : (
        <span role="status" className="omne-file-remark" title={facts.remark}>
          {facts.remark}
        </span>
      )}
      {point}
      {isNarrow ? <Folded>{tools}</Folded> : tools}
      {keeping}
    </div>
  )
}

/** How the person keeps what they typed, or why they cannot. */
export type Keeping =
  | Readonly<{ kind: 'save'; isDrafted: boolean; isSaving: boolean; run: () => void }>
  | Readonly<{ kind: 'elsewhere'; isAsking: boolean; run: () => void }>
  | Readonly<{ kind: 'copy'; text: () => string }>

function CopyAll({ text }: Readonly<{ text: () => string }>) {
  const [word, setWord] = useState('复制全文')
  return (
    <Button
      size="compact"
      onClick={() =>
        void navigator.clipboard.writeText(text()).then(
          () => setWord('已复制'),
          () => setWord('没有复制成'),
        )
      }
    >
      {word}
    </Button>
  )
}

export function KeepButton({ keeping }: Readonly<{ keeping: Keeping }>) {
  switch (keeping.kind) {
    case 'copy':
      return <CopyAll text={keeping.text} />
    case 'elsewhere':
      return (
        <Button size="compact" disabled={keeping.isAsking} onClick={keeping.run}>
          另存到…
        </Button>
      )
    case 'save':
      return (
        <Button
          size="compact"
          disabled={!keeping.isDrafted || keeping.isSaving}
          onClick={keeping.run}
        >
          {keeping.isSaving ? '在存' : '保存'}
        </Button>
      )
  }
}

export function ReadOnlyWord({ reason }: Readonly<{ reason: string }>) {
  return (
    <span className="omne-file-read-only" title={`只读：${reason}`}>
      只读<span>{reason}</span>
    </span>
  )
}
