import { IconButton, RetryIcon } from '@omne-harness/ui-kit'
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
  const { id, viewport, state, setState, bridge } = useWebPreviewViewport(scope, source)
  const said = !bridge
    ? '运行网页需要桌面应用。'
    : state.kind === 'ready'
      ? (state.failure ?? state.notice ?? (state.loading ? '正在运行…' : ''))
      : ''
  return (
    <section aria-label={`${name} 的运行`} className="desktop-web-preview">
      <div className="desktop-web-preview-toolbar">
        <IconButton
          label="重新运行"
          disabled={!bridge}
          onClick={() => void bridge?.({ action: 'reload', id }).then(setState)}
        >
          <RetryIcon aria-hidden="true" />
        </IconButton>
        <div role="status" className="desktop-web-preview-address">
          {said}
        </div>
      </div>
      <div ref={viewport} className="desktop-web-preview-viewport" />
    </section>
  )
}
