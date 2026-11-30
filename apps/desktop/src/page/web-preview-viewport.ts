import { useEffect, useMemo, useRef, useState } from 'react'
import type { WebPreviewCommand, WebPreviewState } from '../shared/preview-bridge.ts'
import { webViewportVisible } from './web-preview-visibility.ts'

export function useWebPreviewViewport(scope: string, url: string) {
  const id = useMemo(() => crypto.randomUUID(), [scope])
  const [initialUrl] = useState(url)
  const viewport = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<WebPreviewState>({ kind: 'unavailable' })
  const bridge = window.omneDesktop?.webPreview
  useEffect(() => {
    const element = viewport.current
    if (!bridge || !element) return
    let live = true
    let opened = false
    let lastLayout = ''
    const send = async (command: WebPreviewCommand) => {
      const result = await bridge(command)
      if (live)
        setState(current => (JSON.stringify(current) === JSON.stringify(result) ? current : result))
    }
    const update = () => {
      const rect = element.getBoundingClientRect()
      const bounds = { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
      const visible = webViewportVisible(element)
      if (!opened) {
        opened = true
        void send({ action: 'open', id, scope, url: initialUrl, bounds })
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
  }, [bridge, id, scope, initialUrl])
  return { id, viewport, state, setState, bridge }
}
