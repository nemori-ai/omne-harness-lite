import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** The two ends of the one bar of a preview: the tools of the kind of file, and the actions before the file's own. */
export type PreviewBar = Readonly<{ tools: HTMLElement | null; actions: HTMLElement | null }>

/** Undefined outside a preview. */
export const PreviewBarContext = createContext<PreviewBar | undefined>(undefined)

/** What a previewer puts on the bar of the preview, at the end it names; a row of its own outside a preview. */
export function PreviewTools({
  end = 'tools',
  children,
}: {
  readonly end?: keyof PreviewBar
  readonly children: ReactNode
}) {
  const bar = useContext(PreviewBarContext)
  if (bar === undefined) return <div className="omne-office-toolbar">{children}</div>
  const place = bar[end]
  return place === null ? null : createPortal(children, place)
}
