import { useWebPreviewViewport } from './web-preview-viewport.ts'
import { BackIcon, IconButton, Input, OpenIcon, RetryIcon } from '@omne-harness/ui-kit'
import './web-preview.css'
import { useEffect, useRef, useState } from 'react'
import { webUrl } from '../shared/preview-bridge.ts'

export function DesktopWebPreview({
  url,
  scope,
  onNavigate,
}: Readonly<{
  url: string
  scope: string
  onNavigate?: (url: string) => void
}>) {
  const { id, viewport, state, setState, bridge } = useWebPreviewViewport(scope, url)
  const actual = state.kind === 'ready' && webUrl(state.url) ? state.url : url
  const [draft, setDraft] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)
  const notified = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (state.kind === 'ready' && webUrl(state.url) && notified.current !== state.url) {
      notified.current = state.url
      onNavigate?.(state.url)
    }
  }, [onNavigate, state])
  const navigate = () => {
    const raw = (draft ?? actual).trim()
    const destination =
      webUrl(raw) ??
      (/^(?:localhost|[a-z0-9.-]+\.[a-z0-9.-]+|\[[0-9a-f:]+\])(?::\d+)?(?:[/?#]|$)/i.test(raw)
        ? webUrl(`https://${raw}`)
        : undefined)
    if (!destination) {
      setInvalid(true)
      return
    }
    setInvalid(false)
    setDraft(null)
    void bridge?.({ action: 'navigate', id, url: destination }).then(setState)
  }
  const act = (action: 'back' | 'forward' | 'reload' | 'external') => {
    void bridge?.({ action, id }).then(setState)
  }
  return (
    <section aria-label="网页预览" className="desktop-web-preview">
      <div className="desktop-web-preview-toolbar">
        <IconButton
          label="后退"
          disabled={state.kind !== 'ready' || !state.canGoBack}
          onClick={() => act('back')}
        >
          <BackIcon aria-hidden="true" />
        </IconButton>
        <IconButton
          label="前进"
          disabled={state.kind !== 'ready' || !state.canGoForward}
          onClick={() => act('forward')}
        >
          <BackIcon aria-hidden="true" className="desktop-web-preview-forward" />
        </IconButton>
        <IconButton label="刷新" disabled={!bridge} onClick={() => act('reload')}>
          <RetryIcon aria-hidden="true" />
        </IconButton>
        <form
          className="desktop-web-preview-address"
          onSubmit={event => {
            event.preventDefault()
            navigate()
          }}
        >
          <Input
            aria-label="网页地址"
            aria-invalid={invalid}
            value={draft ?? actual}
            spellCheck={false}
            autoComplete="off"
            onFocus={event => event.currentTarget.select()}
            onChange={event => {
              setDraft(event.target.value)
              setInvalid(false)
            }}
            onKeyDown={event => {
              if (event.key === 'Escape') {
                setDraft(null)
                setInvalid(false)
                event.currentTarget.blur()
              }
            }}
          />
        </form>
      </div>
      <div role="status" className="desktop-web-preview-status">
        {invalid
          ? '请输入 HTTP 或 HTTPS 网页地址。'
          : !bridge
            ? '网页预览需要桌面应用。'
            : state.kind === 'ready'
              ? (state.failure ?? state.notice ?? (state.loading ? '正在打开网页…' : ''))
              : '正在打开网页…'}
      </div>
      {state.kind === 'ready' && (state.notice || state.failure) && (
        <IconButton label="在系统浏览器打开" onClick={() => act('external')}>
          <OpenIcon aria-hidden="true" />
        </IconButton>
      )}
      <div ref={viewport} className="desktop-web-preview-viewport" />
    </section>
  )
}
