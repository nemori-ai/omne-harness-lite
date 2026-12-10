import { useEffect, useMemo, useRef, useState } from 'react'
import type { WebPreviewCommand, WebPreviewState } from '../shared/preview-bridge.ts'
import { webViewportVisible } from './web-preview-visibility.ts'

/** What the isolated view is opened on: a web address, or a document to run. */
export type PreviewSource = string | Readonly<{ html: string }>

export function useWebPreviewViewport(scope: string, source: PreviewSource) {
  const id = useMemo(() => crypto.randomUUID(), [scope])
  const html = typeof source === 'string' ? undefined : source.html
  const [initialUrl] = useState(typeof source === 'string' ? source : '')
  const viewport = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<WebPreviewState>({ kind: 'unavailable' })
  const bridge = window.omneDesktop?.webPreview
  useEffect(() => {
    const element = viewport.current
    if (!bridge || !element) return
    let live = true
    let opened = false
    let shown = false
    let gone = false
    let lastLayout = ''
    const send = async (command: WebPreviewCommand) => {
      const result = await bridge(command)
      gone = result.kind === 'unavailable'
      if (live)
        setState(current => (JSON.stringify(current) === JSON.stringify(result) ? current : result))
    }
    const update = () => {
      const rect = element.getBoundingClientRect()
      const bounds = { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
      const visible = webViewportVisible(element)
      // The window holds one view: another opened since took this one's place, so coming back into sight opens again.
      const back = opened && gone && visible && !shown
      shown = visible
      if (!opened || back) {
        opened = true
        void send(
          html === undefined
            ? { action: 'open', id, scope, url: initialUrl, bounds }
            : { action: 'run', id, scope, html, bounds },
        )
      }
      const layout = JSON.stringify({ bounds, visible })
      if (layout !== lastLayout) {
        lastLayout = layout
        void send({ action: 'layout', id, bounds, visible })
      } else void send({ action: 'read', id })
    }
    const resize = new ResizeObserver(update)
    resize.observe(element)
    const mutations = new MutationObserver(update)
    mutations.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'open', 'aria-hidden'],
    })
    const timer = setInterval(update, 500)
    window.addEventListener('resize', update)
    document.addEventListener('visibilitychange', update)
    update()
    return () => {
      live = false
      resize.disconnect()
      mutations.disconnect()
      clearInterval(timer)
      window.removeEventListener('resize', update)
      document.removeEventListener('visibilitychange', update)
      void bridge({ action: 'close', id })
    }
  }, [bridge, id, scope, initialUrl, html])
  return { id, viewport, state, setState, bridge }
}
