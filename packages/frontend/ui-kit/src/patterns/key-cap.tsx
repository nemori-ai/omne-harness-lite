import type { ReactNode } from 'react'

export function KeyCap({ children }: { readonly children: ReactNode }): React.JSX.Element {
  return <kbd className="omne-keycap">{children}</kbd>
}
