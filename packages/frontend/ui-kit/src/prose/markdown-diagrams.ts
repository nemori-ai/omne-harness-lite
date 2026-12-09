import type { DiagramEngine, DiagramEngineLoader } from '@ai-markdown/core/components'
import { useSyncExternalStore } from 'react'

const serverScheme = (): boolean => false

export function darkTheme(): boolean {
  const theme = document.documentElement.dataset['theme']
  return theme
    ? theme === 'dark'
    : (window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false)
}

function subscribe(change: () => void): () => void {
  const observer = new MutationObserver(change)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  const media = window.matchMedia?.('(prefers-color-scheme: dark)')
  media?.addEventListener('change', change)
  return () => {
    observer.disconnect()
    media?.removeEventListener('change', change)
  }
}

export function useDarkTheme(): boolean {
  return useSyncExternalStore(subscribe, darkTheme, serverScheme)
}

type Drawn = Awaited<ReturnType<DiagramEngine['render']>>

type Mermaid = DiagramEngine &
  Readonly<{
    initialize(config: Record<string, unknown>): void
    render(id: string, code: string, within?: Element): Promise<Drawn>
  }>

export function measuringPlace(): HTMLElement {
  const place = document.createElement('div')
  place.setAttribute('aria-hidden', 'true')
  Object.assign(place.style, {
    position: 'fixed',
    top: '0',
    left: '0',
    width: '100vw',
    height: '0',
    overflow: 'hidden',
    visibility: 'hidden',
    pointerEvents: 'none',
  })
  document.body.append(place)
  return place
}

export function interfaceFont(): string {
  const font = getComputedStyle(document.documentElement).getPropertyValue('--omne-font-ui').trim()
  return font === '' ? 'sans-serif' : font
}

async function fontsReady(): Promise<void> {
  await document.fonts?.ready
}

export function diagramConfig(dark: boolean, fontFamily: string): Record<string, unknown> {
  return {
    startOnLoad: false,
    theme: dark ? 'dark' : 'neutral',
    darkMode: dark,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    fontFamily,
    themeVariables: { fontFamily },
  }
}

export function themedMermaid(
  load: () => Promise<Mermaid>,
  dark: () => boolean = darkTheme,
  font: () => string = interfaceFont,
  ready: () => Promise<void> = fontsReady,
  place: () => Element = measuringPlace,
): DiagramEngineLoader {
  let engine: Promise<DiagramEngine> | undefined
  return () => {
    engine ??= load().then(mermaid => {
      let applied: string | undefined
      const apply = async (): Promise<void> => {
        await ready()
        const wanted = dark()
        const face = font()
        const key = `${wanted}|${face}`
        if (applied === key) return
        mermaid.initialize(diagramConfig(wanted, face))
        applied = key
      }
      return {
        kind: 'mermaid',
        ...(mermaid.mermaidAPI === undefined ? {} : { mermaidAPI: mermaid.mermaidAPI }),
        initialize: () => undefined,
        parse: async code => {
          await apply()
          return mermaid.parse(code)
        },
        render: async (id: string, code: string, own?: Element) => {
          await apply()
          const within = own ?? place()
          try {
            return await mermaid.render(id, code, within)
          } finally {
            if (own === undefined) within.remove()
          }
        },
      }
    })
    return engine
  }
}

type Placed = Readonly<{ render(id: string, code: string, own?: Element): Promise<Drawn> }>

export function drawnWithin(
  load: DiagramEngineLoader,
  own: () => Element | null,
): DiagramEngineLoader {
  return async () => {
    const engine = await load()
    if (engine.kind === 'svg') return engine
    const placed: Placed = engine
    return {
      ...engine,
      render: (id: string, code: string) => placed.render(id, code, own() ?? undefined),
    }
  }
}

export const MERMAID_LOADER: DiagramEngineLoader = themedMermaid(
  async () => (await import('mermaid')).default as unknown as Mermaid,
)
