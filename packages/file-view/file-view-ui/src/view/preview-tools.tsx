import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** Where the actions of the open previewer are drawn: the one bar of the preview. Undefined outside a preview. */
export const PreviewBarContext = createContext<HTMLElement | null | undefined>(undefined)

/** Told true while the open previewer draws a way of its own to save the file: the file's own then stands aside. */
export const PreviewOwnsSaveContext = createContext<(owns: boolean) => void>(() => undefined)

/** Whether the file comes with a way to keep the original. */
export const OriginalKeptContext = createContext(false)

/** The actions a previewer has for its file, put on the bar of the preview before the file's own; a row of its
 * own outside a preview. */
export function PreviewTools({ children }: { readonly children: ReactNode }) {
  const bar = useContext(PreviewBarContext)
  if (bar === undefined) return <div className="omne-office-toolbar">{children}</div>
  return bar === null ? null : createPortal(children, bar)
}
