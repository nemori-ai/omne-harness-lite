import {
  DEVICE_SHOT,
  DEVICE_VIEW,
  type ViewAsked,
  viewPagesOf,
  type ViewCannot,
  type ViewPage,
  type ViewTryoutReason,
} from '../shared/view.ts'

export type ViewAnswer =
  | Readonly<{
      kind: 'image'
      bytes: Uint8Array
      width: number
      height: number
      structure?: unknown
      threw?: string
    }>
  | Readonly<{
      kind: 'cannot'
      reason: ViewCannot
      tryout?: ViewTryoutReason
      parts?: readonly string[]
      pages?: readonly ViewPage[]
    }>

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>

const REASONS: ReadonlySet<unknown> = new Set<ViewCannot>([
  'no-page',
  'no-skin',
  'bad-mode',
  'not-settled',
  'unsupported',
])
const TRYOUT_REASONS: ReadonlySet<unknown> = new Set<ViewTryoutReason>(['not-yours', 'not-drawn'])

/** A page drawn by the desktop app's main process in a window it never shows (src/main/device-view.ts). Anything else it answers is not known, so it throws. */
export function hostView(
  fetcher: Fetcher = (input, init) => fetch(input, init),
): (asked: ViewAsked, signal: AbortSignal) => Promise<ViewAnswer> {
  return async (asked, signal) => {
    const response = await fetcher(DEVICE_VIEW, {
      method: 'POST',
      body: JSON.stringify(asked),
      signal,
    })
    if (!response.ok) throw new Error(`the application answered ${String(response.status)}`)
    if (response.headers.get('content-type') === 'image/png') {
      const width = Number(response.headers.get('x-omne-width'))
      const height = Number(response.headers.get('x-omne-height'))
      return { kind: 'image', bytes: new Uint8Array(await response.arrayBuffer()), width, height }
    }
    const told = (await response.json()) as {
      reason?: unknown
      tryout?: unknown
      parts?: unknown
      pages?: unknown
      png?: unknown
      threw?: unknown
    }
    if (typeof told.png === 'string') {
      const { width, height, structure } = told as {
        width: number
        height: number
        structure: unknown
      }
      const bytes = Uint8Array.from(atob(told.png), each => each.charCodeAt(0))
      const threw = typeof told.threw === 'string' && told.threw.length > 0 ? told.threw : undefined
      return {
        kind: 'image',
        bytes,
        width,
        height,
        ...(structure !== undefined ? { structure } : {}),
        ...(threw !== undefined ? { threw } : {}),
      }
    }
    const { reason, tryout, parts } = told
    if (!REASONS.has(reason)) throw new Error('the application answered no known reason')
    const validTryout = TRYOUT_REASONS.has(tryout) ? (tryout as ViewTryoutReason) : undefined
    const validParts = Array.isArray(parts)
      ? parts.filter((each): each is string => typeof each === 'string')
      : undefined
    const pages = viewPagesOf(told.pages)
    return {
      kind: 'cannot',
      reason: reason as ViewCannot,
      ...(validTryout !== undefined ? { tryout: validTryout } : {}),
      ...(validParts !== undefined ? { parts: validParts } : {}),
      ...(pages !== undefined ? { pages } : {}),
    }
  }
}

/** A picture of the window the person uses, now, of one box of it or all of it; none when the application cannot take one. */
export function hostShot(fetcher: Fetcher = (input, init) => fetch(input, init)) {
  return async (
    box: Readonly<{ x: number; y: number; w: number; h: number }> | undefined,
  ): Promise<Readonly<{ bytes: Uint8Array; width: number; height: number }> | undefined> => {
    const response = await fetcher(DEVICE_SHOT, {
      method: 'POST',
      body: JSON.stringify(box === undefined ? {} : { box }),
    })
    if (!response.ok || response.headers.get('content-type') !== 'image/png') return undefined
    const width = Number(response.headers.get('x-omne-width'))
    const height = Number(response.headers.get('x-omne-height'))
    return { bytes: new Uint8Array(await response.arrayBuffer()), width, height }
  }
}
