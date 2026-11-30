import { Component, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { ShellService } from '@omne-harness/shell-contract/cordis'
import { CloseIcon, IconButton } from '@omne-harness/ui-kit'
import type { DeskClient } from './desk.ts'
import { mirrorRoot } from './look.ts'
import { widgetsNow, type PluginOf, type Standing } from './model.ts'
import { WIDGET_POINT, type WidgetSubject } from './points.ts'

export const UNREADABLE = '这块小组件现在读不出'
/** A window this narrow is tucked to a tab at its edge; the main process makes it 10 px wide. */
const TAB_WIDTH = 12

/** Whether a window touches the right edge of its screen: there its content stays flush right as it narrows. */
function onRightEdge(window: Window): boolean {
  const { availWidth, availLeft = 0 } = window.screen as Screen & { availLeft?: number }
  return window.screenX + window.outerWidth >= availLeft + availWidth - 1
}

class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }
  override render(): ReactNode {
    return this.state.failed ? (
      <p className="widget-unreadable">{UNREADABLE}</p>
    ) : (
      this.props.children
    )
  }
}

/** Copies the styles of the host page into a window it opened, and keeps its root the host's root, so the
 widget looks as the page does now. */
function adoptLook(from: Document, into: Document): () => void {
  for (const node of from.querySelectorAll('style, link[rel="stylesheet"]'))
    into.head.append(node.cloneNode(true))
  return mirrorRoot(from.documentElement, into.documentElement)
}

export type Opener = (key: string) => Window | null

/** One window for one widget: the host draws the title bar; the plugin draws what is under it. */
function Frame({
  shell,
  widget,
  opener,
  desk,
  onClose,
}: Readonly<{
  shell: ShellService
  widget: Standing
  opener: Opener
  desk: DeskClient
  onClose: (key: string) => void
}>): ReactNode {
  const [body, setBody] = useState<HTMLElement | undefined>()
  const [tucked, setTucked] = useState(false)
  const [anchor, setAnchor] = useState<'left' | 'right'>('left')
  const { key, title, plugin } = widget
  const asked = { key, title, width: widget.width, height: widget.height, edge: widget.edge }
  const latest = useRef(asked)
  latest.current = asked
  const told = useRef(asked)
  useEffect(() => {
    let child: Window | null = null
    let gone = false
    let unmirror = (): void => undefined
    told.current = latest.current
    void desk.open(told.current).then(taken => {
      if (!taken || gone) return
      child = opener(key)
      if (child === null) return
      const opened = child
      opened.document.title = told.current.title
      unmirror = adoptLook(document, opened.document)
      setBody(opened.document.body)
      const measure = (): void => {
        setTucked(opened.innerWidth <= TAB_WIDTH)
        setAnchor(onRightEdge(opened) ? 'right' : 'left')
      }
      opened.addEventListener('resize', measure)
      measure()
    })
    return () => {
      gone = true
      unmirror()
      child?.close()
      void desk.close(key, 'gone')
    }
  }, [key, desk, opener])
  const { width, height, edge } = widget
  useEffect(() => {
    if (body === undefined) return
    const now = { key, title, width, height, edge }
    const was = told.current
    if (
      now.title === was.title &&
      now.width === was.width &&
      now.height === was.height &&
      now.edge === was.edge
    )
      return
    told.current = now
    body.ownerDocument.title = title
    void desk.open(now)
  }, [body, desk, key, title, width, height, edge])
  if (body === undefined) return null
  const subject: WidgetSubject = { name: key, tucked }
  const drop = (): void => void desk.grip(key, 'drop')
  return createPortal(
    <div
      className="widget-frame"
      data-tucked={tucked ? '' : undefined}
      data-anchor={anchor}
      style={{ inlineSize: `${String(widget.width)}px` }}
    >
      <header
        className="widget-bar"
        data-control="widget-grip"
        onPointerDown={event => {
          if (event.button !== 0 || (event.target as HTMLElement).closest('button') !== null) return
          event.currentTarget.setPointerCapture(event.pointerId)
          void desk.grip(key, 'grip')
        }}
        onPointerUp={drop}
        onLostPointerCapture={drop}
      >
        <span className="widget-title">{title}</span>
        <span className="widget-source">来自 {plugin}</span>
        <IconButton label={`关掉 ${title}`} className="widget-close" onClick={() => onClose(key)}>
          <CloseIcon aria-hidden="true" />
        </IconButton>
      </header>
      <main className="widget-face">
        <Guard key={widget.by}>
          {shell.drawnAt(WIDGET_POINT, key, subject, () => (
            <p className="widget-unreadable">{UNREADABLE}</p>
          ))}
        </Guard>
      </main>
      <div className="widget-tab" aria-hidden="true" />
    </div>,
    body,
    key,
  )
}

/** Every widget that stands for the tenant now and is not closed on this device, each in its own window. */
export function Frames({
  shell,
  desk,
  opener,
  closed,
  onClose,
  pluginOf,
}: Readonly<{
  shell: ShellService
  desk: DeskClient
  pluginOf: PluginOf
  opener: Opener
  closed: ReadonlySet<string>
  onClose: (key: string) => void
}>): ReactNode {
  const tenant = useSyncExternalStore(
    listener => shell.scope.subscribe(listener),
    () => shell.scope.get(),
  )
  const registry = useSyncExternalStore(
    listener => shell.watchChanges(listener),
    () => shell.registry(),
  )
  const widgets = widgetsNow(registry, tenant, pluginOf).filter(widget => !closed.has(widget.key))
  return (
    <>
      {widgets.map(widget => (
        <Frame
          key={`${widget.key}\n${widget.plugin}`}
          shell={shell}
          widget={widget}
          opener={opener}
          desk={desk}
          onClose={onClose}
        />
      ))}
    </>
  )
}
