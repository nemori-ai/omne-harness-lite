export type PreviewBounds = Readonly<{ x: number; y: number; width: number; height: number }>
export type WebPreviewCommand =
  | Readonly<{ action: 'open'; id: string; scope: string; url: string; bounds: PreviewBounds }>
  | Readonly<{ action: 'run'; id: string; scope: string; html: string; bounds: PreviewBounds }>
  | Readonly<{ action: 'navigate'; id: string; url: string }>
  | Readonly<{ action: 'layout'; id: string; bounds: PreviewBounds; visible: boolean }>
  | Readonly<{
      action: 'read' | 'back' | 'forward' | 'reload' | 'close' | 'external' | 'reset'
      id: string
    }>
export type WebPreviewState =
  | Readonly<{
      kind: 'ready'
      url: string
      title: string
      loading: boolean
      canGoBack: boolean
      canGoForward: boolean
      failure: string | null
      notice: string | null
    }>
  | Readonly<{ kind: 'unavailable' }>
export type PrintPreviewInput = Readonly<{ html: string; displayName: string }>
export type PrintPreviewResult =
  | Readonly<{ kind: 'saved'; path: string }>
  | Readonly<{ kind: 'cancelled' }>
  | Readonly<{ kind: 'failed'; reason: string }>
/** The scheme a document given to run is served under, in its own session: not the app's, and no file's. */
export const DOCUMENT_SCHEME = 'omne-document'
export const DOCUMENT_URL = `${DOCUMENT_SCHEME}://document/`
export const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024

export const PREVIEW_IPC = { web: 'omne:preview:web', print: 'omne:preview:print' } as const

export function webUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > 8192) return
  try {
    const url = new URL(raw)
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password)
      return url.href
  } catch {}
  return
}

export function previewCommand(raw: unknown): WebPreviewCommand | undefined {
  if (!raw || typeof raw !== 'object') return
  const value = raw as Record<string, unknown>
  if (typeof value.id !== 'string' || value.id.length === 0 || value.id.length > 200) return
  if (
    ['read', 'back', 'forward', 'reload', 'close', 'external', 'reset'].includes(
      String(value.action),
    )
  )
    return value as WebPreviewCommand
  if (value.action === 'navigate') {
    const url = webUrl(value.url)
    return url === undefined ? undefined : { action: 'navigate', id: value.id, url }
  }
  const bounds = value.bounds as Record<string, unknown> | undefined
  if (
    !bounds ||
    !['x', 'y', 'width', 'height'].every(
      key =>
        typeof bounds[key] === 'number' &&
        Number.isFinite(bounds[key]) &&
        Math.abs(bounds[key] as number) <= 100_000,
    )
  )
    return
  if ((bounds.width as number) < 0 || (bounds.height as number) < 0) return
  if (value.action === 'layout' && typeof value.visible === 'boolean')
    return value as WebPreviewCommand
  if (typeof value.scope !== 'string' || value.scope.length === 0 || value.scope.length > 4096)
    return
  if (value.action === 'open' && webUrl(value.url))
    return { ...value, url: webUrl(value.url)! } as WebPreviewCommand
  if (
    value.action === 'run' &&
    typeof value.html === 'string' &&
    value.html.length <= MAX_DOCUMENT_BYTES &&
    new TextEncoder().encode(value.html).byteLength <= MAX_DOCUMENT_BYTES
  )
    return value as WebPreviewCommand
  return
}

export const MAX_PRINT_HTML_BYTES = 8 * 1024 * 1024

export function printInput(raw: unknown): PrintPreviewInput | undefined {
  if (!raw || typeof raw !== 'object') return
  const value = raw as Record<string, unknown>
  if (
    typeof value.html !== 'string' ||
    value.html.length === 0 ||
    value.html.length > MAX_PRINT_HTML_BYTES ||
    new TextEncoder().encode(value.html).byteLength > MAX_PRINT_HTML_BYTES ||
    typeof value.displayName !== 'string' ||
    value.displayName.length > 200
  )
    return
  return { html: value.html, displayName: value.displayName }
}
