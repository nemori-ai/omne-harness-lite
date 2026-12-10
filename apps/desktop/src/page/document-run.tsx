import { useMemo } from 'react'
import { useWebPreviewViewport } from './web-preview-viewport.ts'
import './web-preview.css'

/** A document run in the isolated view: its scripts and network are its own, the app's bridge and login are not. */
export function DesktopDocumentRun({
  html,
  name,
  scope,
}: Readonly<{ html: string; name: string; scope: string }>) {
  const source = useMemo(() => ({ html }), [html])
  const { viewport, state, bridge } = useWebPreviewViewport(scope, source)
  const said = !bridge
    ? '运行网页需要桌面应用。'
    : state.kind === 'ready'
      ? (state.failure ?? state.notice ?? '')
      : ''
  return (
    <section aria-label={`${name} 的运行`} className="desktop-web-preview">
      <div role="status" className="desktop-web-preview-status">
        {said}
      </div>
      <div ref={viewport} className="desktop-web-preview-viewport" />
    </section>
  )
}
